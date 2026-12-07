# v2.1.0 distribution update — 2026-10-26

The audit below is historical. Current macOS Intel/Apple Silicon packages are ad-hoc signed,
not Apple-notarized, and use manual updates. Native package checks cover architecture,
code-signature integrity, FFmpeg execution, provenance and Electron fuses. Official Mac FFmpeg
source is SHA-256-pinned and published with the release; GPL/nonfree/external autodetection
are disabled. Release assembly verifies actual updater hashes and all platform assets before
publication. Windows/Linux publisher-identity limitations remain. See SECURITY-MODEL.md,
THIRD-PARTY-NOTICES.md and testing.md for current evidence and residual limits.

# KokoMovie — Security Audit

**Source Version:** 2.2.0 (superseding the historical v1.5.2 baseline from 2026-08-08)
**Updated:** 2026-12-05
**Scope:** The Electron desktop client in `client/` — the only shipped component
**Framework:** OWASP Top 10 (2021) + Electron security checklist
**Runtime:** Electron 43.4.1 · Chromium 150 · Node.js 24.18.1

> **Supersedes the pre-1.5.0 audit.** Every claim below was re-verified against current source.
> The previous revision of this document described microservices, JWT/RS256 sessions, bcrypt,
> Redis, PostgreSQL, DynamoDB, Docker networking, Terraform infrastructure, Widevine DRM, and
> certificate pinning. **None of that exists.** It was archived on `archive/pre-phase-2-legacy`
> and removed in Phase 2. There is no backend, no account, no server-side authorization, and no
> telemetry to audit.

---

## Threat model

KokoMovie is a single-user local desktop application. The assets worth protecting are the user's
TMDB credential, their local library (watchlist, history, positions), their filesystem, and their
machine's network position. The adversary is **hostile remote content**: provider embed pages,
CDN responses, subtitle files, torrent peers, and TMDB/GitHub responses. There is no multi-tenant
boundary, so classic access-control and session risks do not apply; injection, SSRF, hostile
renderer content, and path handling do.

| Category | Status | Basis |
|---|---|---|
| A01 Broken Access Control | N/A | Single local user; no server, no roles, no cross-tenant data |
| A02 Cryptographic Failures | PASS | Downloaded segments AES-256-GCM; TMDB credential in the OS keychain (`keytar`), never on disk in plaintext |
| A03 Injection | PASS | `better-sqlite3` prepared statements throughout; Zod schemas on IPC; FFmpeg spawned via `spawn()` with an argument array, never a shell |
| A04 Insecure Design | PASS | Both main and extraction windows enforce `contextIsolation`, `sandbox`, `webSecurity: true`, and `nodeIntegration: false` |
| A05 Security Misconfiguration | REVIEW | Main window hardened with `script-src 'self'` in production (`PRODUCTION_RENDERER_CSP`); `style-src 'unsafe-inline'`, bare `frame-src https:`, and `media-src http:` remain |
| A06 Vulnerable Components | PASS | `npm run audit:production` gates every high/critical production advisory; one reviewed exception |
| A07 Auth & Session Failures | N/A | No authentication exists |
| A08 Software/Data Integrity | REVIEW | Updater is HTTPS with SHA-512 block-map verification; installers are unsigned |
| A09 Logging & Monitoring | PASS | Rotating, size-bounded, redacted local diagnostics; nothing transmitted automatically |
| A10 SSRF | PASS | API proxy allowlisted to `api.github.com` (`tmdb:*` isolated); stream proxy rejects private, loopback, link-local, and credentialed targets |

---

## Electron process isolation

### Main window — `client/src/main/index.ts:64`

| Control | Value | Line |
|---|---|---|
| `contextIsolation` | `true` | `index.ts:76` |
| `nodeIntegration` | `false` | `index.ts:77` |
| `nodeIntegrationInSubFrames` | `false` | `index.ts:78` |
| `sandbox` | `true` | `index.ts:79` |
| `webSecurity` | `true` | `index.ts:80` |
| `allowRunningInsecureContent` | `false` | `index.ts:81` |
| `webviewTag` | `false` | `index.ts:87` |
| `experimentalFeatures` | `false` | `index.ts:88` |
| `plugins` | `false` | `index.ts:86` |
| Popups | denied (`https:` opened externally via `setWindowOpenHandler`) | `index.ts:129` |
| Navigation | restricted via `will-navigate` (`isTrustedRendererUrl`) | `index.ts:135` |

The preload (`client/src/main/preload.ts`) exposes only named methods through `contextBridge`.
Raw `ipcRenderer` is never exposed.

