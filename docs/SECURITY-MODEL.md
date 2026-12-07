# Security Model

## Trust boundaries

The React renderer is untrusted web content without Node.js integration. The preload exposes limited IPC. The main process owns credentials, SQLite, filesystem access, downloads, updates, and provider orchestration. TMDB, GitHub, providers, CDNs, and torrent peers are untrusted networks.

The normal window uses context isolation, sandboxing, web security, no webviews, and no mixed content. Credential and arbitrary-URL IPC validates sender and payload. The API proxy (`api:request` / `validateApiProxyUrl`) permits HTTPS `GET` only to `api.github.com` on port 443, with restricted headers, 20s timeout, and a 5 MiB response limit, while TMDB catalog queries run through dedicated `tmdb:*` IPC handlers (`ipc/tmdb-repository.ts`).

Since v2.0.0, the production renderer's script policy is `script-src 'self'`; inline
scripts and dynamic evaluation are blocked. Vite embeds the policy into the local HTML
entry, and main applies policy headers only to the trusted main frame. Blob workers are
explicitly permitted for media processing. Development permits Vite's inline/eval/HMR
behavior separately. Style, media, connection and frame origins remain compatible with
existing external providers; they are not limited to a finite provider allowlist by this
change. See [Electron's security guidance](https://www.electronjs.org/docs/latest/tutorial/security).

## Credentials and local data

The TMDB credential is stored for the single local identity in the OS keychain. New plaintext fallback storage is prohibited. A legacy plaintext credential is deleted only after successful keychain migration. Library state and downloads remain on-device; there is no telemetry or analytics. Logs must not contain credentials or token-bearing headers, and renderer `[Stream] Source:` logs strip query/credential parameters (`kmc`, `token`) via `redactStreamUrlForLog` in `ContentDetail.tsx`.

## Extraction

Each attempt uses a random ephemeral session and hidden window. Node integration and webviews are disabled; isolation, sandboxing and web security are enabled; permissions, downloads, and popups are denied. Provider browser traffic uses the filtered proxy with loopback bypass disabled. Attempts and lifetimes are bounded.

## Filesystem, network, and updates

IPC paths must resolve beneath application-owned roots. Network operations need destination policies and time/size bounds. Loopback media servers bind only to loopback. Release authenticity depends on platform signing and artifact metadata; production releases must document platform limitations and publish checksums.

Torrent download exceptions require the actual bound IPv4 endpoint, a live selected file
and process capability. Cache deletion is restricted to newly registered torrent directories,
with stream/process/store closure awaited first. Download jobs own their children and
published files; cancellation and application quit wait for teardown. Finished portable
files require explicit removal, and unfinished expiry revalidates state before claiming a row.
The four-slot torrent pool evicts only idle, unreserved allocations. Serialized acquisition,
short issued-URL reservations and accepted-job leases prevent ordinary source selection
from cancelling another active consumer. Forced shutdown still cancels and awaits resources.
Shared resolver failure does not confer ownership to destroy an existing allocation.

TMDB access is restricted to catalog, related-title, account-free search and maturity metadata.
The removed watch-provider/country-list endpoints are not part of the current capability set.

Windows v2.0.0 source verification produced an unsigned local unpacked package. Its
RunAsNode, NODE_OPTIONS and CLI inspect fuses were disabled and read back from the actual
executable. This does not provide Authenticode authenticity or ASAR-integrity verification;
the existing packaging still uses `asar: false`. Signing and installed upgrade checks require
a separate release operation and signing identity.

## Residual risks

- External provider pages and media still use broad compatible origins; browser isolation and the filtered proxy do not establish trust in their content.
- Third-party streams, torrents, subtitles, and metadata are hostile inputs.
- Remaining IPC surfaces need progressive schema hardening as Phase 6/7 contracts stabilize.
- Dependency and Electron/Chromium advisories require continuous review.

## v2.1.0 Mac distribution

macOS packages are ad-hoc signed, retain hardened runtime/JIT/native-addon entitlements and
have production fuses verified after packing. The DYLD environment entitlement is removed.
Ad-hoc signing is not Apple Developer ID/notarization or proof of publisher identity. Mac
updates use a trusted manual-delivery mode instead of Squirrel automatic installation.

Native runner jobs verify packaged architecture, code signatures, SQLite/keytar loading and
LGPL FFmpeg execution/provenance. Every release is assembled and checked before publishing:
version/tag consistency, all platform assets, actual updater SHA-512 values and flat SHA-256
checksums. Corresponding Mac FFmpeg source accompanies the release. CI does not establish
Gatekeeper approval on a downloaded/quarantined install or a real installed upgrade.
