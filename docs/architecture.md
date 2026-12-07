# KokoMovie PC — Architecture

**Version:** v2.2.0 · Fully local, multi-architecture desktop (Windows, Linux x64/ARM64, macOS Intel/Apple Silicon)
**Date:** 2026-11-26
**Status:** Current

---

## Table of Contents

1. [Project Overview](#1-project-overview)
2. [Architecture Decision Records](#2-architecture-decision-records)
3. [System Architecture](#3-system-architecture)
4. [Client Architecture — Electron + React](#4-client-architecture--electron--react)
5. [Providers Framework](#5-providers-framework)
6. [Data Architecture — Local SQLite](#6-data-architecture--local-sqlite)
7. [Security Architecture](#7-security-architecture)
8. [Infrastructure](#8-infrastructure)
9. [IPC Bridge & API Contracts](#9-ipc-bridge--api-contracts)

---

## 1. Project Overview

### What KokoMovie PC Is

KokoMovie PC is a **fully local desktop content aggregator**. It runs entirely on-device with zero server dependencies or active cloud backends. It browses real movie and TV show metadata by communicating directly with the [TMDB](https://www.themoviedb.org/) API and streams content on-demand via third-party providers (VidSrc, VidLink, etc.) in a built-in player.

Watchlists, playback positions, continue-watching lists, and preferences are stored securely on-device. No accounts, login, or cloud databases are required.

### What it is NOT

- Not a hosted streaming service or CDN.
- Not a subscription service.
- Not cloud-dependent (there are no active backend services or Docker requirements).

---

## 2. Architecture Decision Records

### ADR-001 — Electron for cross-platform desktop

**Decision:** Electron 43 (Chromium 150, Node.js 24) — upgraded from Electron 31 in v1.5.1  
**Rationale:** Cross-platform (Linux/Windows/macOS) execution, integrated Chromium shell for `hls.js` HLS playback, Node.js main process context for sandboxed browser-based stream extraction, and native OS keychain access. The 31 → 43 jump carries roughly two years of Chromium and V8 security fixes into the shipped runtime, which matters because the extraction window renders untrusted provider pages.

### ADR-002 — Fully Local Architecture (v3.0.0 Pivot)

**Decision:** Replace all Node.js microservices and local Docker containers with local database storage (SQLite) and direct TMDB client integration.  
**Rationale:** Eliminates local dev orchestration complexity (Postgres, Redis, DynamoDB Local), removes resource usage, protects privacy since user data never leaves their machine, and makes setup a single command: `npm run dev:client`.

### ADR-003 — Hidden BrowserWindow stream extraction

**Decision:** Load provider embed pages in a hidden `BrowserWindow`, intercept `.m3u8` via Electron's `webRequest.onSendHeaders`  
**Rationale:** Providers protect streams behind anti-bot and cookie challenges requiring a real browser engine. Intercepting outbound requests in the main process captures the final media stream along with any required headers (`Referer`, `Origin`).

### ADR-004 — Local SQLite for On-Device Storage

**Decision:** Store watchlists, playback positions (continue watching), downloads, and preferences in a local SQLite 3 database (`better-sqlite3`).  
**Rationale:** High performance, zero administration, single file persistence, and robust transactional integrity for a desktop client.

### ADR-005 — Deterministic Content IDs from TMDB

**Decision:** Derive stable UUIDs deterministically from TMDB IDs: `tmdbContentId(type, id)`  
**Rationale:** Allows the client to reference content IDs before they exist in the local SQLite db. Watchlists and Continue-Watching lists store only IDs; rows are enriched from TMDB on read.

### ADR-006 — OS Keychain for API Keys

**Decision:** Store the user's TMDB API key in the OS keychain via `keytar` associated with account ID `'local'`.  
**Rationale:** API keys are sensitive secrets; they are stored in the OS-level credential manager rather than plaintext configurations or `localStorage`.

---

## 3. System Architecture

```
┌─────────────────────────────────────────────────────────────────┐
│                     Electron Desktop App                         │
│                                                                 │
│  ┌─────────────────────────────┐  ┌────────────────────────┐   │
│  │   Renderer Process           │  │   Main Process          │   │
│  │   (Chromium)                 │  │   (Node.js)             │   │
│  │                              │  │                         │   │
│  │   React 19 + Vite            │  │   SQLite Database       │   │
│  │   TanStack Query             │  │   IPC Handlers (Library)│   │
│  │   Zustand                    │◄─┤   keytar (keychain)     │   │
│  │   hls.js (video player)      │  │   Providers Registry    │   │
│  │   React Router (HashRouter)  │  │   Stream Extractor      │   │
│  └──────────────┬───────────────┘  └───────────┬────────────┘   │
└─────────────────┼──────────────────────────────┼────────────────┘
                  │ GET /search, /browse         │ getFirstStream
                  ▼                              ▼
         ┌──────────────────┐          ┌──────────────────┐
         │   TMDB API       │          │   Providers      │
         │   themoviedb.org │          │   vidsrc, etc.   │
         └──────────────────┘          └──────────────────┘
```

### Data Flow: Browsing & Metadata

```
User opens app
  → LocaleBootstrap & AppLoadingScreen render immediately during startup hydration while App.tsx loads the keychain TMDB key and prefetches catalogApi.getHome
  → Renderer sends structured TMDB paths and parameters through the preload bridge; Main owns keychain access, SQLite tmdb_cache (lazy localFallback on cache+network miss, 5-minute throttled expiry purge), and network fetches
  → catalogApi.getHome loads trending and genre discover rows concurrently via Promise.all
  → React displays catalog content
```

### Data Flow: Playback & Positions

```
User watches content
  → Main process runs priority-ordered staggered race across enabled providers in muted hidden extraction windows (top 8 fast/high-res providers in Batch 0/1, 250ms batch stagger)
  → Tiered progressive discovery resolves immediately on validated non-CAM 4K (2160p), allows 2.2s for 1080p/1440p -> 4K upgrades or 8.5s for 720p upgrades, and supports immediate per-renderer supersession / providers:cancelSearch teardown
  → Winner stream URL is sent back (with HLS proxy sorting 2160p -> 1440p -> 1080p -> 720p master variants); VideoPlayer mounts with abrEwmaDefaultEstimate: 8_000_000 and startLevel: -1 (AUTO)
  → Every 10s, Player emits position update
  → Main process updates the local SQLite 'playback_positions' table
  → Browse page fetches continue-watching lists directly from SQLite, hydrating details from TMDB
```

---

## 4. Client Architecture — Electron + React

The renderer loads the Home, Movies, Series and Library routes with the application
shell. Hover or keyboard focus starts the destination query against the same TanStack
Query cache used by the page. The navigation indicator moves independently of the
data request. On a cache miss, the destination displays its own skeleton while the
catalog or local history loads.

Startup waits for the saved locale and catalog key. The HLS player loads on demand
behind a playback-specific error boundary. In Vite development sessions, `hls.js`
is prebundled with the initial dependency scan. A component load failure leaves the
app available and offers a reload to fetch a fresh module graph.

### Process Model

```
Main Process (Node.js)
├── BrowserWindow (main app, HashRouter)
├── SQLite Manager (better-sqlite3)
├── IPC Handlers
│   ├── keychain:* — OS keychain via keytar
│   ├── api:request — restricted GitHub Help Center proxy
│   ├── tmdb:* — keychain-backed repository, JSON cache, cache controls
│   ├── library:* — watchlist, history, position CRUD
│   ├── providers:* — provider preferences, scrape race & providers:cancelSearch
│   └── download:* — offline HLS downloader
├── Stream Extractor (Muted Hidden BrowserWindows)
└── Local Stream Proxy (bypasses browser CORS, sorts high-res variants & rewrites manifests)

Renderer Process (Chromium)
└── React app (HashRouter)
    ├── Startup: LocaleBootstrap (lightweight bg-km-bg placeholder) + App.tsx concurrent Routes inside AppShellLayout (non-player shell routes; /player/* outside; INTRO_SAFETY_TIMEOUT_MS = 7600, INTRO_EXIT_DURATION_MS = 360) + AppLoadingScreen (two-phase 'intro' -> 'loading': 4.90s 720×720 60fps transparent yuva420p intro.webm VP9+Opus with glow-synced legato flute Do5/Mi5/Sol5 + 3-tap stereo ping-pong echo + hall reverb + <340 Hz halo and 4.9s .km-intro-aura, followed by 2000ms INTRO_POST_LOADING_MS koko-logo-mark.png + role="progressbar" km-intro-loader; shouldSkipIntroImmediately skips jsdom, prefers-reduced-motion: reduce, navigator.webdriver === true, and direct #/player routes)
    ├── Shell & Motion Primitives: AppShellLayout (<Outlet /> + AppShellContext + scroll reset) + always-transparent .km-topbar (data-scrolled shadow) + wordless .km-brand koko-logo-mark.png with koko-logo hover video (256×256 yuva420p koko-logo-hover.webm crossfade on hover/focus), shared categoryTitle helper, .km-hero-ambient + .km-cast-strip + cumulative ContentRow arrows, DarkSelect, Skeleton, LibraryMenu (140ms close, staggered frosted tiles), WAAPI/compositor springs (SlidingNavIndicator 240–380ms persistently mounted, FloatingNotchTabBar 280ms imperative DOM slide across Settings/History/Seasons, SpinSwapIcon 240ms, ToggleSwitch 240ms) + bounded IPC/proxy/torrent lifecycles
    ├── Pages: Browse, Search, ContentDetail, Player, Settings, Downloads, ...
    ├── i18next resources: en-US, es-ES, fr-FR
    ├── API clients → window.electronAPI (contextBridge IPC calls; localhost:5173 dev bridge in DEV only)
    └── Stores: auth (Zustand, seeds local identity), settings, queryClient (TanStack Query)
```

The persisted language is read before the renderer mounts. A live change first updates i18next and `document.documentElement.lang`, then persists through the preferences IPC, rebuilds the native Electron menu, and invalidates locale-sensitive TanStack Query data. If persistence fails, the renderer and native menu roll back together. TMDB requests carry the normalized locale and include it in the main-process cache key.

The Electron menu model is build-independent: View always exposes the standard `toggleDevTools` role, while File/Edit/View/Window/Help labels are selected from the same normalized locale family.

---

## 5. Providers Framework

The main process ships a fixed, verified provider registry (`ALL_PROVIDERS`), ordered so the top 8 fast/high-resolution providers (`vidbinge`, `vidsrc`, `vixsrc`, `vidsrc-su`, `vidlink`, `vidsrccc`, `moviesapi`, `vidsrc-pro`) fill the first 8 concurrent extraction slots immediately, with `vixsrc` in Batch 0 so multi-audio HLS extraction starts at `t = 0ms`. Provider definitions remain simple deterministic embed-URL builders and are retained as the rollback/reference implementation. A separate runtime contract declares each provider's allowed HTTPS host, bounded extraction policy, request schema, health state, and diagnostics behavior.

Enabled providers run through a 250ms-staggered quality-aware race and publish live per-provider states (`searching`, `available`, `unavailable`, or `timed-out`) to the source menu. In Fast & Progressive mode, `getProgressiveUpgradeWindowMs` resolves validated non-CAM 4K (`2160p`) immediately (0 ms), holds a 2.2s 4K-upgrade grace window for validated `1080p`/`1440p` streams, and holds an 8.5s upgrade window for `720p` streams while remaining bounded workers continue in the background; Complete Scan waits for every worker or the firm 40-second deadline. Active `getFirstStream` searches are tracked per renderer so starting a new search supersedes the prior one, and `providers:cancelSearch` cancels extraction immediately on back navigation to free all 8 hidden extraction slots. Hidden extraction windows mute audio (`setAudioMuted(true)`), trigger center clicks on `dom-ready` (+250ms) and `did-finish-load` with a 1200ms retry interval, and block `.webp`/`.avif` plus extra ad domains while preserving `hd4u.sbs`. Quality labels combine manifest resolution with explicit or inferred release evidence, leave uncertain release type visibly unverified, and rank CAM/telesync last. Cancellation tears down ephemeral extraction windows, provider sessions deny permissions/popups/downloads, and repeated infrastructure failures temporarily open an in-memory circuit without affecting catalog, library, or offline features. Installable packs and remote registries remain deferred until signing, revocation, isolated execution, permission confirmation, and last-known-good rollback are proven.

Manual source switches are transactions: collected streams commit without another extraction, while fresh extraction has a 20-second main deadline and a 22-second renderer guard. Cancellation, renderer destruction and newer sessions abort or invalidate the pending result. Failed switches restore usable outgoing playback; retry refreshes extraction and retains the last playback position. DNS callbacks cannot retain a pending direct request past cancellation/deadline.

First-frame loading tracks actual fragment bytes/buffer progress with 12-second idle and 45-second absolute limits; torrent seek preparation has its own 90-second limit. Pinned sources/audio selections report a recoverable error instead of silently changing source or spinning forever. HLS.js owns nonfatal retries under bounded load policies; exhausted network errors trigger fallback and media recovery is limited to two real media errors spaced five seconds apart. Autoplay denial exposes a user Play action. Quality lists actual 4K / 1080p / 720p tiers, disables unavailable tiers and keeps AUTO adaptive (`startLevel: -1` with `abrEwmaDefaultEstimate: 8_000_000`). Master probes inspect the highest compatible variant, same-tier manual picks prefer higher bitrate, and HLS downloads choose the highest compatible tier by height then bitrate. Explicit HEVC/Dolby Vision declarations cannot win by advertised dimensions.

The HLS proxy listens only on loopback and sorts high-resolution HLS master playlist variants in descending resolution and bandwidth order (`2160p -> 1440p -> 1080p -> 720p`). Initial targets and every redirect reject credentials, unsafe protocols, localhost, private/LAN, link-local, carrier-grade NAT, benchmark, and multicast addresses. Downloads may use only public HTTP(S) targets or the exact active KokoMovie proxy port.

---

## 6. Data Architecture — Local SQLite

Watchlist, playback tracking, preferences, and download queues are managed in a local SQLite database named `kokomovie.db` located inside the Electron app's `userData` directory.

### SQLite Schema

```sql
-- Track offline HLS video segments
CREATE TABLE downloads (
  id              TEXT PRIMARY KEY,
  content_id      TEXT NOT NULL,
  episode_id      TEXT,
  title           TEXT NOT NULL,
  content_type    TEXT NOT NULL DEFAULT 'movie',
  thumbnail_url   TEXT,
  duration_mins   INTEGER,
  s3_hls_key      TEXT NOT NULL,
  drm_key_id      TEXT,
  status          TEXT NOT NULL DEFAULT 'pending',
  progress_percent INTEGER NOT NULL DEFAULT 0,
  download_speed_kbps INTEGER DEFAULT 0,
  total_segments  INTEGER DEFAULT 0,
  completed_segments INTEGER DEFAULT 0,
  local_dir       TEXT NOT NULL,
  manifest_path   TEXT,
  downloaded_at   TEXT,
  expires_at      TEXT NOT NULL,
  error_message   TEXT,
  headers         TEXT
);

-- Bookmark list
CREATE TABLE watchlist (
  content_id   TEXT PRIMARY KEY,
  content_type TEXT NOT NULL DEFAULT 'movie',
  added_at     TEXT NOT NULL
);

-- Position tracking for Continue Watching
CREATE TABLE playback_positions (
  content_id       TEXT NOT NULL,
  episode_id       TEXT NOT NULL DEFAULT '',
  content_type     TEXT NOT NULL DEFAULT 'movie',
  position_seconds INTEGER NOT NULL DEFAULT 0,
  duration_seconds INTEGER NOT NULL DEFAULT 0,
  completed_at     TEXT,
  updated_at       TEXT NOT NULL,
  PRIMARY KEY (content_id, episode_id)
);

-- Local app settings
CREATE TABLE preferences (
  id               INTEGER PRIMARY KEY CHECK (id = 1),
  language         TEXT NOT NULL DEFAULT 'en',
  subtitle_default TEXT,
  autoplay         INTEGER NOT NULL DEFAULT 1,
  maturity_rating  TEXT NOT NULL DEFAULT 'TV-MA',
  source_discovery_mode TEXT NOT NULL DEFAULT 'progressive'
);
```

---

## 7. Security Architecture

- **Context Isolation**: Enabled in all windows. Renderer processes communicate only through whitelisted IPC channels in the preload script.
- **Keychain Storage**: API keys are saved in the OS keychain via `keytar` to prevent raw exposure on disk or in standard localStorage.
- **Local SQLite DB**: The SQLite file lives in the system's protected user data folders.
- **Portable Offline MP4**: Provider segments are protected only while the download is in progress. After transfer, bundled FFmpeg remuxes video and audio without re-encoding into one standard MP4 in the selected Downloads folder; temporary encrypted segments are removed after successful finalization.
- **Torrent Streaming**: Compatible non-HEVC `2160p` (4K) and `1080p` releases are ranked 4K-first with `qualityInfo` and exposed as one explicit language per source (for example, `Torrent - Spanish-1080P`). MP4, M4V, and WebM use WebTorrent's native seekable byte-range stream; MKV, AVI, and MOV continue through the bounded FFmpeg remux path. HTTP probes are bodyless, stream cleanup follows the outgoing response lifecycle, and each language receives a stable stream token.
- **Torrent Seeking and Audio**: A remux is progressive, so the renderer seeks by reloading the stream token at `?start=…&dur=…`. The stream server maps that time to a byte offset, downloads a forward window of roughly 66 seconds at the release's real bitrate (clamped to 24–256 MiB) before FFmpeg starts, and keeps that read stream flowing — re-arming it if it fails — so WebTorrent keeps prioritizing pieces ahead of the playhead. FFmpeg reads at real time after a short initial burst, so it cannot outrun the download into sparse file data. A window that cannot be fetched in time returns `503` instead of a stream that dies mid-playback. The remux carries a single audible audio stream and no rendition metadata, so the player publishes the requested dub itself as the stream's sole audio entry; HLS sources continue to build their audio list from `AUDIO_TRACKS_UPDATED`.

---

### Bundled FFmpeg

FFmpeg is **not** an npm dependency. `scripts/fetch-ffmpeg.mjs` vendors a checksum-pinned
LGPL-3.0 build (BtbN/FFmpeg-Builds, FFmpeg 8.1) into `client/vendor/ffmpeg/<platform>-<arch>/`,
verifying the SHA-256 of the archive and then reading the configure string back out of the binary
to reject any build carrying `--enable-gpl`, `--enable-nonfree`, `--enable-libx264`,
`--enable-libx265`, or `--enable-libxvid`.

electron-builder copies the per-target binary through `extraResources` to
`resources/ffmpeg/ffmpeg[.exe]`, alongside `LICENSE.txt` and `PROVENANCE.json`. Because it lives
outside the asar archive it is spawned directly and remains user-replaceable, which is what LGPL
§4 requires. `client/src/main/ffmpeg.ts` resolves the path (packaged `resourcesPath` first, then
the development vendor tree) and exports a single `FFMPEG_BIN`; the torrent remuxer and the
download finalizer both consume it. When no binary is present — currently any macOS build — those
two features report a clear error and the rest of the application is unaffected.

This replaced `ffmpeg-static`, whose binary is configured `--enable-gpl --enable-version3` and so
dictated the project's distribution licence. See `docs/LEGAL.md` and `THIRD-PARTY-NOTICES.md`.

---

## 8. Infrastructure

No hosting infrastructure or local Docker orchestration is required. The application only requires the local desktop runtime.

### Linux CPU architectures

Linux packages are produced independently for x64 (`x86_64`) and ARM64 (`aarch64`). Release CI
runs each build on a native GitHub-hosted runner so Electron, `better-sqlite3`, `keytar`, and the
bundled FFmpeg binary all match the package architecture. Since better-sqlite3 v13 the SQLite
addon ships as an ABI-stable N-API prebuild under `prebuilds/<platform>-<arch>.node` rather than
`build/Release/`, so CI names each verified binary explicitly instead of globbing.
The local HTTP proxy and torrent server
bind only to the loopback interface and use Node's architecture-independent socket APIs, so their
IPC and URL contracts are identical on both architectures.

QEMU/binfmt emulation is supported as a development fallback for ARM64 packaging, but emulated
artifacts are not used for releases because native add-ons are safest when installed and rebuilt
on the target CPU architecture.

---

## 9. IPC Bridge & API Contracts

All transactions between the UI and backend logic are defined by the IPC contracts exposed in `client/src/main/preload.ts` under the global `window.electronAPI` bridge:

- `electronAPI.getTmdbApiKey(accountId)` / `setTmdbApiKey(accountId, key)`
- `electronAPI.watchlistGet(profileId)` / `watchlistAdd(contentId, type, profileId)` / `watchlistRemove(contentId, profileId)`
- `electronAPI.positionGet(contentId, episodeId, profileId)` / `positionSave(contentId, episodeId, type, pos, dur, completedAt, profileId)`
- `electronAPI.preferencesGet(profileId)` / `preferencesSave(prefs, profileId)`
- `electronAPI.cancelStreamSearch(searchId?)` (cancels active `providers:getFirstStream` search for the calling renderer)

## 10. Local Library Portability

Manual portability is implemented entirely in the main process. The renderer can request a native save/open dialog, receive a validation preview, and submit a short-lived import token with an explicit `merge` or `replace` decision; it never receives arbitrary filesystem access.

The versioned JSON format includes watchlist, playback history/positions, preferences, and optional bounded catalog artwork. Credentials, downloaded media, and machine-specific paths are excluded. Imports are strict-schema validated, previewed, backed up with SQLite's online backup API, applied transactionally with timestamp-based conflict rules, and artwork files are restored atomically after extension and signature checks. Cloud and watched-folder sync remain disabled and out of scope.

The local `likes` table stores one content ID/type and update timestamp per liked title.
Trusted `library:likes:list` / `library:likes:set` IPC validates access and payloads. Library
exports include an optional `likes` array; older exports without it remain importable.
Merge retains existing likes and applies newer incoming records. Replace clears likes,
watchlist and positions before importing; its preview and confirmation include likes.
Older application versions with strict schemas may reject exports containing the new field.

Home's personalized suggestions select at most six distinct seed titles from explicit likes,
completed or meaningful playback and saved titles, with recency decay and a maximum vote
per title so a series' episode count does not dominate. Existing cache-backed movie/TV
recommendation endpoints supply candidates. Weighted rank fusion deduplicates candidates,
excludes titles already in local signals and retains the existing maturity filter. Failed
seeds do not discard successful ones; no generic trending row is relabeled as personalized.

Stream validation retains release clues from root/final URLs, server filenames and the
inspected variant playlist. Camera evidence overrides positive release claims and pixel
dimensions. Validation promises are reused only within one search for the exact URL and
headers. Different credentials and later searches do not share probes. Source ordering,
the 40-second cap, real HLS quality choices and manual source pinning are unchanged.

## 11. Local diagnostics boundary

Diagnostics flow from main-process operational events into a rotating 512 KiB log with three retained generations. Every field is length-bounded and redacted before persistence. Export does not copy arbitrary logs or database rows: it constructs a schema-v1 report from app/platform metadata, aggregate local-library counts, aggregate download states, and the latest redacted events. A trusted-renderer IPC issues a ten-minute preview token; only that reviewed immutable snapshot can be saved.

## macOS distribution and release assembly — v2.1.0

Mac packages build on native `macos-15-intel` (x64) and `macos-15` (arm64) runners. Each job
installs the lockfile, downloads the checksum-verified official FFmpeg 8.1.2 source artifact from the Linux quality job, compiles it natively and rebuilds native
addons for Electron 43.4.1, runs the real security/SQLite boundary tests and packages DMG/ZIP.
The package verifier checks Mach-O architecture, deep code signatures, FFmpeg's LGPL provenance
and actual AAC/MP4 execution; production fuses are read from the packaged Electron executable.
FFmpeg is outside ASAR and depends only on system dylibs. The source archive ships separately
as a release asset; Linux/Windows keep their retained BtbN LGPL artifacts.

Mac code signing is explicitly ad-hoc because no Apple Developer ID/notarization credentials
are configured. Entitlements retain JIT/native-addon support; DYLD environment injection is
not enabled. Gatekeeper approval and manual updates are documented. The trusted update-mode
IPC directs Settings to the manual download action and prevents Squirrel download/install
attempts on packaged Mac builds. Windows/Linux updater behavior is preserved.

A version preflight checks both packages, both lockfile package entries, the changelog and tag.
Artifact assembly runs on manual dispatch as well as tags, requires all five native targets,
verifies real SHA-512 updater hashes, combines the two Mac manifests without overwriting an
architecture, and generates flat SHA-256 checksums including licenses and corresponding Mac
FFmpeg source. Only a matching version tag publishes the validated bundle.

The source downloader has a finite retry budget for network/5xx/429 failures and fails permanent HTTP errors immediately. Source acquisition happens once in quality; Mac runners rehash the transferred archive. Verified native FFmpeg is cached before app packaging, and the staged signed application crosses architecture/signature/media/startup/fuse checks before archive creation. Mac ZIP uses normal compression; maximum mode added minutes of extra passes without changing runtime behavior.