### Extraction windows — `client/src/main/stream-extractor/index.ts:223`

This surface loads third-party provider pages in Electron-controlled Chromium.

| Control | Value | Line |
|---|---|---|
| Session | fresh random ephemeral partition per attempt | `stream-extractor/index.ts:216` |
| `contextIsolation` | `true` | `:234` |
| `nodeIntegration` | `false` | `:232` |
| `nodeIntegrationInSubFrames` | `false` | `:233` |
| `sandbox` | `true` | `:235` |
| `webviewTag` | `false` | `:236` |
| `allowRunningInsecureContent` | `false` | `:237` |
| **`webSecurity`** | **`true`** | `:239` |
| Permissions | all denied | `:220` |
| Downloads | cancelled | `:221` |
| Popups | denied | `:263` |
| Navigation | non-`http(s)` / non-`about:blank` protocols blocked | `:250` |
| Host resolution cache & abort signals | `MAX_HOST_RESOLUTION_CACHE = 512`, `{ once: true }` / listener cleanup | `:89`, `:449` |

Every extraction attempt runs with `webSecurity: true`, no Node access, an ephemeral session,
denied permissions/popups/downloads, disabled images, and bounded timeouts/teardown (`filtering-proxy.ts` adds a `30s` tunnel timeout and symmetric socket cleanup).

---

## Content Security Policy — `client/src/main/content-security-policy.ts`

Production policy shipped (`PRODUCTION_RENDERER_CSP`, injected on trusted `mainFrame` responses at `client/src/main/index.ts:160`):

```
default-src 'self'
script-src  'self'
worker-src  'self' blob:
style-src   'self' 'unsafe-inline' https:
media-src   'self' blob: https: http: offline:
connect-src 'self' http://localhost:* http://127.0.0.1:* https: offline:
img-src     'self' data: blob: https: catalog-cache: offline:
frame-src   https:
font-src    'self' data: https:
object-src  'none'
base-uri    'none'
form-action 'none'
```

**Status: REVIEW.** `script-src` strictly enforces `'self'` (development-only Vite allowances for `'unsafe-inline'`, `'unsafe-eval'`, and `ws://localhost:*` are scoped behind `isDev`). Two broader surface entries remain knowingly retained:

1. `style-src` allows `'unsafe-inline'` and `https:`; `frame-src` uses `https:` to remain compatible with provider/trailer embeds.
2. `media-src` allows plain `http:` because some third-party CDNs serve media segments over HTTP.

The `offline:` and `catalog-cache:` schemes are registered as privileged/secure/standard before
`app.ready` (`index.ts:38`) and served through `protocol.handle` (`index.ts:186`, `catalog-artwork.ts`)
— the modern API, not the removed `registerFileProtocol` family.

---

## IPC boundary

- **Sender validation.** `assertTrustedRenderer` (`ipc/security.ts:32`) validates trusted
  `mainFrame` identity and exact renderer URL (`isTrustedRendererUrl`), throwing
  `Untrusted IPC sender` on mismatch.
- **Payload validation.** Zod v4 (`^4.6.7`, migrated with explicit `z.record(keySchema, valueSchema)` and `code: 'custom'` contracts across `ipc/security.ts`, `providers/contracts.ts`, `download-contracts.ts`, `library-portability.ts`, and `ipc/tmdb-repository.ts`) covers the API proxy, keychain credentials, download IDs,
  metadata, headers, subtitles, artwork, source URLs, destination folders, provider requests, and
  library import files, while ephemeral pending previews/imports are bounded (`MAX_PENDING_PREVIEWS = 10`
  in `diagnostics.ts`, `MAX_PENDING_IMPORTS = 3` in `library-portability.ts`).
- **API proxy.** `validateApiProxyUrl` allows only HTTPS `api.github.com` on port 443, method `GET`
  only, `MAX_RESPONSE_BYTES = 5 MiB`, 20s timeout, and only `accept`, `authorization`, and
  `x-github-api-version` headers (`ipc/security.ts:70`–`:105`, `ipc/api-proxy.ts`); TMDB requests run
  through dedicated `tmdb:*` IPC handlers (`ipc/tmdb-repository.ts`). Covered by
  `client/src/renderer/lib/security-boundaries.test.ts` and `main-lifecycle-leaks.test.ts`.
- **Legacy surface.** The dormant auth/refresh-token and `oauth:callback` handlers noted in Phase 1
  were removed with the account UI in Phase 9, and renderer stream log lines strip query/credential
  parameters (`kmc`, `token`) via `redactStreamUrlForLog` in `ContentDetail.tsx`.

## Local network services

The HLS/subtitle proxy (`ipc/providers.ts:1015`) and the torrent server (`ipc/torrent.ts:742`) both
bind explicitly to `127.0.0.1` on an ephemeral port and are unreachable off-host. The stream proxy
rejects private, loopback, link-local, multicast, credentialed, non-HTTP(S), and undeclared
redirect targets; the same policy is reused for downloads and is covered in `provider-network-policy.test.ts`.

## Local data

- Database: `userData/kokomovie.db`, WAL and foreign keys enabled at startup, all access through
  prepared statements.
- TMDB credential: OS keychain via `keytar` only. A legacy plaintext credential is migrated once
  and deleted after a successful keychain write.
- Downloads: AES-256-GCM per segment, key derived with HKDF-SHA256, IV random per segment.
- Filenames and destination folders are validated and contained; orphan detection is report-only
  and never touches user-selected folders.
- Library export contains no credentials, no absolute media paths, and no provider secrets.

## Diagnostics and privacy

Diagnostics are rotating, size-bounded, and redacted at write time. The Settings report uses an
allowlisted aggregate schema that excludes credentials, content identifiers, watch history,
provider URLs and headers, and filesystem paths. The complete JSON is displayed for review before
a manual save dialog. Nothing is transmitted automatically. No telemetry or analytics exists.

## Supply chain and distribution

- **Dependency audit policy.** `npm run audit:production` fails on every high or critical
  production advisory without exceptions and exits `0` (`Production audit passed with no high or critical findings.`) after upgrading `zod` (`^3.25.76` → `^4.6.7`), bumping `react-router-dom` (`7.18.2` → `7.18.7`), updating `cross-spawn@7.1.2` and `ws@7.5.14`/`8.23.1`, and pinning root `overrides` `ip-address: ^10.7.4` (`10.7.7`) and `ip: npm:@webpod/ip@0.6.1` (`MIT`) to eliminate `ip@2.0.1` (`GHSA-2p57-rm9w-gvfp`).
- **Licence gate.** `npm run check:licenses` fails on any production dependency that is
  undeclared, unrecognised, or incompatible with GPL-3.0-or-later distribution, and re-verifies the
  bundled FFmpeg's recorded provenance (`228` GPL-3.0-or-later compatible production packages;
  `3` vendored FFmpeg target(s) verified LGPL).
- **Bundled FFmpeg.** Replaced GPL `ffmpeg-static` with a pinned LGPL-3.0 build. The archive is
  SHA-256 verified and the configure string is read back out of the binary and rejected if it
  contains `--enable-gpl`, `--enable-nonfree`, `--enable-libx264`, `--enable-libx265`, or
  `--enable-libxvid` (`scripts/fetch-ffmpeg.mjs`).
- **Runtime currency.** Electron 31 → 43 moves the shipped Chromium from 126 to 150, closing
  roughly two years of accumulated Chromium and V8 security fixes. This is the single largest
  security improvement in this release.
- **Updates.** `electron-updater` over HTTPS from GitHub Releases with SHA-512 block-map
  verification; downgrades are refused. Installers are **unsigned** on Windows and Linux — users
  may see OS trust prompts and there is no platform-level publisher identity. Every release
  therefore publishes `SHA256SUMS.txt` for manual verification. The original Mac build-only limitation is superseded by the v2.1.0 update above.

---

## Open findings

| # | Severity | Finding | Disposition |
|---|---|---|---|
| 1 | Medium | Production CSP retains `'unsafe-inline'` in `style-src`, bare `https:` in `frame-src`, and `http:` in `media-src` (`script-src 'self'` already hardened) | Open. Requires confirming provider HTTPS/embed compatibility. |
| 2 | Medium | Windows and Linux installers are unsigned | Open, documented. Mitigated by published SHA-256 checksums. |
| 3 | Low | Provider/CDN behaviour is externally unstable | Accepted; circuit breaker plus redacted diagnostics. |
| 4 | Low | Torrent playback joins a public swarm with the user's IP | Accepted and surfaced in Settings with a VPN recommendation. |

## Verification commands

```bash
npm run lint             # ESLint 9, zero warnings enforced
npm run typecheck        # strict renderer + main-process typecheck
npm test                 # deterministic Vitest suite, including boundary tests
npm run audit:production  # production advisory policy
npm run check:licenses   # distribution licence gate
npm run build            # production build
```
