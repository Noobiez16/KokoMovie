# Changelog

All notable changes to KokoMovie PC are documented here.
Format follows [Keep a Changelog](https://keepachangelog.com/en/1.0.0/).
Versioning follows [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [2.2.1] — 2026-12-27

### Added
- **Shared Resilient DNS Helper (`client/src/main/providers/resilient-dns.ts`)**: Consolidated `resilientLookup` and `resolvePublicAddresses` into one shared module (`dns.lookup` first to respect `/etc/hosts` and VPNs, falling back to `1.1.1.1` / `8.8.8.8` / `9.9.9.9` with `timeout: 2000, tries: 1` on non-policy failures, never falling back when system DNS returns a private/reserved IP, and tracking `sawUnsafeAddress` so empty public DNS answers preserve the original error instead of emitting a misleading `EACCES`).

### Fixed
- **Playback & Download Failures on ISP-DNS-Filtered CDNs (e.g. `*.vix-content.net`)**: In `client/src/main/providers/http-agents.ts`, attaching `guardedLookup` directly to `new http.Agent` / `new https.Agent` overrode per-request `opts.lookup = resilientLookup` in Node.js (causing every VixSrc video/audio segment and download on ISP-filtered networks to fail with `getaddrinfo ENOTFOUND` → `502` → *"Finding another working source…"* → *"Stream error"*). Both keep-alive agents now bind `resilientLookup` directly while keeping `rejectUnauthorized: true`.
- **Extractor DNS Consistency**: Wired `stream-extractor/egress-policy.ts`, `stream-extractor/filtering-proxy.ts`, and `stream-extractor/index.ts` (`shouldBlock`) onto `resilient-dns.ts` so ISP-filtered embed/CDN hosts are no longer rejected with `ERR_BLOCKED_BY_CLIENT` or negatively cached for 3 minutes when resolvable via public DNS. Private/reserved IP blocking (`EACCES`) remains enforced on every path.
- **HLS Child Variant Header Preservation & Error Diagnostics**: Added `buildVariantProbeHeaders` in `client/src/main/ipc/providers.ts` so child variant playlist probes inherit non-credential headers (`Referer`, `Origin`, Chrome `User-Agent`) from the master playlist request while strictly stripping `Authorization`, `Cookie`, and `Proxy-Authorization` across origins (evaluated against the original master URL `url`, not redirected `finalUrl`). `fetchNode` and variant validation failures now include safe error codes/reasons in redacted diagnostics.
- **Cast Avatar Portrait Framing**: Replaced `object-position: top` / `object-top` with `object-position: 50% 35%` in `client/src/renderer/styles/content-detail.css` and removed the duplicate `object-top` utility class in `client/src/renderer/pages/ContentDetail.tsx` so tight `2:3` TMDB headshots center cleanly inside the `88×88` circular avatar without clipping chins or mouths.

### Changed
- Aligned root, workspace, lockfile, test metadata, README, and documentation at `2.2.1` (retaining `2.2.0` historical release records).
- Updated DNS/agent/detail regression coverage in `http-agents.test.ts`, `main-lifecycle-leaks.test.ts`, `source-discovery-ipc.test.ts`, `hbo-series-detail.test.tsx`, `release-artifacts.test.ts`, and `runtime-hardening.test.ts`.

### Audit Notes (External Providers, 2026-12-27)
- `moviesapi.to` and `vidsrc.pro` currently return `ENOTFOUND` across system DNS, `1.1.1.1`, `8.8.8.8`, and `9.9.9.9`.
- `vsrc.su`, `vidsrc.rip`, `vidbinge.dev`, `autoembed.to`, `vidsrcme.su`, and `embed.su` fail raw Node TLS verification with `UNABLE_TO_GET_ISSUER_CERT_LOCALLY`; `vidsrc.in` and `vidsrc.rip` also returned undersized placeholder payloads (`~1.1–1.4 MB`) rejected by validation.
- `www.2embed.cc` returned `HTTP 403`, `vidsrc.cc` hit `TIMEOUT`/`ECONNRESET`, and `SuperEmbed` exceeded the preserved `2 MiB` manifest probe cap (`Media probe body too large`).
- `vixsrc.to`, `vidlink.pro`, and `vidsrc.su` returned `HTTP 200` (with `sc-u16-01`, `sc-u2-01`, and `sc-u3-01.vix-content.net` verified `HTTP 200` through the compiled `httpsAgent` fallback).

### Verification
- **Post-Edit v2.2.1 Verification**: All release gates exited `0`: `node scripts/verify-release-version.mjs` (`Verified release v2.2.1`), `git diff --check`, `npm run typecheck` (renderer, E2E, and main), `npm run lint` (`0` errors/warnings), `npm test` (`107/107` test files, `808/808` tests passed in `28.08s`), `npm run audit:production` (`Production audit passed with no high or critical findings.`), `npm run check:licenses` (`228` production packages compatible with `GPL-3.0-or-later`; `3` vendored FFmpeg target(s) verified LGPL), `npm run build` (`194` Vite modules transformed in `2.67s` + `tsc -p tsconfig.main.json`), `npm run verify:fuses --workspace=client` (`Electron production fuses verified on the installed runtime.`), and `npm run test:e2e --workspace=client` (`22/22` Electron E2E specs passed in `2.2m`: `dev-player-loading.spec.ts` `1/1`, `electron-boundary.spec.ts` `7/7`, `fullscreen-video.spec.ts` `3/3`, `platform-ui.spec.ts` `9/9`, `portable-download.spec.ts` `1/1`, `provider-switching.spec.ts` `1/1`), with `logo.png` SHA-256 `EE5C1EF3359A6E459C92090623487664B2444F1B37AD4A75EA04D48A68608650` preserved (see [v2.2.1 verification notes](testing.md#v221-playback-dns-resilience-and-cast-framing)).

---
## [2.2.0] — 2026-11-26

### Added
- **Wordless Brand Emblem, 4.90s Ping-Pong Echo Flute Intro & Two-Phase Loader**: Added `client/src/renderer/assets/koko-logo-mark.png` (`512×512` wordless transparent RGBA palm emblem rendered by `.km-brand` in `AppLayout.tsx` and `DesktopRequired.tsx`, preserving `logo.png` untouched and removing heavy blur filters from `logo.svg`) and `client/src/renderer/assets/intro.webm` (`4.90s` video / `4.908s` container, `2,769,745` bytes, `720×720` `60 fps` `294` frames = `268` active + `26` transparent zero-alpha tail frames, transparent `yuva420p` (`alpha_mode=1`) VP9 + Opus `48000` Hz `160k` stereo intro rendered by `AppLoadingScreen.tsx` over `--km-bg` `#110c1e` inside `.km-intro-stage` `min(64vmin, 560px)` with `.km-intro-aura` (`animation: km-intro-breathe 4.9s ease-in-out both`), `[data-ready="true"]` reveal transition, glow-synchronized legato orchestral concert flute `Do5` (`523.32 Hz`) → `Mi5` (`659.55 Hz`) → `Sol5` (`784.06 Hz`) with 3-tap stereo ping-pong echo (`0.28s` R, `0.56s` L, `0.84s` R), `2.0s` concert-hall convolution reverb resolving cleanly to `-240.0 dBFS`, and `< 340 Hz` `-20 dB` orchestral halo, unmuted autoplay with automatic muted fallback if blocked). `AppLoadingScreen.tsx` runs two phases (`phase: 'intro' | 'loading'`, `data-phase`): after `intro.webm` ends, it transitions to a minimalist `2000ms` (`INTRO_POST_LOADING_MS = 2000`) loading phase showing `koko-logo-mark.png` (`.km-intro-loader-emblem`) and `role="progressbar"` (`data-testid="km-intro-loader"`, `.km-intro-loader-bar`), supporting click/`Escape`/`Space`/`Enter` skip and clean timer cancellation across both phases (`INTRO_SAFETY_TIMEOUT_MS = 7600`, `INTRO_EXIT_DURATION_MS = 360` in `App.tsx`, immediate bypass via `shouldSkipIntroImmediately()` for jsdom, `prefers-reduced-motion: reduce`, `navigator.webdriver === true`, and direct `#/player` routes with `showIntroOverlay = !introDone`, concurrent `<Routes>` mount once `tmdbKeyHydrated` resolves, lightweight `bg-km-bg` status placeholder in `LocaleBootstrap.tsx`, and `koko-logo-mark.png` fallback on error or reduced motion; verified in `AppLoadingScreen.test.tsx` (`6/6`) and `platform-navigation.test.tsx`).
- **Tiered Progressive Stream Upgrade Window**: Added `getProgressiveUpgradeWindowMs` so validated non-CAM 4K (`2160p`) sources resolve immediately (0 ms), validated `1080p`/`1440p` streams wait only a fast 2.2s 4K-upgrade grace window instead of blocking up to 40s across all 17 providers, and `720p` streams wait up to an 8.5s upgrade window.
- **Active Search Supersession & IPC Cancellation**: Added per-renderer `getFirstStream` search tracking and the `providers:cancelSearch` IPC handler (exposed via `cancelStreamSearch` / `providersApi.cancelSearch`) so starting a new search or navigating back immediately cancels active extraction and frees all 8 hidden extraction slots.
- **Locale-Aware Audio Priority & Torrent Cancellation**: Added UI-locale-aligned audio track ranking (`es`/`fr`/`en`), `StreamRequest.audioLang` propagation from `ContentDetail`, `PlayerHost`, and `VideoPlayer` into `providers:getFirstStream` (`validatedRequest.audioLang` wired into `rankProviderResults` in `ipc/providers.ts` for equal-resolution `preferredAudioLang` tie-breaking alongside `multiAudio` tie-breaking), per-renderer `torrent:cancel-resolve` IPC cancellation (`cancelTorrentResolve` / `torrentApi.cancelResolve`), and `HLS` vs `P2P` source badges in the Audio menu.
- **Localhost `5173` Development Bridge**: Added `isDev` `did-fail-load` startup retry (`600ms`) and loopback dev IPC bridge (`127.0.0.1:5174` `/__km_dev_ipc`, closed on `will-quit`) in `main/index.ts`, Vite serve middleware `kmDevIpcBridgePlugin` (`POST /__km_dev/ipc`, 70s upstream timeout + lazy Node fallback for keychain/TMDB/prefs/library) in `vite.config.ts`, dev browser shim `createDevBrowserElectronApi()` (`__isBrowserDevShim: true`, scoped strictly to `import.meta.env.DEV && port === '5173'`) in `dev-browser-bridge.ts`/`main.tsx`, and TMDB HTTPS artwork routing for browser dev sessions in `tmdb.ts` while preserving `<DesktopRequired />` and production security boundaries.
- **Harmonized Design System, DarkSelect & Shimmer Skeletons**: Extended `globals.css` `:root` alongside the 8 preserved base palette tokens (`--km-bg-rgb` through `--km-text-muted`) with harmonized fuchsia/cyan tokens (`--km-fuchsia-rgb`, `--km-cyan-rgb`, `--km-glow-violet`, `--km-glow-cyan`), global 7px pill scrollbars, utility classes (`.km-surface-glass`, `.km-badge-violet`, `.km-badge-cyan`, `.km-switch`), and shimmer/entrance animations (`.km-skeleton` / `@keyframes km-shimmer`, `.km-dropdown-enter`, `.km-modal-enter`, `.km-toast-enter`) gated under `@media (prefers-reduced-motion: reduce)`. Added `DarkSelect` (`aria-haspopup="listbox"` without `role="combobox"`, keyboard/outside-click navigation) and `Skeleton` primitives (`SkeletonBox`, `CatalogHeroSkeleton`, `CatalogRowSkeleton`, `CatalogGridSkeleton`, `ListRowSkeleton`, `CardGridSkeleton`) with `DarkSelect.test.tsx` and `Skeleton.test.tsx`, and added `main-lifecycle-leaks.test.ts` (5 tests covering diagnostics TTL/bounds, import timer cleanup, extractor abort listeners, stream-segment 502 cleanup, and proxy tunnel teardown).
- Added sliding indicators for the primary and genre navigation, and a tools menu anchored to its launcher.
- **Cast Portrait Strip & Carousel Scroll Coverage**: Added horizontal `.km-cast-strip` (`ContentDetail.tsx`, `content-detail.css`: up to 14 `.km-cast-card` entries with `88px × 88px` circular `.km-cast-avatar` portraits sanitized via `sanitizeMediaUrl`, monogram `.km-cast-avatar-fallback` initials on `null`/unsafe/`onError`, actor names, and roles, covered in `hbo-series-detail.test.tsx`) and `client/src/renderer/components/catalog/ContentRow.test.tsx` verifying 1-click directional scrolling, cumulative rapid click stacking, edge states, and reduced-motion scrolling.

### Changed
- Movies, Series and Library render immediately while their data loads. Hover and keyboard focus warm the same query cache used by the destination.
- Primary and genre indicators use shorter transform animations. Catalog rows share certification requests and Library fetches the visible tab.
- **Priority Bundled Provider Order**: Reordered `ALL_PROVIDERS` so the top 8 fast/high-resolution providers (`vidbinge`, `vidsrc`, `vixsrc`, `vidsrc-su`, `vidlink`, `vidsrccc`, `moviesapi`, `vidsrc-pro`) fill the first 8 concurrent extraction slots immediately, promoting `vixsrc` into Batch 0 so multi-audio HLS extraction starts at `t = 0ms` with a tighter 250ms batch stagger.
- **Accelerated Hidden Stream Extractor**: Muted hidden extractor audio (`setAudioMuted(true)`), added `dom-ready` (+250ms) and `did-finish-load` center clicks with a 1200ms retry interval, and blocked `.webp`/`.avif` plus additional ad domains while preserving `hd4u.sbs`.
- **High-Resolution HLS Fast Start & Proxy Variant Sorting**: Configured `VideoPlayer` with `abrEwmaDefaultEstimate: 8_000_000` while retaining `startLevel: -1` (AUTO), and updated the local stream proxy (`filterAndSortHlsMasterVariants`) to sort high-resolution HLS master playlist variants in descending resolution and bandwidth order (`2160p -> 1440p -> 1080p -> 720p`).
- **Audio Selection Reliability & Live-Verified 4K/Multi-Language P2P Rework**: Replaced naive `.slice(0, 2)` parsing in `normalizeAudioLang`/`parseAudioLangs` (`ipc/providers.ts`) and `normalizeLang` (`VideoPlayer.tsx`) so generic labels (`default`, `original`, `main`, `track`, `audio`, `stereo`, `mono`, `aac`/`ac3`/`eac3`, `und`, `unknown`, `none`, `commentary`, `track 1`) are rejected rather than becoming false ISO codes, while ISO 639-1/2, BCP-47 (`es-419`, `es-MX`, `pt-BR`, `fr-CA`), and full language names/keywords map accurately. Updated `probeTorrentAudio` (`torrent-cache-lifecycle.ts`) for BCP-47 tag capture, per-stream `title:` metadata/audio-descriptor fallback, and non-commentary `(default)` track priority ahead of commentary/narration/SDH. Updated `torrent.ts` to remove `vostfr` from French audio keywords, strip subtitle-only markers, filter false multi-flag packs (`>= 3` flags without explicit audio/dub keywords), exclude oversized `remux`/`bdremux` and `> 18 GB` 8 MiB-piece releases via `parseSizeGb`, prefer `.mkv` headers over EOF-`moov` `.mp4`s, upgrade `normalizeStreamTag`, query regional Torrentio dub providers (`DUB_PROVIDERS_CONFIG` with default-endpoint fallback), sort `getTorrentStreams` per language prioritized by `req.audioLang` (`1080p` preferred for P2P dub speed unless `>= 35` seeders explicit/single-lang 4K), remove the broken `probedTracks.length === 0` fallback in `resolveTorrent` (retaining untagged fallback strictly for `probedTracks.length === 1 && !probedTracks[0]!.lang && parseLangs(name).includes(requestedLang)`), add `-probesize 512k -analyzeduration 1000000 -fflags +genpts` on `startSec === 0` in `serveTranscoded` to eliminate FFmpeg's 5 MB default probe stall after the 2 MiB startup warm, use a 2 MiB / 6s FFmpeg audio probe (`-probesize 1M -analyzeduration 1500000`), and enforce 6s peer check / 10s metadata / 12s startup bounds. Updated `VideoPlayer.tsx` to retain `userSelectedAudioTrackRef` across `AUDIO_TRACKS_UPDATED` (reset on stream/title/episode change), flush buffered audio with `video.currentTime` on track switch, prioritize non-P2P HLS embeds ahead of P2P in `crossSourceAudio`, enforce `declared.includes(norm)` in `tryPlayDub` (never letting single-audio `vixsrc` `audioLangs: []` match foreign dubs, skipping straight to P2P when `vixsrc` already finished/absent, up to 4 candidates, `15s` per-magnet timeout, live `1/4` progress), and restore playback with matching subtitles enabled when no P2P dub swarm has active peers.
- **Lazy SQLite Cache Fallback & Parallel Home Catalog**: Eliminated eager full-table `tmdb_cache` scans on every TMDB request (`localFallback` checks route patterns first and runs lazily only on cache+network miss, `purgeExpiredCache` throttled to 5 min) and parallelized `catalogApi.getHome` trending and genre discover requests.
- **Always-Transparent Topbar, Veo Emblem Hover Video & Rich Hero Composition**: Kept `.km-topbar` `background: transparent` with `border-bottom: 0` across both top (`data-transparent="true"`) and scrolled states in `platform.css` while adding `data-scrolled` in `AppLayout.tsx` for subtle `.km-topbar[data-scrolled='true'] .km-primary-link` legibility `text-shadow` without drawing a scrolled header strip; replaced `.km-brand` SVG ribbon overlays in `AppLayout.tsx` (`BrandHomeLink`) and `platform.css` with `client/src/renderer/assets/koko-logo-hover.webm` (`256×256` transparent `yuva420p` VP9 loop from the `5s–10s` intro segment, audio stripped), mounted on hover/focus and unmounted on leave/blur with `[data-hover-playing='true']` opacity crossfade over `koko-logo-mark.png` under `prefers-reduced-motion: reduce` guards. Centered `.km-genre-navigation` across Movies and Series, streamlined `LibraryNav.tsx` to `Downloads`, and updated the tools menu shortcut in `LibraryMenu.tsx` to `Changelog` (`kokomovie:help`). Upgraded `HeroBanner.tsx` and `platform.css` with a `<div className="km-hero-ambient">` CSS `backgroundImage` backdrop (`z-0`, keeping `ResponsiveArtwork` `.km-hero-artwork` `z-[1]` `object-fit: contain` as the hero's `<img>`), a `.km-hero-eyebrow` accent badge (`catalog.featured` + cyan dot), `clamp(36px, 4.3vw, 58px)` display title, and styled type/genre pills.
- **Persistent Desktop Shell, Fast Route Prefetch, Responsive Row Arrows & Compositor-Optimized Slide Motion**: Added `AppShellContext` and `AppShellLayout` (`<Outlet />` + scroll-top reset on `location.pathname` + standalone `AppLayout` fallback when context is `null`) in `AppLayout.tsx`, wrapping non-player routes in `App.tsx`; updated `Navigation.tsx` to prefetch `catalogHomeOptions` and `['catalog-genres', 'local', i18n?.language]` on `onPointerDown`, `onPointerEnter`, and `onFocus` without adding auto-mount sibling prefetch in `Movies.tsx` or `Series.tsx` (preserving strict TMDB request counts), consolidated category headings into shared `categoryTitle(genre, collection, t)` in `genreLabel.ts` across `Browse.tsx`/`Movies.tsx`/`Series.tsx`, and kept `<GenreNavigation>` mounted at a stable tree slot inside a single `<AppLayout>` across `Movies.tsx` and `Series.tsx` so genre switches never remount the pill; updated `SlidingNavIndicator.tsx` and `platform.css` (`will-change: transform, width`, `contain: layout style paint`) to animate `width`/`height` + `translate3d` (`240ms` primary, distance-scaled `280–380ms` genre track with `scrollIntoView`, `cubic-bezier(0.22, 1, 0.36, 1)`) without `scaleX` cap distortion alongside `160ms` `.km-route-content` (`km-route-enter`) micro-fade; updated `FloatingNotchTabBar.tsx` (`280ms` imperative DOM measurement + mid-flight WAAPI `.km-notch-indicator` slide with `contain: layout style paint`, eliminating duplicate React re-renders and JS timers) and wired `Settings.tsx` section tabs through it; removed competing CSS `transform` transitions on `.km-switch-thumb` in `globals.css` so `ToggleSwitch.tsx` drives `translate3d` cleanly via WAAPI, replaced `transition-all` / background-color paints with compositor `opacity` and `transform` in `ContentCard.tsx`, `DarkSelect.tsx`, and `.km-input`, added `translate3d` keyframes and `contain` / `will-change` hints across `.km-cosmic-background`, `.km-hero-ambient`, `.km-menu-panel`, `.km-row-track`, `.km-content-card`, and `.km-spin-swap` under `prefers-reduced-motion: reduce`. Upgraded `ContentRow.tsx` arrows to `z-20` `w-10 h-10` frosted circles with cumulative clamped `targetScrollRef` + `scrollTo` (resetting on `scrollend`, `450ms` fallback, and manual `wheel`/`pointerdown`/`touchstart`) plus `ResizeObserver` / `requestAnimationFrame` edge tracking.
- **Dead-Code & Obsolete CSS Cleanup**: Removed unused files (`renderer/pages/Home.tsx`, `renderer/store/ui.ts`, `renderer/components/ui/Input.tsx`, `renderer/hooks/useProfiles.ts`), removed unused keys/actions (`home`/`history`/`help`/`back`/`panel` in `Icon.tsx`; unused `logout` action in `store/auth.ts`), and pruned obsolete tokens/selectors/duplicate reduced-motion rules across `globals.css` (`--km-header`, `--km-sky-rgb`, `--km-sky`, `--km-gradient-brand`, `.km-card`, `.km-link`, `.km-glass-panel`, `.km-badge-fuchsia`, `.km-progress-fill`, `.km-range-slider*`, `.km-btn-glass`, duplicate `.km-header-search-*` reduced-motion block, obsolete `.km-brand img` reduced-motion rule) and `platform.css` (`--km-motion-tab`, redundant `.km-topbar[data-transparent='true'] { background: transparent; }`, dead `.km-season-tabs*`/`.km-episode-heading*`/`.km-episode-runtime`/`.km-episode-grid` media overrides).
- **Production Dependency & Zod v4 Audit Hardening**: Upgraded `zod` (`^3.25.76` → `^4.6.7`, resolved `4.6.7`) with explicit `z.record(keySchema, valueSchema)` and `code: 'custom'` migrations across 5 `client/src/main/` contracts (`ipc/security.ts`, `providers/contracts.ts`, `download-contracts.ts`, `library-portability.ts`, `ipc/tmdb-repository.ts`), bumped `react-router-dom` (`7.18.2` → `7.18.7`), updated transitive dependencies (`cross-spawn@7.1.2`, `ws@7.5.14` under `discord-rpc`, `ws@8.23.1` under `bittorrent-tracker`), and pinned root `overrides` `ip-address: ^10.7.4` (`10.7.7`) and `ip: npm:@webpod/ip@0.6.1` (`MIT`) to eliminate `ip@2.0.1` (`GHSA-2p57-rm9w-gvfp`), clearing all production audit findings cleanly (`npm run audit:production` exit `0`).
- Aligned root, workspace, lockfile, desktop and browser-development build metadata at `2.2.0`; refreshed all 5 live `1440×900` (`en-US`) `docs/screenshots/*.png` previews (`home.png`, `catalog-gallery.png`, `title-details.png`, `inline-search.png`, `settings.png` strictly on Preferences) and `README.md`, and deleted 11 GitHub Releases strictly older than `v2.0.0` (`v1.0.4-beta`–`v1.5.5`, keeping `v2.1.0` Latest and `v2.0.0` with git tags untouched).

### Fixed
- Prebundled HLS during Vite startup and removed the unused query devtools. A failed player import now offers Reload and Back without unmounting the application.
- **Cancel & Play Recovery**: Cancelling an in-flight source or dub switch now aborts main-process torrent resolution (`torrent:cancel-resolve`), preserves the active `<video>` session, restores pre-switch state, and resumes playback instead of triggering `Stream Error`. Clearing `hlsError` properly re-binds `hls.js`, media listeners, and subtitle tracks to the remounted `<video>`, and `handlePlayPause` reads `video.paused` directly.
- **Series Provider Switch Recovery**: Eliminated infinite `"Loading video…"` hangs in `VideoPlayer.tsx` when manually switching to dead or stalled episode providers: pinned sources allow at most 1 mid-playback `hls.startLoad()` retry (`pinnedRetryCountRef`), restoring `lastWorkingSourceRef` (recorded in `markSourceWorking` on `playing` / `timeupdate`) with `sourceSwitchNonce` HLS re-initialization and localized `player.sourceFailedRestored` notice across `en-US` / `es-ES` / `fr-FR`—or unpinning into `selectAutomaticFallback` (`awaitingFallback` while sources remain `'searching'`, or surfacing `hlsError` immediately when no prior working stream exists); capped fatal `Hls.ErrorTypes.MEDIA_ERROR` recoveries in `mediaErrorCountRef` at 2, fast-failed dead `403`/`404`/`410` HTTP and `MANIFEST_LOAD_ERROR`/`MANIFEST_PARSING_ERROR` network failures into `autoFallback`, tightened initial-load watchdog from `25000ms` to `15000ms`, handled already-buffered `video.readyState >= 3` on attach, and added 4 regression tests in `VideoPlayer.test.tsx`.
- **Fluid Player Settings Menu**: Moved `HomeRow` and `BackHeader` out of `PlayerControls` render scope so `<button>` DOM nodes are not unmounted during `timeupdate`/`buffered` updates, pinned controls while the Settings menu is open, added `type="button"` across menu controls, and stopped click/pointer propagation inside the menu popup.
- **Carousel Arrow Press & Scroll Reliability**: Replaced `-translate-y-1/2` on `ContentRow.tsx` arrow buttons (`km-row-arrow`) with `-mt-5` (`top-[42%]` on `w-10 h-10`) and switched `.km-icon-button:active` in `platform.css` from `transform: scale(.975)` (and `transform: none !important` under reduced motion) to the standalone CSS `scale: .96` (`scale: 1 !important` under reduced motion) so pressing an arrow never drops it 20 px out from under the cursor and cancels the click; verified in `ContentRow.test.tsx` and real Chromium mouse-down/click assertions in `platform-ui.spec.ts`.
- **Main-Process Resource/Cache Bounds & Renderer Leak/Redaction Guards**: Bounded and cleared ephemeral state and listeners across main/renderer: `diagnostics.ts` (`pruneExpiredPreviews`, `.unref()` TTL timer cleanup, `MAX_PENDING_PREVIEWS = 10`), `library-portability.ts` (`deletePendingImport` timer clear + `MAX_PENDING_IMPORTS = 3`), `filtering-proxy.ts` (`TUNNEL_TIMEOUT_MS = 30_000`, `request.once('error')`/destroyed guard in `forwardHttp`, symmetric `closeTunnel` teardown in `openTunnel`), `stream-extractor/index.ts` (`MAX_HOST_RESOLUTION_CACHE = 512` + `AbortSignal` listener cleanup in `extractStreamWithRetry`), `ipc/providers.ts` (`cleanupClientLifecycle()` + `done = true` on early `502` exits in `streamSegment`), `ipc/torrent.ts` (`MAX_TORRENTIO_CACHE_ENTRIES = 200`, `ensureServer()` before registration, listener detachment on reuse/abort/`shutdownTorrentService`), `PlayerHost.tsx` (`cancelled` async guards, offline blob-URL revocation, `window` PiP drag/resize listener cleanup on exit/unmount), `VideoPlayer.tsx` (`providersApi.list()` unmount guard, cleared `streamTimer`/`autoSyncResetTimerRef`, `mountedRef` + `switchGenRef` async bailouts), `ContentDetail.tsx` (`raceWithTimeout` `try/finally { clearTimeout(...) }` across all 3 resolve/scrape calls and `redactStreamUrlForLog` stripping query/credential params such as `kmc`/`token` in console output), and `Settings.tsx` (`active` unmount guard on startup IPC fetches); covered in `main-lifecycle-leaks.test.ts`, `PlayerHost.test.tsx`, `VideoPlayer.test.tsx`, `hbo-series-detail.test.tsx`, and `settings-groups.test.tsx`.

### Verification
- **Round 11–15 Baselines**: `npm test` passed `98/98` files in Rounds 11–14 (`726`–`731` tests) and `99/99` files (`742/742` tests in `33.42s`) in Round 15 (`npm run build` `191` modules in `2.74s`, `npm run check:licenses` `225` GPL-3.0-or-later packages + `3` LGPL FFmpeg targets, `typecheck`, `lint`, `git diff --check`, and `19/19` Electron E2E tests in `1.3m` all passed).
- **Round 16 Verification (4.90s Echo Intro, 2s Loader, Audit Hardening, Docs & Release Prep)**: Complete 9/9 release verification passed after final lockfile, Zod v4, and documentation changes: `npm test` passed `99/99` test files and `743/743` deterministic tests (`0` failed, `0` skipped in `30.14s`, including `AppLoadingScreen.test.tsx` `6/6`), `npm run typecheck`, `npm run lint` (`0` errors/warnings), `npm run build` (`vite build` `189` modules transformed in `2.45s` including `dist/assets/intro-BQ2UKIcQ.webm` `2,769.74 kB`, `dist/assets/koko-logo-hover-Cl_N-mvy.webm` `803.76 kB`, and `dist/assets/koko-logo-mark-BcSfup2h.png` `194.20 kB` + `tsc -p tsconfig.main.json`), `npm run check:licenses` (`228` production packages compatible with `GPL-3.0-or-later`; `3` vendored FFmpeg target(s) verified LGPL), `npm run audit:production` (`Production audit passed with no high or critical findings.`), `git diff --check`, and `npm run test:e2e --workspace=client` (`19/19` E2E specs passed in `1.5m`: `dev-player-loading.spec.ts` `1/1`, `electron-boundary.spec.ts` `7/7`, `fullscreen-video.spec.ts` `2/2`, `platform-ui.spec.ts` `8/8`, `portable-download.spec.ts` `1/1`) all exited `0` with all 5 live `1440×900` PNGs verified, `2.2.0` versions unchanged, and `logo.png` SHA-256 preserved (see [v2.2.0 regression checks](testing.md#v220-navigation-and-playback)).
- **Post-Merge v2.1.0 + v2.2.0 Verification**: Complete post-merge release verification passed across all gates: `node scripts/verify-release-version.mjs` (`Verified release v2.2.0`), `git diff --check`, `npm run typecheck` (renderer, E2E, and main), `npm run lint` (`0` errors/warnings), `npm test` (`107/107` test files, `804/804` tests passed, `0` failed, `0` skipped in `30.06s`), `npm run audit:production` (`Production audit passed with no high or critical findings.`), `npm run check:licenses` (`228` production packages compatible with `GPL-3.0-or-later`; `3` vendored FFmpeg target(s) verified LGPL), `npm run build` (`194` Vite modules transformed in `2.67s` + `tsc -p tsconfig.main.json`), `npm run verify:fuses --workspace=client` (`Electron production fuses verified on the installed runtime.`), and `npm run test:e2e --workspace=client` (`22/22` Electron E2E specs passed in `2.2m`: `dev-player-loading.spec.ts` `1/1`, `electron-boundary.spec.ts` `7/7`, `fullscreen-video.spec.ts` `3/3` at `720p`/`1080p`/`2160p`, `platform-ui.spec.ts` `9/9`, `portable-download.spec.ts` `1/1`, and `provider-switching.spec.ts` `1/1`), with `logo.png` SHA-256 `EE5C1EF3359A6E459C92090623487664B2444F1B37AD4A75EA04D48A68608650` preserved (see [v2.2.0 regression checks](testing.md#v220-navigation-and-playback)).

---
## [2.1.0] — 2026-10-26

### Added & Changed
- Added native macOS Intel (x64) and Apple Silicon (arm64) DMG and ZIP builds. macOS
  bundles a checksum-pinned, native LGPL FFmpeg build from official 8.1.2 source.
- Added shared checksum-verified source transfer, bounded download retries and staged Mac verification before archiving.
- Added Mac runner, architecture, native-module, code-signature, FFmpeg execution and
  Electron security checks. Release assembly validates every platform before publication,
  combines Mac metadata without architecture collisions and hashes all downloadable assets.
- macOS builds are ad-hoc signed and use manual updates. They are not Apple-notarized;
  Gatekeeper approval may be required. Windows and Linux update delivery is unchanged.
- App, lockfiles, changelog and release tag use v2.1.0 consistently. The default local packager now dispatches to the same configuration as the native release job.
- Added a persistent Like toggle and Home suggestions ranked from local likes, meaningful
  watch history and My List, with bounded related-title lookups and maturity filtering.
- Added likes to manual library portability, retaining imports of older exports.
- Strengthened CAM/TS release evidence and added visible CAM/unverified-source notices.
  Pixel dimensions remain separate from release quality; unknown sources are not certified.
- Coalesced identical stream validation within each search while preserving quality priority,
  fresh-search validation and credential isolation.
- Updated Zod validation schemas and ip-address to clear current production advisories.
- Genre navigation uses rounded buttons matching the primary navigation.
- Provider switches reuse collected streams immediately, support cancellation and ignore stale
  replies. Failed extraction restores usable outgoing playback; retries obtain fresh media
  and preserve position. Explicit provider/audio choices end in recoverable errors when stalled.
- Bound first-frame loading by actual progress and a firm cap; stop repeated HLS loader resets,
  throttle media recovery and provide a Play action when autoplay is blocked.
- Expose genuine 4K / 1080p / 720p availability, prefer the highest-bitrate matching rendition,
  probe the highest compatible master variant and prefer 4K for compatible HLS downloads.
  Explicit HEVC/Dolby Vision variants follow the existing unsupported-codec policy.
- **Source Discovery Priority**: Automatic discovery prioritizes validated non-CAM sources by available resolution: 2160p/4K, 1440p, 1080p, then 720p. It waits for pending sources below the top tier, resolves a validated non-CAM 4K candidate immediately in progressive mode, and retains the 40-second deadline and explicit CAM/TS fallback warning.
- **Upstream HLS Probe & Bounded Cancellation**: HLS resolution probes read validated public upstream manifests, leave dimensionless media as Unknown, preserve redirected manifest paths and scope credentials cleanly.
- **Native E2E Type Checking & Linux CI Recovery**: Native E2E sources participate in `npm run typecheck` through `client/e2e/tsconfig.json`, torrent fixtures use `node:os.tmpdir()`, and Linux CI runs native fullscreen checks under Openbox/Xvfb.

### Verification
- Source priority, native E2E typing, and Linux CI recovery: 662 deterministic tests and 17 real Electron tests (40.3s) passed alongside renderer/main/E2E TypeScript targets, full lint, production build, and 227 production package / three FFmpeg licence checks.
- v2.1.0 macOS/cross-platform assembly run 40280426316 passed hosted quality (723 unit tests), 20 Linux Electron tests, Windows/Linux x64 & ARM64, and macOS Intel/Apple Silicon DMG/ZIP jobs.

---
## [2.0.0] — 2026-10-07

### Added
- README screenshots show the real desktop Home, genre galleries, title details and inline search with live catalog artwork.
- Top navigation with the original centered logo, compact library/tools disclosure, keyboard search shortcuts, and a direct Continue Watching page using existing local records. Login and profile selection remain outside scope.
- Cinematic Home/Movies Featured, real genre navigation, landscape resume cards, saved-library posters, integrated detail heroes, keyboard season tabs and responsive episode cards with separate play/download controls.
- Inline header search expands left and progressively suggests real posters/titles below the field, without leaving the current page while typing. Selection opens details; keyboard navigation, Escape, shortcuts, retries and stale-response protection are included.
- Existing URL-based `/search` links retain their page field, movie/series endpoints, pagination, filter-preserving submission, Back/Forward support and usable cached/downloaded fallback pages.
- Shared page headings and empty/error states with real retry actions; a separate Library tab for existing import/export controls.
- Deterministic UI behavior tests and real Electron desktop smoke coverage with temporary SQLite data and credentials intercepted before startup.
- Actual IPC/SQLite lifecycle regression coverage and a real FFmpeg/Electron test that publishes equal-title movie/episode fixtures and decodes, seeks and plays saved media with HTTP blocked.

### Changed
- Header search contracts right on dismissal, immediately disables interaction/queries, cancels closure on reopening and honors reduced motion. Empty/one-character input shows no instructional panel.
- Hero/detail artwork uses complete contain framing, fluid large-screen height, a measured edge transition and density-aware trusted original images with cached fallback. Trailer geometry also contains its complete frame.
- Player Quality presents real 720p/1080p availability, disables missing variants, retains other genuine HLS tiers and reports decoded direct-video quality. Corrected540/cinematic tier classification; source changes clear obsolete variants while fullscreen preserves quality intent and the media session.
- Removed Where to watch completely, including its UI/API, translations, persisted country and specific TMDB endpoint permissions. Existing playback providers and maturity certifications are preserved.
- Removed the topbar separator. Home now has one Continue Watching row instead of a My List row/query. A single localized My Library menu entry and shared page heading join existing saved-list/history tabs while preserving their records and deep links.
- Refined hero, cards, rows and details around the five approved reference compositions while preserving the logo bytes and original base palette. Shared header space remains reserved when the optional hero is absent.
- Added scoped card/menu/route and valid Search/season entry motion with reduced-motion support. Same-route results remount only behind existing valid-data guards; loading episode placeholders do not receive the data-entry animation.
- Movie hero Play runs existing source discovery after approved metadata; series opens episodes. Playback intent is consumed once, retaining cancellation, maturity and CAM checks.
- Locale preference validation now accepts the interface's en-US/es-ES/fr-FR codes and legacy values, fixing language changes reverting to English.
- Torrent downloads now accept only the main process's live selected file on its actual IPv4 server, with the session capability; ordinary outbound DNS/TLS guards remain in place.
- Invalid download/proxy redirects and late redirect-body errors now settle as controlled failures instead of throwing outside their request callbacks.
- Production audit validation rejects execution failures, malformed/incomplete reports, inconsistent severity totals and clean reports with failure exits. Compatible patches update js-yaml to 4.3.2 and ip-address to 10.7.3.
- Trending See All preserves its weekly all/movie/TV collection, uses real trending pagination, normalizes legacy links and retains distinct movie/TV IDs.
- Download jobs own cancellation and FFmpeg lifetimes. Pause/resume waits for the previous generation; cancellation/deletion waits for teardown and artwork before cleanup. Application quit awaits download and torrent teardown.
- Portable media and sidecars use exclusive creation, preserving existing files. Rollback removes only files allocated by the failed job. Expiration revalidates live unfinished rows before deletion, retaining downloads that completed during another job's teardown.
- Completed portable downloads remain until explicit removal. Unfinished work retains the 30-day cleanup policy shown in Downloads and Storage settings; interrupted jobs retain recoverable encrypted staging.
- Each torrent has its own registered cache directory. Cleanup waits for filesystem-store closure, streams, responses, audio probes and remux children. Unowned cache contents are preserved. fs-chunk-store 5.0.1 is now an explicit production dependency.
- Torrent resolution serializes allocation within four slots and evicts only idle entries. Active consumers, issued URL handoff and accepted queued downloads retain ownership; failed audio lookup preserves shared torrents. All-busy responses explain the retry in EN/ES/FR, and job leases release on completion, failure, removal, expiry and shutdown.
- Production renderer scripts permit only local modules; inline scripts and dynamic evaluation are blocked. Build-time file CSP permits media workers and retains existing media/frame compatibility. Development HMR permissions remain separate.
- Fuse verification can inspect a supplied packaged executable without modifying it.
- All current package versions target 2.0.0. Installer publication is handled by the tag-triggered release workflow after all gates succeed.

### Fixed
- Opening the development renderer in a regular browser now shows localized desktop guidance instead of crashing on absent Electron subscriptions. App and PlayerHost mount only when the preload bridge exists; no desktop API is exposed through HTTP.

### Verification and remaining work
- Fullscreen polish: 616 deterministic tests and 17 real Electron tests (37.3s), both TypeScript targets, full lint 0 errors/0 warnings, build and licenses passed. Real 720p/1080p files preserve pixels/session/menu through fullscreen; artwork geometry passes 4K/ultrawide/native 3440x1440. A VixSrc Spider-Man probe retained 1282x534 frames in fullscreen; this does not establish every source's 1080p availability. Local Windows package resources/security and all 28 tested assets match; version 2.0.0, logo/palette intact. Existing tooling warnings remain recorded in testing.md.
- Integrated search/library refinement: 531 deterministic tests and fourteen real Electron tests passed, both TypeScript targets, full lint with zero errors/warnings and build. Actual header/panel geometry passes at 1440/1024/960px, normal/reduced motion and delayed-response suppression are verified; original logo/palette and version 2.0.0 are preserved.
- Renderer runtime correction: 520 deterministic tests and thirteen real Electron tests passed, with both TypeScript targets, zero-error/zero-warning lint and build. The development browser and compiled no-preload Chromium guidance were verified.
- Final HBO-inspired UI block: 518 deterministic tests and twelve real Electron tests passed, alongside both TypeScript targets, zero-error/zero-warning lint, production build and licenses. Native checks cover 1440/1152/1024 episode geometry, EN/ES/FR, no-hero header space, same-route results, keyboard seasons and reduced motion.
- Inspected motion belongs to KokoMovie; exact HBO Max macOS timings remain unverified. The selected Behance concept is static and unofficial. Existing Vite/SQLite/build warnings remain documented separately from clean lint.
- UI block: 366 deterministic tests, renderer/main TypeScript, lint, production build, six real Electron tests, and the license gate passed on Windows (2026-10-07).
- Desktop layouts were inspected at 1440×900 and 1024×768 with synthetic catalog artwork; EN/ES/FR and local watchlist/resume persistence were exercised.
- Core block: 417 tests and six real Electron tests passed; final IPv4 contract refinement passed 25 targeted tests. Renderer/main checks, lint, build, license gate and a dry-run locked install passed. Fresh production audit reports zero findings at every severity.
- Storage/security/discovery block passed 471 deterministic tests. Final ownership correction passed 487 deterministic tests and eight real Electron tests; both TypeScript targets, zero-error/zero-warning lint and build passed again. License checks passed, and the production audit reports zero findings at all severities.
- The local Windows x64 unpacked package was regenerated with the final UI and publication disabled; version 2.0.0, resources, native modules, bundled FFmpeg, file CSP and executable fuses were inspected. It remains unsigned and was not installed. Signed release/installed upgrade and live peer/provider endurance remain unverified.
- Earlier country availability fixtures were removed with the feature; current tests verify absence, retired endpoint denial and persistence migration. Source HTTP and redirect tests retain their fixture boundaries; real FFmpeg/offline playback adds coverage beyond those mocks.
- A fully buffered player after HTTP EOF and the 60-second handoff reservation is eligible for idle eviction; a later media request can require fresh resolution. Persistent player-session ownership remains outside this block.

## [1.5.5] — 2026-08-24 — Reliability, Security & Offline Playback

### Added
- **Authenticated Local Media Access**: Added a random per-process capability to KokoMovie's localhost HLS, subtitle, torrent, and `offline://` services so unrelated local pages and processes cannot read active or saved media URLs.
- **Standards-Aware HLS Download Planning**: Added typed master/media playlist planning with fixture coverage for relative URLs, redirected manifests, MPEG-TS, fMP4 initialization maps, AES-128 keys and IVs, byte ranges, discontinuities, and alternate audio renditions.
- **Localized Offline Compatibility Errors**: Unsupported DRM and playlist formats are rejected before a queue row is created and shown through the existing interface in English, Spanish, or French.
- **Regional Certification Policy**: Added explicit US, Spanish, and French movie/TV certification ranks. Unrated or unknown content remains available at the unrestricted TV-MA setting and is hidden at lower maximums.
- **Bounded TMDB Request Scheduling**: Added identical-request coalescing, a six-request concurrency ceiling, and bounded retry delays that honor TMDB's `Retry-After` response.
- **Behavioral Electron Boundary Suite**: Added real-app coverage for Electron/window isolation, malformed and untrusted-renderer IPC rejection, temporary SQLite preference persistence, loopback capability enforcement, and self-signed TLS rejection.
- **Production Fuse Verification**: Added an after-pack hardening hook and executable-level verification for disabling `ELECTRON_RUN_AS_NODE`, `NODE_OPTIONS`, and command-line inspector switches in distributed builds.

### Changed
- **Verified Outbound Transport**: Provider and download requests now use shared authenticated keep-alive agents with TLS certificate verification, validated redirects, and complete DNS-answer checks on every outbound hop.
- **Exact-Origin Stream Headers**: Stream and download headers are registered against the full normalized origin; stored source headers are never reused after an origin change.
- **Central Privileged IPC Boundary**: Every main-process handler now verifies the exact primary renderer and main frame, parses bounded runtime schemas, and sanitizes unexpected synchronous or asynchronous errors before they cross the preload bridge.
- **Portable HLS Finalization**: Offline HLS downloads now let FFmpeg detect MPEG-TS or fragmented MP4 inputs and combine a selected alternate-audio track without re-encoding.
- **Preference-Controlled Next Episode**: The existing next-episode overlay counts down only when Autoplay Next Episode is enabled; when disabled, the same manual Play and dismiss actions remain available without an automatic transition.
- **Certification-Aware Catalog**: TMDB movie release certifications and TV content ratings are cached through the existing repository and applied to home, browse, search, trending, recommendations, watchlist/history enrichment, and detail access.
- **On-Demand TV Seasons**: Series details load season metadata plus the default season first, fetch a selected season only when needed, and prefetch at most its immediate neighbors. Playback loads only the requested and following season so next-episode behavior remains intact.
- **Consolidated TMDB Details**: Movie and TV detail requests use TMDB's appended videos, external IDs, and regional rating data, replacing three top-level detail calls with one before the default season is loaded.
- **Keyboard-Equivalent Catalog Actions**: Catalog cards, viewing-history entries, watchlist entries, episode rows, row navigation, and action menus now expose native keyboard controls, visible focus, accessible names, selected-tab state, and expanded-menu state without changing their visual design.
- **Supported Electron Patch Line**: Updated the application, native rebuild target, lockfile, and all platform packaging configurations from Electron 43.2.0 to 43.4.1 while keeping the existing major version.
- **Contained Provider Browser Traffic**: Hidden extraction windows now keep Chromium web security unconditionally enabled and route HTTP(S) through a filtering proxy that rejects loopback, private, link-local, metadata, multicast, documentation/reserved, or DNS-rebound destinations while connecting to a validated pinned address.
- **v1.5.5 Release Metadata**: Aligned root, client, lockfile, native rebuild, and packaging metadata on version 1.5.5 and Electron 43.4.1.

### Fixed
- **Linux Electron Boundary Runner**: The release security-boundary job now uses Ubuntu 22.04 so Chromium's real process sandbox remains available instead of being blocked by Ubuntu 24.04's AppArmor user-namespace policy. Linux release builds remain on Ubuntu 24.04, `--no-sandbox` remains forbidden, and Playwright browser-startup diagnostics are retained in failed workflow logs.
- **Durable FFmpeg Release Source**: The release workflow no longer pins an ordinary BtbN daily autobuild that expires after fourteen days. The same audited FFmpeg 8.1 revision is now sourced from BtbN's retained July monthly build, with all Linux x64, Linux ARM64, and Windows x64 archive digests repinned to their official SHA-256 values.
- **Secret-Scanner-Safe Test Fixtures**: Credential-boundary tests now construct synthetic userinfo URLs, authorization values, cookies, and API-key values at runtime instead of committing credential-shaped plaintext examples. A static regression test prevents these literal patterns from returning without weakening the underlying rejection and exact-origin coverage.
- **HLS Offline Format Coverage**: Downloads no longer treat every non-comment playlist line as a media segment, which previously omitted initialization sections, keys, byte ranges, and alternate audio from otherwise playable streams.
- **Redirect-Relative Playlist URLs**: Child playlists and media objects now resolve relative to the final validated manifest URL after redirects.
- **Source Listener Lifecycle**: Source-specific `loadedmetadata`, `canplay`, and error callbacks are registered by name and completely removed before a new media source attaches, preventing stale callbacks during rapid source changes.
- **Series Download Completeness**: Downloading a full series now resolves every unloaded season at the explicit download step instead of silently queuing only the initially populated season.
- **Complete Offline Assets**: Rolling live HLS windows without `EXT-X-ENDLIST` are rejected before queueing instead of being saved as incomplete programs; HTTP artwork and subtitle sidecars now share the guarded, size-bounded downloader transport.
- **Immediate Maturity Changes**: Lowering the saved maximum now clears every maturity-dependent catalog cache and removes restricted watchlist, history, and Continue Watching rows without hiding unknown offline entries.
- **Stable Autoplay Countdown**: Parent rerenders no longer reset the next-episode countdown, and icon-only dismiss controls now expose localized accessible names.

### Verification
- Added behavior-first transport, localhost capability, IPC boundary, HLS fixture, byte-range, encryption, redirect, alternate-audio, and localized-error regression tests.
- Added autoplay-on/off countdown, rapid-source-listener cleanup, regional certification ranking, unrated policy, TMDB certification endpoint, and catalog integration tests.
- Added request-coalescing, concurrency, retry-delay, season-demand/prefetch, native-card keyboard, separated-action, tab-state, and menu-state regression tests.
- Phase C, Phase D, and Phase E each pass the complete unit suite, zero-warning lint, renderer/main type checks, and the production renderer build. The Phase E gate covers 265 tests across 48 files.
- Phase F adds provider-egress, runtime-version, packaging-schema, fuse-configuration, origin-bound download, offline capability, live-playlist, retained-FFmpeg-pin, and secret-fixture-hygiene tests. The complete deterministic gate passes 309 tests across 54 files, and the real Electron 43.4.1 suite covers five boundary scenarios, including an untrusted preload window and a self-signed TLS endpoint; production dependencies have no high/critical advisories, 227 shipped packages pass the GPL-3.0-or-later licence gate, and all three retained monthly FFmpeg archives pass checksum and embedded LGPL-configuration verification.
- The v1.5.5 release repair re-passed zero-warning lint, renderer/main typechecks, all 309 deterministic tests, the production audit and licence gates, the production build, Electron fuse verification, and all five real-app boundary scenarios. A workflow regression guard keeps the boundary job on the sandbox-compatible runner, forbids `--no-sandbox`, and requires browser-startup diagnostics.

---
## [1.5.4] — 2026-08-12 — Source Discovery & Playback Transport

### Added
- **Live Source Discovery**: The player source menu now shows every enabled provider with live Searching, Available, Unavailable, or Timed out status instead of ambiguous A/S badges.
- **Detected Quality Labels**: Available sources show manifest resolution and release evidence. Sources without trustworthy release metadata remain explicitly Unverified rather than being presented as confirmed HD releases.
- **User-Selected Discovery Mode**: Added a saved Fast & Progressive mode (Recommended) that starts playback quickly and continues updating the source menu, plus Complete Scan, which waits for every provider or a firm 40-second deadline. The setting applies to the next search without restarting and is translated in English, Spanish, and French.
- **CAM/Telesync Safeguard**: Suspected CAM and telesync sources remain visible but rank last, are selected automatically only when no better source is found, and require confirmation before playback.

### Changed
- **Complete Provider Collection**: Progressive playback no longer stops provider collection after a six-second background window; bounded workers continue so slower sources such as MoviesAPI can appear after playback starts.
- **Quality-Aware Ranking**: Automatic selection ranks release type, validated media response, and resolution instead of choosing solely by the first reported pixel height.

### Fixed
- **HLS Response Lifecycle**: The loopback proxy no longer mistakes a normal incoming-request `close` event for player cancellation. Outgoing segment responses remain alive until completion, preserving existing incomplete-segment Range recovery and preventing false `ERR_CONTENT_LENGTH_MISMATCH` truncation.

### Verification
- Added deterministic tests for quality classification/ranking, CAM-last fallback ordering, explicit CAM/TS extraction, discovery-mode policy, provider status ordering, portable preference persistence and translations, source-menu labels, and proxy response lifecycle.
- Passed the complete automated test suite plus strict Electron main-process and production renderer builds.
- Live Electron playback checks reached `playing` for Spider-Man: Brand New Day (2026), Demon Slayer: Kimetsu no Yaiba Infinity Castle (2025), Lilo & Stitch (2002), Scary Movie (2026), and The Matrix (1999). Each completed all 17 provider states; the runs exposed one to three available sources. Demon Slayer selected MoviesAPI, and The Matrix verified the opt-in Complete Scan path.

---
## [1.5.3] — 2026-08-12 — Stream Reliability & Interface Languages

### Added
- **Immediate Interface Languages**: Added complete English, Spanish, and French interface resources through i18next/react-i18next. Changing the language in Settings updates the renderer, TMDB catalog requests, document locale, and native Electron menu immediately without restarting. The saved preference is hydrated before the application renders, and a failed save rolls the UI back safely.
- **Dark Language Selector**: Replaced the native white language dropdown with an accessible dark listbox supporting pointer use, Arrow keys, Enter, Escape, checkmarks, and outside-click dismissal. Only the supported English, Spanish, and French choices are shown; Portuguese remains deferred.
- **Developer Tools Menu**: Restored View → Toggle Developer Tools in every build so advanced users can inspect console errors in packaged installations. Native File, Edit, View, Window, and Help labels follow the active interface language.

### Changed
- **Localized Catalog Data**: Every TMDB request now includes the active locale and locale-aware request cache keys prevent English, Spanish, and French catalog responses from overwriting one another.
- **Whole-App Translation Coverage**: Navigation, catalog states, title details, stream search/recovery, player controls, next-episode UI, downloads, history, providers, Settings, Help, and update notifications now use the shared translation layer.

### Fixed
- **Fair Provider Coverage**: Replaced reject-at-cap extraction with a FIFO queue that keeps the existing eight-window resource ceiling while giving every enabled provider a bounded opportunity. Queued attempts are removed when their search is cancelled or expires.
- **Recovered Playback Stays Recovered**: A real `playing` event now synchronously cancels the pending fallback deadline and clears stale loading, fallback, and terminal-error state, preventing Stream Error from covering a movie that is already playing.
- **Bounded Direct Source Switching**: Direct provider requests now have a main-process deadline that covers both queue waiting and active extraction. A newer request supersedes the previous request from the same renderer, and destroying the renderer aborts its active request.
- **Extraction Teardown Integrity**: Hidden-window destruction, active-window accounting, ephemeral storage cleanup, and limiter release remain coupled even when Electron setup or cleanup raises an unexpected error.
- **Vite 8 Source Compatibility**: Re-encoded two legacy Windows-1252 middle-dot bytes in Settings as UTF-8 so the production renderer build works with the dependency versions selected by the security audit fix.

### Verification
- Added dictionary-parity, locale normalization, plural/interpolation, persistence rollback, language-selector keyboard/accessibility, native-menu, TMDB locale, cache-separation, and interface-coverage tests.
- Added deterministic coverage for seventeen-provider queue fairness, the eight-window maximum, FIFO ordering, queued cancellation, idempotent release, direct-request supersession/deadlines, cleanup failures, and playback recovery at the fallback deadline boundary.
- Live Electron smoke tests returned validated manifests and reached `playing` for Demon Slayer: Kimetsu no Yaiba Infinity Castle (2025), Lilo & Stitch (2002), Scary Movie (2026), The Matrix (1999), Monsters, Inc. (2001), Game of Thrones S1E1, and Breaking Bad S1E1. Demon Slayer succeeded through MoviesAPI, a provider that the old reject-at-cap behavior never allowed to run.

---
## [1.5.2] — 2026-08-08 — Performance Optimization

### Changed
- **Smoother Catalog Rendering**: Added Chromium-native off-screen rendering containment to catalog rows so rows outside the viewport defer layout and paint work while preserving the existing cards, navigation, animations, and content.
- **Efficient Download Updates**: Kept event-driven progress updates in real time while reducing the fallback SQLite/IPC refresh from every second to every five seconds, pausing it while the app is hidden, and refreshing immediately when the app becomes visible.
- **Reliable WebTorrent Playback**: Fixed the universal zero-byte/truncated-stream failure caused by cleaning up file and FFmpeg streams on the incoming request's `close` event. Node 16+ emits that event when the request is complete; cleanup now follows the outgoing response, so media remains alive until playback actually disconnects.
- **Correct Media Probes**: Added explicit bodyless `HEAD` handling and rejected unsupported HTTP methods, preventing Chromium's metadata probe from launching a competing FFmpeg process before the real `GET`.
- **Native Playable-Container Streaming**: MP4, M4V, and WebM torrents now remain on WebTorrent's native Range-capable path even when selected through a language entry. This avoids blocking FFmpeg on non-seekable MP4 metadata while MKV, AVI, and MOV retain on-the-fly remuxing.
- **Clean Language Sources**: Each discovered release is expanded into one language-specific source with stable language-aware IDs and concise labels such as `Torrent - Spanish-1080P` and `Torrent - French-1080P`; seed-count and combined-code noise were removed.
- **Correct Torrent Audio Labels**: A progressive torrent remux carries the single audio stream FFmpeg selected and no HLS rendition metadata, so nothing ever republished its language and the Audio setting kept showing the previous source's track — "English" while Spanish audio played. The player now publishes the resolved dub as the stream's sole audio entry (Spanish, French, Portuguese, German, and the rest of the recognized set) without advertising renditions the MP4 does not contain, and a release that declares exactly one language now outranks a remembered cross-source language, so selecting `Torrent - Spanish-1080P` can no longer remux English. Normal HLS sources still rebuild their real rendition list from `AUDIO_TRACKS_UPDATED`.
- **Stable Playback After Seeking**: Seeking forward reloads the remux at `?start=…&dur=…`, and FFmpeg then reads the on-disk torrent file while WebTorrent is still filling it. Reading at 1.5× real time behind a ~26-second cushion drained that cushion and reached sparse data, which surfaced as a delayed Stream Error minutes after an apparently successful seek. The forward priming window is now ~66 seconds at the release's real bitrate (clamped to 24–256 MiB) and FFmpeg is paced at real time after a short initial burst, so the download only has to sustain playback bitrate to stay ahead. The seek driver also re-arms itself if its read stream fails, instead of silently ending and stalling the piece prioritization it provides.
- **Verified Dubs Instead Of Advertised Ones**: Torrentio's language flags describe the *release*, and for scene BluRay rips they routinely come from the subtitle tracks — `Zootopia.2.2025.REPACK.1080p.BluRay.x264-KNiVES 🇬🇧 / 🇪🇸 / 🇫🇷` ships one English audio stream with Spanish and French subtitles. Selecting its Spanish entry matched no audio stream, fell through to the guaranteed-audio fallback, and played English while the Audio menu confidently said Spanish. The resolver now asks the bundled FFmpeg what audio streams the file actually contains — reading only the container header, from the bytes torrent startup already fetched — and reports the language that will genuinely be audible. The player labels the Audio menu with that, and a language selection moves on to the next release that claims the dub rather than playing the wrong one under a correct-looking label. Picking such a source by name still plays it, with a notice naming the audio it really carries. A probe that cannot read the file returns nothing and the previous behaviour is kept, so this can never turn a working stream into a failure.
- **Torrent Seeks Are No Longer Judged As Dead Sources**: The stream server may legitimately hold a seek request while it downloads the forward window, but the renderer's generic watchdogs declare a source failed after 20–25 seconds of elapsed time or flat buffer progress, so an in-flight torrent seek was routed into fallback and error handling. Torrent seeking is now explicit state: the watchdogs stand down while it is set, and it clears on `canplay`, `playing`, or a media error so the grace window can never persist. Generic embed fallback also refuses outright to act on an explicitly chosen torrent, instead of relying on the manual source pin, which is cleared on every new title and is absent when a torrent is restored as a session's initial source.
- **Immediate Handoff On Source Switches**: Both switch paths now pause the outgoing `<video>` before resolving a replacement. Resolving can take tens of seconds while a torrent waits on peers, and the previous stream kept playing audio underneath the switching overlay while competing for the same bandwidth.
- **Settings Panel Stays Where It Was Put**: The panel closed itself whenever playback transitioned from paused to playing. A torrent seek reload or an ordinary buffering recovery produces exactly that transition, so the menu slammed shut moments after the gear was clicked, seemingly at random. Dismissal is now explicit only — the click-away backdrop, an option that commits, or the gear again — and the gear stops its own click from reaching any ancestor handler.
- **HTTP Agent Typing Cleanup**: The outbound provider fetch, segment proxy, and direct-video probe built one shared `RequestOptions` holding a `isHttps ? httpsAgent : httpAgent` ternary. `http.Agent` and `https.Agent` are distinct declarations, so that widened to an `Agent | Agent` union which editors reported as unassignable whenever duplicate `@types/node` graphs were present. Each protocol branch now attaches its own keep-alive agent; the resilient DNS lookup, headers, redirects, timeouts, and SSRF boundaries are unchanged.
- **Broader Dub Discovery**: Extended the prioritized display set beyond English, Spanish, French, and Russian to recognized Italian, German, Portuguese, Japanese, Korean, Hindi, Chinese, Arabic, Turkish, Polish, and Dutch releases while retaining two candidates per language for dead-swarm fallback.
- **Stable Derived Collections**: Memoized download grouping and viewing-history sorting so unrelated component renders no longer repeat array filtering, date parsing, and sorting.
- **Production Build Hygiene**: Removed a manual NODE_ENV substitution from the Vite configuration and now rely on Vite fixed production/development mode handling and production tree-shaking.
- **Stricter Dependency Gate**: Removed the expired React Router advisory exception after the dependency audit confirmed it is no longer present. Every high or critical production advisory now fails the release gate without exceptions.
- **Release Metadata**: Advanced the root project, Electron client, and workspace lockfile metadata to 1.5.2.

### Verification
- Preserved the fully local architecture, user interface, playback, providers, downloads, watchlist, history, settings, diagnostics, and updater behavior.
- Passed two independent release audits covering lint (zero warnings), strict renderer and main-process typechecking, 113 automated tests across 18 files, production dependency security (no high or critical findings), distribution licensing (222 production packages plus 2 vendored FFmpeg targets), clean production builds, and `git diff --check`.
- Verified the seek remux against the bundled LGPL FFmpeg 8 binary on a synthetic two-track MKV whose English stream was flagged default: the requested Spanish stream is emitted as `a:0` with the `default` disposition, a requested language that the release does not carry still falls back to a real audio stream, the optional `0:a:m:language:<tag>:?` mapping produces no diagnostics, and a seek to 60 seconds emitted 20.0 seconds of media in 14.0 seconds of wall time — the intended 8-second burst followed by real-time pacing, where the previous configuration would have raced ~29 seconds ahead.
- Launched the Electron client against the built main process and confirmed a clean startup with no renderer crash.

### Known limitations
- Seeking inside a torrent remux still depends on the swarm: the player can only jump to a point the release can actually deliver, and the priming window has to download before FFmpeg starts. A dead or very slow swarm returns a controlled `503` for the seek rather than a stream that fails later, and arbitrary seeking is not guaranteed.
- End-to-end seeking against a live torrent swarm is a manual check (see `docs/testing.md`); it is not automated, because it requires real peers and several minutes of continuous playback.

---

## [1.5.1] — 2026-08-03 — Local-First Roadmap

### Changed
- **Phased Product Roadmap**: Reconciled the implementation plan with the shipped fully local v1.4.1 application and established regression-gated work for repository cleanup, testing, security, offline resilience, provider evolution, downloads, library portability, accessibility, diagnostics, and release engineering.
- **Client-Only Repository**: Archived and removed the unused microservices, Terraform, Docker, load tests, backend deployment workflow, seed data, and stale shared workspace; the root development and build commands now target only the Electron client.
- **Runtime Configuration**: Reduced the environment template to optional Electron diagnostics and Discord overrides; TMDB credentials remain user-entered and keychain-backed.
- **Executable Quality Gates**: Added ESLint 9 flat configuration, React Hooks analysis, strict renderer and main-process typecheck commands, and a non-empty Vitest suite covering deterministic TMDB identifiers, metadata helpers, local identity, and representative provider URL contracts.
- **Security and Privacy Baseline**: Restricted the main-process API proxy to approved HTTPS TMDB and GitHub destinations, GET-only requests, approved headers, bounded responses, and trusted renderer senders; hardened primary and extraction windows, moved TMDB credential handling to validated keychain-only IPC with safe legacy migration, and added automated boundary checks.
- **Attribution and Compliance Documentation**: Added the required TMDB logo and notice beside API Configuration plus security, privacy, legal, and third-party notice documents. Distribution licensing remains a release gate because the bundled static FFmpeg binary declares GPL-3.0-or-later.
- **Extraction Isolation**: Denied provider permissions, popups, downloads, and unsafe navigation protocols; capped concurrent hidden extraction windows and clear ephemeral session storage after each bounded attempt.
- **Durable Offline Catalog**: Moved credential-bearing TMDB access into a structured main-process repository, added a schema-versioned 90-day SQLite response cache with cache-first background refresh and stale fallback, merged local cached/downloaded search results, and hydrate library details from cached or self-contained download metadata.
- **Offline Artwork and Cache Controls**: Added a constrained `catalog-cache:` protocol backed by versioned userData artwork, visible saved-data states, and Settings usage/clear controls that never remove watchlist, history, positions, or downloads.
- **Self-Describing Downloads**: Portable MP4 downloads now retain JSON metadata, local artwork, and available normalized WebVTT subtitle sidecars; offline playback serves bounded byte ranges and local subtitle tracks, and deletion removes every sidecar.
- **Provider Runtime Contracts**: Preserved the verified bundled provider order while adding runtime request schemas, declared HTTPS embed origins, bounded attempts, cancellation, health/circuit state, redacted diagnostics, complete movie/TV URL fixtures, and a visible temporary-unavailable state.
- **Provider Network Isolation**: Restricted the loopback stream proxy to public HTTP(S) targets, rejected localhost/LAN/link-local/multicast destinations and unsafe redirects, and reused the same boundary for downloads while permitting only KokoMovie's active proxy port.
- **Recoverable Download Lifecycle**: Formalized queued, active, paused, completed, cancelled, and failed states; interrupted HLS downloads resume from the validated contiguous encrypted segment prefix, while direct sources never advertise unsafe pause support.
- **Backup-First Download Recovery**: Creates a daily SQLite safety backup before restart reconciliation or v1.4.1 migration, preserves missing-media records as actionable errors, reports app-owned orphan work directories without deleting/importing them, and validates finalized MP4 containers before removing partial data.
- **Bounded Download IPC**: Added runtime schemas for IDs, metadata, headers, subtitles, artwork, source URLs, and absolute destination folders; Cancel remains visible until explicit deletion and Downloads exposes safe Pause/Resume controls.
- **Manual Library Portability**: Added a strict schema-v1 `kokomovie-library` export/import format for watchlist, playback history, preferences, and optional bounded catalog artwork. Settings previews counts and conflicts before explicit Merge or Replace; timestamp-based conflicts are deterministic and every apply creates an integrity-checked SQLite safety backup.
- **Private-by-Construction Transfers**: Library files never contain TMDB credentials or downloaded media paths, imports remain local and manual, artwork is filename/size/signature validated, pending previews expire, and no cloud account, registry, watched-folder sync, or KokoMovie backend is introduced.
- **Accessibility and Interaction Polish**: Removed the final account/profile/avatar UI from the live local-only experience, resolved every React Hooks and lint warning, added semantic provider switches and loading announcements, strengthened visible keyboard focus, and honors reduced-motion preferences globally.
- **User-Reviewed Diagnostics**: Replaced the unbounded extraction log with rotating, size-limited local diagnostics; reports use an allowlisted aggregate schema, redact secrets, URLs, content identifiers, and filesystem paths, and are displayed in full before an explicit local save. Nothing is sent automatically.
- **Measured Performance Baseline**: Recorded production bundle output before considering virtualization; current browsing lists remain paged/bounded and no speculative virtualization was introduced.
- **Release Quality Gates**: Release packaging now waits for locked installation, zero-warning lint, strict typecheck, all deterministic tests, the production dependency audit policy, and a production build. Publication verifies the tag/package version and required cross-platform artifacts, then publishes SHA-256 checksums with updater metadata and blockmaps, including architecture-specific Linux x64 and ARM64 channels.
- **Packaged Runtime Integrity**: Moved Zod into the Electron client runtime dependency set after a real installer smoke test exposed its omission from ASAR packaging; fresh Linux x64 AppImage/deb output now launches successfully and reports the expected 1.5.1 updater state.
- **Dependency Hygiene**: Removed unused Sentry telemetry and the bundled npm CLI, pinned React Router 7.18.2, and documented one fail-closed audit exception for an RSC/server-action advisory that is unreachable in the KokoMovie Vite SPA. Any other high or critical production advisory fails CI.
- **Modern Runtime**: Upgraded Electron 31 → 43 (Chromium 126 → 150, Node.js 24) and electron-builder 25 → 26, advancing better-sqlite3 to v13 and removing the manually pinned `app-builder-bin` prerelease that Linux ARM64 packaging previously needed. This carries roughly two years of accumulated Chromium and V8 security fixes into the runtime that renders untrusted provider pages.
- **LGPL FFmpeg and Project License**: Replaced the GPL-configured `ffmpeg-static` binary with a checksum-pinned LGPL-3.0 FFmpeg 8.1 build, shipped outside the asar archive with its license text and recorded provenance so it stays inspectable and replaceable. KokoMovie is now licensed GPL-3.0-or-later with a `LICENSE` file, declared in both manifests. Torrent dub selection, remuxing, and portable MP4 finalization are unchanged and verified against the new build.
- **Distribution License Gate**: Added `npm run check:licenses`, which fails on any production dependency that is undeclared, unrecognised, or incompatible with GPL-3.0-or-later distribution, and re-verifies the bundled FFmpeg's recorded license, digest, and configure line. It runs in CI before packaging, and the release now publishes `LICENSE` and `THIRD-PARTY-NOTICES.md` alongside the installers.
- **Bounded Extraction Log**: The provider extraction log was still being appended to without any size limit and had reached 57 MB on a real installation. It now shares the diagnostics rotation helper, is capped at 2 MB across four generations, and discards oversized logs inherited from earlier builds. Full provider URLs are deliberately retained in this local-only file; the Settings diagnostic report is still built from the separate redacted log.
- **Legacy Credential Cleanup**: `auth-tokens.json` — a plaintext TMDB key plus dead account-era JWTs — survived indefinitely on any installation whose keychain entry already existed, because migration only ran on a keychain miss. It is now purged at every startup after any credential it holds is confirmed in the keychain, and the obsolete `access-token` / `refresh-token` keychain entries from the removed account system are deleted too. TMDB credentials are never touched.
- **Verified Release Gates**: Rewrote the CI native-binary verification to name every shipped binary explicitly — Electron, FFmpeg, keytar, and better-sqlite3's N-API prebuild — after better-sqlite3 v13 moved out of `build/Release/` and FFmpeg left `node_modules` entirely, which had left both silently unverified by the previous glob.
- **Cross-Platform Install Integrity**: The first v1.5.1 tag build failed on Linux ARM64 and Windows because the lockfile recorded only the x64 Rollup binaries; npm had pruned the other platforms' optional dependencies, and `npm ci` installs strictly from the lockfile. Rollup's per-platform packages are now declared explicitly so every shipped runner resolves its own native binary. Linux x64 was unaffected, which is why the quality and x64 jobs passed while both cross-platform jobs failed at the renderer build.
- **Windows Packaging Configuration**: `win.sign` is the electron-builder 27 spelling and does not exist in 26, whose `win` block is declared with `additionalProperties: false`, so the single unknown key invalidated the entire block and Windows packaging aborted before it started. Unsigned Windows builds now use `signExecutable: false`, which skips code signing while `resedit` still applies the icon and version metadata. The macOS configuration carried the same class of defect — `notarize` became a boolean whose credentials come from the environment — and is corrected even though macOS remains build-only.
- **Packaging Configuration Tests**: The Linux, Windows, and macOS electron-builder configurations are now validated against the schema electron-builder itself ships, as part of the unit suite. An invalid key fails in the quality gate in milliseconds rather than after three separate packaging jobs have installed, built, and vendored FFmpeg. The suite also asserts that the exact key which broke this release is still rejected, so the guard cannot quietly stop working.
- **Cross-Device FFmpeg Vendoring**: The vendoring script moved the extracted binary and licence out of the system temporary directory with `rename`, which fails with `EXDEV` when the two paths are on different volumes. The GitHub Windows runner places `TEMP` on `C:` and the workspace on `D:`, so Windows packaging could never vendor FFmpeg. The move now falls back to copy-and-remove, keeping the fast rename path where both paths share a device.
- **Secret-Scanner Exclusions**: Added `.gitguardian.yaml` recording the vendored FFmpeg archive SHA-256 digests and a UUID test fixture as known false positives. These are public integrity pins that the licence gate and FFmpeg tests depend on; they are deliberately committed and are not credentials.
- **Repository Scope**: Removed the internal phased implementation plan from version control. It remains a local working document and is now ignored.

---

## [1.4.1] — 2026-08-01 — Release Distribution Reliability

### Changed
- **Updater-Visible Patch Release**: Advanced the desktop application from v1.4.0 to v1.4.1 so existing v1.4.0 installations can detect and install the corrected release through the built-in updater.
- **Consistent Version Metadata**: Aligned the root project, Electron client, shared package, legacy service workspaces, lockfile records, README badge, and architecture documentation on v1.4.1.
- **Focused Help Center Terminology**: Renamed the in-app “Documentation & Changelog” heading to “Changelog” so the title accurately reflects the content shown.

### Fixed
- **Reliable Linux ARM64 Packaging**: The native ARM64 runner now stages and verifies the complete Electron application—including the ARM executable, ASAR, native modules, FFmpeg, and resources—before the stable packaging host wraps it into AppImage and Debian artifacts. This prevents host-architecture binaries from leaking into ARM64 releases and avoids architecture-limited packaging failures.
- **Release Workflow Handoff**: Linux ARM64 artifacts now move between build and packaging jobs as one verified application bundle, and release publication waits for both Linux architectures and Windows to finish successfully.

---

## [1.4.0] — 2026-08-01 — Linux ARM64 / aarch64

### Added
- **Native Help Center and Feedback Lifecycle**: The Help menu now includes an offline Documentation view backed by the project changelog and a secure GitHub Issues feedback composer. Each submitted request carries a private-to-device tracking identifier; when its issue is closed with a `[DONE]` maintainer explanation and changelog version, the originating installation displays an in-app completion notification.
- **Native Linux ARM64 Releases**: AppImage and Debian packages are now defined for ARM64/aarch64 alongside the existing x64 builds.
- **Architecture-Isolated Release Automation**: GitHub Actions builds Linux x64 and ARM64 in parallel on matching native runners, verifies the runner and native dependency architectures, and merges both artifact sets into one release. Manual workflow runs can validate both packages without publishing; only `v*` tags create a GitHub Release.
- **Windows Native Binary Release Gate**: Windows automation now validates the PE architecture of SQLite, keychain, and FFmpeg binaries before producing the NSIS installer.
- **Explicit Linux Build Commands**: Added host-architecture, x64, and ARM64 packaging scripts for reproducible local and CI builds.

### Changed
- **Architecture-Safe Native Toolchain**: `better-sqlite3` and `keytar` are rebuilt for the selected Electron architecture, while the architecture-matched `ffmpeg-static` binary is validated before packaging.
- **Unambiguous Linux Artifacts**: Linux filenames include the CPU architecture, preventing x64 and ARM64 AppImages or Debian packages from overwriting or being mistaken for one another.
- **Version Definitions**: Application and package metadata now track the active v1.4.0 development line.

### Fixed
- **Expired Direct Streams Winning Provider Races**: Direct MP4/WebM/MKV candidates now receive a bounded 1 KiB ranged-GET probe using playback-equivalent sanitized headers. Non-2xx responses, HTML/forbidden payloads, empty bodies, and undersized placeholders are rejected before selection and excluded from automatic fallback, preventing stale VidLink signed URLs from surfacing as localhost proxy 428 errors.
- **Generated Release TypeScript Diagnostics**: VS Code now excludes nested `node_modules` inside Electron release staging trees, preventing dependency `tsconfig.json` files with stripped source inputs from appearing as KokoMovie project errors.
- **Playback Settings Scroll Continuity**: The settings panel now contains wheel and touch scrolling within its own stable scroll area, preventing subtitle lists from intermittently handing scrolling back to the player.
- **Grouped Subtitle Language Ordering**: Subtitle tracks are now sorted deterministically by normalized language, source type, and name, keeping tracks for the same language together while preserving the preferred language at the top.
- **Interaction-Aware Player Chrome**: Playback controls remain visible while the pointer is hovering or scrolling within the control and settings region, then resume their normal inactivity fade after the pointer returns to the main video area.
- **Torrent Resolver Result Typing**: The torrent readiness timeout now shares the resolver's declared result shape, fixing TypeScript access errors for `url` and `transcoded` in `VideoPlayer`.

---

## [1.2.0] — 2026-07-18 — Stable Fully Local Release

### Added
- **Discord Rich Presence**: The Electron main process now connects to Discord desktop through RPC and publishes the active movie or TV episode, using KokoMovie's registered Discord application ID. Presence clears when playback stops and degrades silently when Discord is unavailable.
- **Default Subtitle Language**: The saved Preferences language code (`en`, `es`, `fr`, ISO 639-2, or BCP-47 variants) now prioritizes the matching internal HLS or external subtitle track when playback begins.
- **Cancellable Automatic Source Recovery**: When an initial stream fails while background providers are still finishing, the player shows “Finding another working source…” instead of a terminal Stream Error. The user can cancel at any time and choose a provider manually.
- **Download Provider Selection**: Movie, full-series, and individual-episode downloads now open a source chooser with **Best Stream · 1080p Auto** plus every enabled provider for explicit manual selection. Best Stream reuses the validated quality-aware provider race and the downloader selects the highest 1080p HLS variant available.
- **Language-Specific Torrent Downloads**: Movie and individual-episode download choosers discover qualified 1080p torrent releases and expose a separate English, Spanish, French, or Russian action for every declared dub. The selected audio language is remuxed as the portable MP4’s primary/default track and appended to its filename (for example, `[ES]`).

### Changed
- **Stable Release**: KokoMovie leaves beta at version **1.2.0**.
- **More Reliable Best-Stream Selection**: Every acceptable candidate now receives a short comparison window; the first nominal 1080p response no longer wins immediately. HLS media variants are probed and short restriction/placeholder playlists are rejected before playback.
- **Private Legacy ALB**: The unused Terraform ALB is internal, placed in private subnets, and permits inbound HTTP/HTTPS only from the VPC CIDR.

### Fixed
- **Reliable Priority-Language 1080p Torrents**: Torrent discovery exposes compatible 1080p releases with priority tracks ordered English → Spanish → French → Russian and at least five reported seeders. Release-specific trackers are preserved, discovery is cached to prevent 429 bursts, and redundant tracker announcements are capped. Before switching, WebTorrent downloads a contiguous 12 MiB startup buffer with sequential piece priority; swarms that cannot sustain it within 35 seconds are rejected instead of entering one-second rebuffer loops. Metadata, peer, and renderer deadlines remain bounded.
- **Portable 1080p Offline MP4 Downloads**: Successful downloads finalize into one standard, seekable MP4; temporary caches are deleted only after validation and offline playback uses local byte ranges.
- **Rate-Limited and Transient Downloads**: HLS and direct downloads pace requests per CDN, honor Retry-After, and recover from transient HTTP failures with bounded backoff.
- **Best Stream Download HTTP 400**: Downloads retain the validated local-proxy transport and its provider headers, session context, signed parameters, and relative URI resolution.
- **Stalled 0% Placeholder Downloads**: Best Stream rejects undersized direct-video responses and download progress reconciles from local state.
- **Cloudflare Restriction Placeholder Playback**: Short Cloudflare restriction videos are rejected during provider probing or detected by runtime duration checks, then replaced automatically with another collected source.
- **Transient Stream Error During Automatic Recovery**: The terminal error no longer flashes while KokoMovie is already waiting for or switching to a viable source.
- **Preset Avatar Consistency**: Preset avatars persist locally and render in both Preferences and the sidebar profile badge instead of reverting to the initials gradient.
- **Interrupted Direct Downloads**: Aborted HTTP responses now fail cleanly instead of leaving direct downloads hanging indefinitely.
- **Visible Download Progress and Folder Access**: Download rows now persist and emit transferred and total byte counts, the Downloads page displays MB/GB progress immediately after queueing, and global/per-item Folder actions open the default KokoMovie downloads directory or the user-selected custom directory.
- **Back Navigation Restarted Closed Playback**: Closing fullscreen playback now returns through the existing navigation history entry instead of pushing another detail route, so pressing Back returns to Home, Movies, Series, or Downloads rather than revisiting the stale player route and restarting the movie.

---

## [1.1.6-beta] — 2026-06-08 — Functional Audio Dub Switching, Faster Stream Finding & Multi-Audio Providers

### Added
- **Faster Stream Finding — Playback Starts As Soon As A Stream Is Found (No More 8s "Collecting" Wait)**: The provider race (`providers:getFirstStream`) used to keep the "Finding Best Stream" overlay up for an extra **8s collection window** (plus up to a **5s quality-wait**) *after* a playable stream was already in hand — it was gathering alternative mirrors before returning. That dead time is the main reason fetching a stream felt like it took 30s+. The handler now **resolves the caller the instant an acceptable stream is chosen** (immediately for ≥1080p; after a brief 3.5s wait once a ≥720p is in hand so a 1080p can still win), and keeps the remaining providers running in the **background** to collect alternative sources, pushing the full list to the renderer a few seconds later via a new `providers:streamsCollected` event (correlated per playback by a `searchId`). The source-switcher and auto-fallback still get every working mirror — they just fill in shortly after playback has already begun. Updating the collected list does **not** remount the `<video>` (it isn't a session/HLS-init dependency — see DN-039/DN-043). Touches `client/src/main/ipc/providers.ts`, `preload.ts`, `vite-env.d.ts`, `api/providers.ts`, `store/player.ts`, `PlayerHost.tsx`, `ContentDetail.tsx`, `Player.tsx`.
- **VixSrc Provider (Real Dub Tracks Where Available)**: Added **VixSrc** (`vixsrc.to`, TMDB-only), which commonly serves HLS **master manifests that carry alternate audio renditions** (`#EXT-X-MEDIA:TYPE=AUDIO`). Because the dubs live inside the manifest, the player's Audio menu surfaces them automatically when a title has them — no per-language URL needed (the only honest way to get dubs; see DN-041). The proxy already preserves and proxies the audio-rendition URIs (DN-037), and the sub-720p variant filter only removes video `#EXT-X-STREAM-INF` entries, so audio groups pass through intact. Placed mid-pack in the registry per DN-005.
- **Indra Multi-Audio Provider (Experimental, Off By Default)**: Added **Indra Embed** (`indraembed.netlify.app`, TMDB-only) as a second multi-audio source. Shipped `defaultEnabled: false` (a community Netlify deploy of unproven uptime — DN-017); users can enable it in Settings → Providers.
- **`audioLang` Request Dimension (Groundwork)**: `StreamRequest` gained an optional `audioLang` (ISO 639-1) field, threaded through `getEmbedUrl` and the IPC bridge. Providers that can pick a dub via their URL read it (VixSrc passes it as `?lang=`); manifest-only providers ignore it. This is the foundation for the planned anime sub/dub pipeline.
- **Audio Language / Dub Switching (Now Functional)**: The "Audio" section of the player's unified settings gear — shipped as a UI-only scaffold in 1.1.5-beta — is now wired end-to-end to the actual playback engine, so selecting a language genuinely switches the audio track mid-playback. The player listens for hls.js's `AUDIO_TRACKS_UPDATED` and populates the menu from the source manifest's real alternate audio renditions (the dub tracks, where the provider's stream carries them), mapping each through a new `getCleanAudioName` helper (reuses `LANGUAGE_MAP` to turn a `lang` code like `spa`/`es` — or the raw track name — into a clean language label, preserving descriptive names like "English (Commentary)"). Choosing an entry sets `hls.audioTrack` (the hls.js mechanism for swapping renditions) and instantly reflects the change in the UI. New `audioTracks` / `currentAudioTrack` state plus a `handleAudioTrackChange` handler in `VideoPlayer.tsx`, passed through the existing `PlayerControls` props. **Note:** audio tracks come entirely from the source stream — most aggregated provider streams ship a single original-language track, so titles without alternate dubs correctly keep showing "No additional audio tracks for this title". The feature activates whenever a source genuinely provides multiple audio tracks.
- **Preferred-Language Auto-Select & Ordering**: When a stream carries multiple dubs, the player now auto-selects the most-preferred *available* language instead of the manifest's arbitrary default, and orders the Audio menu the same way. The preference order leads with the five priority dubs — **English → Spanish → French → Italian → Russian** — then common extras (Portuguese, German, Japanese, Korean, Hindi, Chinese, Arabic); unknown languages still appear, just below the known ones. New `PREFERRED_AUDIO_LANGS` list with `audioLangRank` / `preferredAudioIndex` helpers.
- **Source Switcher Shows Each Source's Dub Languages**: Because dubs come from whichever provider's manifest carries them (one playback can only use a single source's audio — DN-041), the player's **Source** menu now tags each available source with the **audio dub languages it actually ships** (small code badges, e.g. `EN` `IT`), so you can pick the provider that has the language you want. The languages are parsed from the HLS master's `#EXT-X-MEDIA:TYPE=AUDIO` declarations during the resolution probe the race already performs (`getMaxResolution` now returns `{ resolution, audioLangs }`) — **zero extra network requests** — and threaded through `StreamSource.audioLangs` → `allStreams` → the source menu. Badges only appear for genuinely multi-dub sources (≥2 languages); single/muxed-audio sources show none. Touches `client/src/main/ipc/providers.ts`, `providers/interface.ts`, `vite-env.d.ts`, `store/player.ts`, `VideoPlayer.tsx`, `PlayerControls.tsx`.
- **Graceful Fallback for Unavailable Tracks**: If a requested audio track is missing (e.g. the index no longer exists on a newly-extracted manifest), selection falls back deterministically — **same language → most-preferred available language → the stream's first/default track** — so the user is never left with silent or broken audio. The same fallback runs automatically when tracks reload.
- **Audio Selection Survives Source Switches (By Language)**: A new `currentAudioLangRef` records the *language code* of the active choice (not a track index, which differs per manifest), so when the user switches servers the player re-selects the **same language** on the new source if it's available — mirroring how subtitle selection already persists, but matching by language rather than position.
- **Free Built-in P2P Dub Pipeline (Spanish/Latino, French, … — How Stremio's Server Does It)**: Added a free, no-subscription way to get the dubbed audio embed providers don't carry. Embed sites are overwhelmingly English (VixSrc=Italian is the rare exception), so languages like **Spanish/Latino** aren't available from them — which is exactly why Stremio sources dubs from **torrents**. KokoMovie now streams them itself with an **in-process BitTorrent client (WebTorrent)**: the main process queries **Torrentio** (by IMDB id) to discover dubbed torrent *releases* (Latino, Castellano, TrueFrench, etc.), surfaces them as selectable entries in the player's **Source** switcher and **Audio → More languages** menu (each tagged with its language), and when the user **picks one** it downloads that release **sequentially** and serves the video file to the player over localhost (a small Range-capable HTTP server). Discovery downloads nothing — only an explicit pick starts a torrent. New `client/src/main/ipc/torrent.ts` (Torrentio discovery + WebTorrent engine + range server), wired through `preload.ts`, `vite-env.d.ts`, `api/providers.ts` (`torrentApi`), merged in `PlayerHost.tsx`, surfaced via `mergedSources` in `VideoPlayer.tsx`, and resolved on-demand in `VideoPlayer`'s source switch. **No key, fully local — no debrid/subscription and no KokoMovie server.** **Privacy:** P2P joins the swarm with your IP; a VPN is recommended. **Playback:** KokoMovie's player is Chromium/HTML5 `<video>`, which can't demux MKV/AVI or decode AC3/DTS, so non-MP4 releases (most dubbed torrents are **MKV**) are now **remuxed on the fly with a bundled `ffmpeg`** — the H.264 video is copied untouched and the audio is transcoded to AAC into a streamable MP4, so MKV releases play without a separate download/convert step (HEVC/x265 is still skipped — it can't be cheaply copied; transcoded sources are progressive, so seeking is limited to the buffered region). See DN-048.
- **Pick A Dub From *Any* Provider (Cross-Source Language Selection)**: The Audio menu now lets you choose a dub that the *current* source doesn't carry but a *different* collected source does. Below the current source's real tracks, a **"More languages · other sources"** section lists every dub language available on the other working mirrors (each tagged with the provider that ships it). Selecting one **switches to that source and auto-selects the language in one tap** — it sets `currentAudioLangRef` and reuses the existing source-switch + `AUDIO_TRACKS_UPDATED` re-selection, so no new playback path is introduced. This is the honest realisation of "select your preferred dub on any provider" within DN-041: we **route to the provider that genuinely has the dub**, never fabricate one or merge audio across providers. Languages are deduped against the current source and ordered by the same preference list (English → Spanish → French → Italian → Russian → extras). New `crossSourceAudio` derivation + `handleCrossSourceAudio` in `VideoPlayer.tsx`, surfaced via new `crossSourceAudio`/`onCrossSourceAudio` props on `PlayerControls`. See DN-041 (Update 2026-06-08).

### Changed
- **Hard 720p Quality Floor In The Stream Race**: The race now treats **720p as the minimum acceptable quality**. A ≥1080p stream resolves instantly; a 720–1080p stream is accepted after a short wait for a possible 1080p; a **sub-720p stream is only ever used as a last resort** when no provider yields ≥720p (so a working-but-low stream is still better than failing outright). Reinforces DN-009/DN-010/DN-024.
- **Audio Menu Reflects Real Tracks**: The settings menu's Audio section was reworked from the placeholder ("Original" pseudo-option + empty state) into a true track list. Multi-audio manifests list the actual renditions (no confusing fake "Original" entry, since one rendition is always active); single-audio streams keep the "Original ✓ · No additional audio tracks for this title" state. The chooser only appears when a manifest carries more than one audio track, so the overwhelming majority of single-audio provider streams are unaffected.
- **UI Stays In Sync With hls.js**: Added an `AUDIO_TRACK_SWITCHED` listener so the active-language indicator updates correctly even when hls.js changes the track on its own, using `hls.audioTrack` (the authoritative selected index) rather than the event's playlist id.

### Fixed
- **Remove from Continue Watching Button Mismatched Query Key**: The "Remove from Continue Watching" hover button was not removing cards from the UI because the query key used in `handleRemoveFromHistory` (`['continue-watching', profileId]`) did not match the active react-query key (`['continue-watching', profileId, tmdbApiKey]`). Fixed by correcting the query key construction, invalidating the query on success, and adding `tmdbApiKey` to the `useCallback` dependency array.
- **Torrent Scrubbing Reset Playback To 0:00 (Seek Via `?start=` + Timeline Offset)**: Scrubbing a remuxed (MKV) torrent jumped to 0:00 and restarted the movie because progressive fragmented MP4 can't satisfy native `video.currentTime` seeks. Transcoded torrent streams now accept `?start=<seconds>` — the server restarts ffmpeg with `-ss` on the on-disk WebTorrent file — and the player reloads the stream on scrub/±10s skip while tracking a **timeline offset** so the clock and progress bar stay on full-movie time. External subtitle cues shift by the same offset so subs stay in sync after a seek. Direct-MP4 torrents still use native Range seeking (unchanged). Touches `torrent.ts`, `VideoPlayer.tsx`.
- **External Subtitles Missing On Torrent Sources (Wrong Proxy Port On `<track>`)**: The subtitle *list* fetch was fixed earlier, but the `<track>` element still derived the proxy port from `activeStreamUrl` — which for torrents is the **torrent** server, so VTT loads 404'd silently and no subs appeared. Subtitle list + track URLs now share a resolved **HLS proxy port** (`getProxyPort()` when not on a `/proxy/` stream). Touches `VideoPlayer.tsx`.
- **External Subtitles 404'd While Playing A P2P Torrent Source**: The opensubtitles fetch derived the HLS-proxy port by matching any `localhost:<port>` in the active stream URL — but a P2P torrent plays from a *different* local server (`http://localhost:<torrentPort>/t/…`), so it built `…/proxy/opensubtitles-v3.strem.io/…` against the torrent server and got a 404. The match now requires the `/proxy/` path and otherwise falls back to the real proxy port from the main process, so sideloaded subtitles load again on torrent sources. Touches `VideoPlayer.tsx`.
- **Torrent Dub Total Time Counted Up Instead Of Showing Instantly**: A remuxed (MKV→MP4) torrent streams as a fragmented MP4 with no embedded total duration, so the player showed the *buffered end* ticking up (e.g. `0:14 / 0:24`) rather than the real runtime. `torrent:resolve` now reports whether it transcoded, and for those progressive streams the player substitutes the **TMDB runtime** as the displayed total (and for the saved continue-watching duration). Direct-MP4 torrents (served with Range, real duration) are unaffected. **Note:** seeking on a transcoded stream is still limited to the buffered region — only true MP4/WebM are fully seekable. Touches `torrent.ts`, `preload.ts`, `vite-env.d.ts`, `VideoPlayer.tsx`.
- **Torrent Dubs No Longer Error "Release is MKV — only MP4 plays" (On-The-Fly Remux)**: Selecting a P2P dub almost always failed because the only Chromium-playable container is MP4, while the overwhelming majority of dubbed torrent releases are **MKV** — so the picker either errored out or had nothing to offer. The torrent stream server now **remuxes non-MP4 containers (MKV/AVI/MOV) on the fly** with a bundled static `ffmpeg` (`ffmpeg-static`): it pipes the WebTorrent file stream through `ffmpeg -c:v copy -c:a aac` into a **fragmented MP4** and serves that progressively to the player, so the H.264 video is passed through untouched (cheap) and the audio is converted to a Chromium-safe codec. MP4/WebM still serve **directly with full Range** (seekable, zero CPU); only the remuxed (MKV) stream is progressive (seeking limited to the buffered region). HEVC/x265 stays filtered out (can't be copied, too heavy to re-encode live). `ffmpeg-static` is `asarUnpack`ed and its path rewritten `app.asar`→`app.asar.unpacked` for packaged builds. See DN-048.
- **ISP DNS Blocks No Longer Kill Stream Segments (Public-DNS Fallback)**: Some ISPs (common where piracy CDNs are blocked) return NXDOMAIN for stream segment hosts like VixSrc's `*.vix-content.net`, even though they resolve fine on public resolvers. The renderer never hits those hosts directly (it only talks to the localhost proxy), but the main-process proxy does — so every segment failed with `getaddrinfo ENOTFOUND` → **502 Bad Gateway** spam, broken playback, and dub tracks (e.g. Italian) reverting to the default because their audio segments couldn't load either. All outbound proxy requests now use a resilient DNS lookup: the **system resolver first** (fast, respects `/etc/hosts` and VPNs), then a **public-DNS fallback** (Cloudflare/Google/Quad9) when the system resolver fails. Stream-host availability checks use the same fallback so a publicly-resolvable host isn't falsely treated as dead. See DN-047.
- **VixSrc Dubs, Quality & Segments (Extension-less Playlists Now Proxied)**: VixSrc serves its **master *and* per-rendition playlists from extension-less URLs** (e.g. `vixsrc.to/playlist/718930?type=video&rendition=480p`), but the local stream proxy only recognised a manifest by a literal `.m3u` in the URL. So VixSrc's master was passed through as an opaque **binary segment without rewriting**, and hls.js then loaded every rendition/segment **straight from the CDN** (`sc-b2-19.vix-content.net/...`), which fails with `ERR_NAME_NOT_RESOLVED` and bypasses the proxy entirely. Three symptoms, one root cause: (1) the Quality menu showed only 720p because the master's sub-720p filter never ran (so hls.js dropped levels it couldn't load) — even though a 1080p variant exists; (2) selecting a non-default dub (e.g. **Italian**) reverted to the default because the Italian audio rendition couldn't load direct; (3) constant non-fatal `fragLoadError`s in the console. The proxy now recognises **extension-less *playlist* endpoints** (paths naming `playlist`/`manifest`/`master`, confirmed by `Content-Type`/`#EXTM3U` sniff before any rewrite) as manifests, so the master is filtered to **720p + 1080p** and all video/audio rendition segments are routed back through the proxy with the right headers — making dub switching (English ↔ Italian) and the full quality ladder work. The detection is deliberately scoped to playlist endpoints so other providers' extension-less *segment* proxies (e.g. VidLink's `/proxy/<blob>`) keep stream-piping with full retry/Range resilience instead of erroring with `ERR_EMPTY_RESPONSE`. Manifest fetches also retry a few times so VixSrc's transient "socket hang up" no longer surfaces as a **502** when switching sources. Real media segments keep their extensions (`.ts`/`.mp4`/even disguised `.html`) so they still stream-pipe untouched (no buffering — DN-011). See DN-045 and DN-046.
- **Stale Source Pin Slowed Down Every Later Title**: A manually-picked source sets a "pin" so the auto-fallback won't abandon the mirror the user deliberately chose (added in 1.1.5-beta). But the pin was never cleared when moving to a new title/episode — so once you picked a source *anywhere*, every subsequent title stayed pinned, and the auto-fallback refused to switch off a slow or dead initial source, retrying it instead of jumping to a collected alternative. This surfaced as "fetching the stream takes forever / keeps buffering, it used to be faster." The reset-on-title-change effect now clears `userPinnedSourceRef`, so each title starts unpinned and the fallback can immediately switch to a working source again.
- **Removed the Auto-Rebuffer-to-Goal "Constant Pausing" (Reverted to pre-1.1.5 Buffering)**: v1.1.5-beta added an auto-rebuffer-to-goal controller that, whenever the buffer ran low, **deliberately paused playback** and held it until an 8–30s forward cushion had built. In practice this made playback feel *constantly stuck* — it paused proactively even when there was still buffer to play and the connection was fast (300+ Mbps), because the bottleneck is the provider CDN, not the client. Reverted to the simpler, pre-1.1.5 behaviour: hls.js keeps its deep forward buffer and the browser stalls **only** when the buffer is genuinely empty, resuming the instant data arrives (a brief spinner, not a multi-second hold). Non-fatal stalls just kick the loader; we never force the bitrate down (ABR adapts on its own). Removed `startRebuffer`/`endRebuffer`/`cancelRebuffer` and their refs from `VideoPlayer.tsx`. The progress-aware source watchdog is kept — a source that makes **no buffer progress for 20s** is still dropped for a collected alternative — and the `keyLoadError` fallback for encrypted sources stays. (Supersedes DN-035 #1 and DN-042 — see those entries.)
- **Picking A Spanish Torrent Dub Played French Instead (ffmpeg Audio Selection)**: Choosing a dub from **Audio → More languages** (or any multi-audio torrent release) routed to the right torrent but played the wrong language. Two root causes in the on-the-fly MKV→MP4 remux: (1) ffmpeg ran with **no `-map`**, so it auto-picked its "best" audio stream (most channels) regardless of the requested language; and even after mapping the requested dub first, (2) ffmpeg **copies the source `default` disposition**, so the original track (e.g. French) stayed flagged `(default)` — and Chromium plays the *default-flagged* audio track, not the first one. Fixed by threading the chosen language all the way to the remux (`VideoPlayer → torrentApi.resolve → resolveTorrent → served map → serveTranscoded`, surviving seek reloads which re-hit the server by token) and emitting `-map 0:a:m:language:<iso2/iso3>?` (requested dub first, with `-map 0:a:0?` as a guaranteed-audio fallback) **plus** clearing every audio `default` disposition and setting it on the selected track (`-disposition:a 0 -disposition:a:0 default`). Releases whose audio carries no language metadata fall back to the first track (unavoidable without per-track probing). Touches `torrent.ts`, `preload.ts`, `vite-env.d.ts`, `api/providers.ts`, `VideoPlayer.tsx`. See DN-048.
- **Torrent MKV Dubs Failed With "Video failed to load" (Two Real Causes, Found Via ffmpeg Logs)**: The on-the-fly MKV→MP4 remux couldn't open the torrent file, so the player showed "Video failed to load." The new ffmpeg stderr logging surfaced two distinct causes: **(1)** the remux fed ffmpeg `file.path`, but **WebTorrent's `file.path` is relative to the download dir** (`Movie.Folder/movie.mkv`), not absolute — ffmpeg's cwd isn't the cache, so `No such file or directory`. Fixed by resolving the absolute path (`join(torrent.path, file.path)`). **(2)** Even with the absolute path, the on-disk file *didn't exist*: WebTorrent wraps its disk store in an in-memory **`CacheChunkStore` (20 pieces)**, so a short playback keeps every piece in RAM and never writes the real file. Fixed by adding the torrent with **`storeCacheSlots: 0`** (pieces flush straight to disk). The remux now also **streams first play through `file.createReadStream()`** — the same piece-aware path MP4 releases already use to play — and reserves the on-disk file only for `-ss` seeks (which need a seekable input; still limited to the downloaded region). The server no longer discards ffmpeg stderr, so any remaining failure (HEVC-that-can't-be-copied, no usable audio, …) is logged instead of silent. Touches `torrent.ts`. See DN-048.
- **Switching To A Torrent Dub Mid-Playback Errored ("Video failed to load" On Resume)**: Picking a Spanish dub a few seconds into a title tried to **resume the torrent at the current position via `?start=<sec>`**, which restarts ffmpeg with `-ss` on the on-disk torrent file. But WebTorrent persists pieces to disk **lazily** (only on completion), so seconds in, that file doesn't exist yet → ffmpeg `No such file or directory` → "Video failed to load." Switching to a torrent dub now **always starts the stream from 0** via `createReadStream` (reliable — the file isn't written yet that early), rather than resuming via `?start=`. Touches `VideoPlayer.tsx`. See DN-048.
- **Scrubbing A Torrent Dub Reset The Movie To The Start**: On a transcoded (progressive) torrent stream — served HTTP 200 with no Range support — a native `video.currentTime` seek makes Chromium re-request from byte 0, so ffmpeg restarts and the movie jumps back to 0:00. Scrubbing now **reloads the stream at the seek point** (`?start=<sec>`, server `-ss` on the on-disk torrent file) and tracks a timeline offset so the clock/scrub bar stay on full-movie time — it jumps to the position **without resetting**. Touches `VideoPlayer.tsx`. See DN-048.
- **Can Now Jump Anywhere In A Torrent Dub (Seek-Ahead, Not Just 10s Steps)**: The first cut of torrent-dub seeking only allowed jumping within the already-buffered region — so reaching the middle of a movie meant nudging forward 10s at a time. A sequentially-downloading torrent simply doesn't *have* the middle yet. The seek now **downloads the target region on demand**: the renderer sends the total duration (`?start=<sec>&dur=<total>`), the server maps the time to a byte offset (`time/duration × file size` — the same linear estimate ffmpeg's own generic MKV seek uses, so they align), opens a WebTorrent `createReadStream` at that offset to **prioritise and pull those pieces** (kept alive to keep feeding forward past the seek, since ffmpeg reading the on-disk file directly doesn't tell WebTorrent what to fetch next), waits for a lead to land on disk, then `-ss` there. The primed window is sized from the file's real bitrate and starts **~12s of video *before* the target** (running ~8s after): `-ss` + `-c:v copy` snaps to the keyframe at/before the target — up to a full GOP (~10s) earlier — and if those bytes aren't on disk ffmpeg can't decode the video, so Chromium freezes on the last frame while the audio (no keyframe dependency) plays from the right spot. Covering a full GOP before the seek fixes that "voices play but the picture is stuck" symptom. Verified ffmpeg seeks correctly into a downloaded region even with a gap before it and the Cues (file end) missing. So you can drag the scrubber to any point — it shows the buffering spinner while that part downloads, then plays (the pinned source means it won't auto-switch during the wait); if a region can't be fetched in ~60s the player surfaces a retry instead of a broken stream. First play is unchanged (still streams from 0 via `createReadStream`). Touches `torrent.ts`, `VideoPlayer.tsx`. See DN-048.
- **Latino Releases Weren't Recognised As Spanish ("Dual-Lat", "Latam", …)**: Torrent language detection matched `latino|castellano|español|spanish|esp` but missed the very common **`Lat` / `Latino` / `Latam` / `Cast`** abbreviations in release names (e.g. `…1080P-Dual-Lat.mkv`), so the actual Spanish/Latino release wasn't surfaced as an `es` source and "Spanish wasn't found." The keyword set now also matches `lat`, `latin`, `latam`, `cast` (word-boundary anchored, so it doesn't false-match e.g. "PLATINUM"). Touches `torrent.ts`. See DN-048.
- **"Choose Another Source" Kicked You Out Of The Movie**: On the Stream-Error screen, the **"← Choose Another Source"** button called `onClose`, which stopped playback and navigated back to the title's detail page — the opposite of what it says. It now stays in the player: it clears the error and **opens the player's settings panel (Source / Audio / Subtitles / Quality)** so you can pick another source or dub right where you are. Implemented with an `openSettingsSignal` bumped by `VideoPlayer` and consumed by `PlayerControls` (which pops its settings menu open); the controls are pinned visible so the menu doesn't auto-hide over the paused video. Touches `VideoPlayer.tsx`, `PlayerControls.tsx`.
- **Auto-Fallback Cycled Into Slow Torrents → "Loading Forever, Then No Peers"**: When an embed source wouldn't start, the auto-fallback walked **every** collected source — including `p2p-*` torrent dubs. Each torrent then spent up to ~25s on peer discovery and often ended in "no peers found," producing the "it keeps switching server source, loads for a huge time, then *torrent: no peers found*" loop. The auto-fallback now **only ever switches between embed sources** (fast HLS) and never auto-selects a P2P torrent — torrent dubs are an explicit user choice only. Touches `VideoPlayer.tsx`.
- **Spanish (and Other) Torrent Dubs Now Try Harder & Fail Faster**: Picking a dub from **Audio → More languages** used to resolve a single torrent release and dead-end if that one happened to have no seeders. Now it walks **all collected releases of that language in priority order** (embed sources first, then torrents best-seeded-first) and plays the first that actually starts — so a Spanish pick keeps trying instead of failing on one dead release (shows "Trying another Spanish source…" between attempts). Peer discovery was also widened (~16 current high-traffic UDP/HTTPS trackers, passed on `add` so announcing starts immediately instead of waiting on DHT), and a dead swarm now **fails fast**: if not a single peer connects within 12s the release is abandoned immediately (instead of burning the full 25s) so the next release is tried right away. The original source keeps playing underneath while we search, so a failed dub hunt never costs you the movie. Touches `torrent.ts`, `VideoPlayer.tsx`. See DN-048.

---

## [1.1.5-beta] — 2026-06-04 — Persistent PiP, Resilient Playback & Library Refinements

### Changed
- **Unified Viewing History**: Collapsed the History page's separate **In Progress** / **Completed** / **All** tabs into a single streamlined **Viewing History** list, sorted newest-first by last-viewed timestamp. Completion is now a per-row **status badge** — a green "✓ Completed" pill, or a violet "In Progress · N%" pill (with the existing progress bar and a Continue button) — driven by each item's completion / progress. The saved Watchlist remains as a separate "My List" tab.

### Added
- **Back Button on Detail Pages**: Movie/series detail pages now have a themed "Back" button overlaying the top-left of the backdrop, so users can return to where they came from without relying on the sidebar.
- **Remove from Continue Watching**: Continue Watching cards now show a hover **×** button (top-right). Clicking it doesn't start playback — it removes the title immediately (optimistic UI), then cascade-deletes every **in-progress** position record for that content, so it also disappears from **Viewing History → In Progress**. Completed-episode history is preserved. New `library:position:delete-content` IPC + `playbackApi.removeFromContinueWatching`; the Browse row updates the React Query cache instantly and invalidates the history query.
- **Auto-Update Controls (Settings → Preferences → Application Updates)**: The auto-updater (shipped in 1.0.4) had no user control — it always checked, downloaded, and installed on quit. Added:
  - An **"Automatic Updates" switch** to turn it off. The preference is authoritative in the **main process** (persisted to `update-prefs.json` in userData) so it's honoured **at startup** — when off, the updater genuinely stops checking/auto-downloading/auto-installing, not just hides the toast.
  - A **"Check for Updates" → Check Now** button so users don't have to wait for the 4-hour cycle; it reports "checking / up to date / update found — downloading / error" inline. An explicit check downloads even when auto-update is off (clear user intent), so the install prompt still appears.
  - A new reusable **accessible `ToggleSwitch`** component (`role="switch"`, `aria-checked`, keyboard-operable with a focus-visible ring, disabled state, smooth Tailwind slide + colour transition).
  - New IPC: `app:get-auto-update` / `app:set-auto-update` / `app:check-for-updates`.
- **Themed Update Notification + Changelog Link**: Restyled the update toast to the app's violet-glass theme (gradient surface, violet ring, gradient **"Install Update"** button + **"Later"**), and it now always shows a **"What's new"** link to that version's GitHub release notes (opens in the system browser).
- **In-App Picture-in-Picture (Persistent Player)**: The video player's lifecycle was lifted out of the `/player` route into a global, always-mounted `PlayerHost` (rendered at the app root, outside `<Routes>`) driven by a new `usePlayerStore` (Zustand). Playback now **persists across navigation** — a new "Picture-in-Picture" control (next to fullscreen) shrinks the player into a **draggable, resizable, themed floating overlay** while the main router outlet stays fully interactive, so you can browse Home / Movies / Series / Library while the video keeps playing. The box is anchored to the bottom-right corner (so it stays put when the window toggles fullscreen instead of drifting to the centre) and can be **resized via a top-left grip** (16:9-locked, anchored bottom-right). The single `VideoPlayer` instance is keyed so toggling full ⇄ PiP only repositions it (no remount, no lost progress). **Clicking anywhere in the PiP body returns to fullscreen** (rather than pausing the video), and the draggable title bar (title + expand/close, violet-glass themed) **fades in only while the pointer is over the PiP**. (PiP chrome is layered above the player's `z-50` surface so it stays visible and clickable.) `pages/Player.tsx` is now a thin launcher that feeds the store; `VideoPlayer` gained `embedded` (PiP layout) and `onPip` props. To keep startup light, `VideoPlayer` (which pulls in hls.js) is lazy-loaded by the host — the ~570 kB chunk is only fetched on first playback, so the main bundle is unchanged for users who are just browsing.
- **Audio Language Menu (Scaffold)**: Added an "Audio" section to the player's unified settings gear (alongside Source · Subtitles · Quality), so the menu now covers both audio and subtitle language selection. It's a forward-looking scaffold: a modular `AudioTrackOption` structure + `audioTracks` / `currentAudioTrack` / `onAudioTrackChange` props on `PlayerControls`, with the "Original" (stream default) option always available and a placeholder "No additional audio tracks for this title" state. No real languages are wired yet — the empty `audioTracks` array is ready to be populated from hls.js audio renditions later. Also: the settings overlay now **auto-closes when playback resumes** (paused → playing), in addition to the existing click-away dismissal.
- **Reusable "Next Episode" Button**: New `NextEpisodeButton` component wired into the player controls — a compact skip-to-next icon beside play/pause, plus a prominent "Next Episode ›" button over the end credits (replacing a dead placeholder). It's driven by the existing cross-season `nextEpisode` computation in `Player.tsx`, so it hides automatically for movies and shows an "all caught up" end-of-series state on the season finale. Selecting it now **extracts a fresh stream for the next episode and plays it directly** (with a "Loading next episode…" spinner), instead of the old `handleNextEpisode` behaviour that dropped the user back on the content detail page. Falls back to the detail page only if no stream can be found.
- **Auto-Rebuffer-to-Goal Playback**: Provider CDNs that deliver segments at (or below) real-time used to produce a stutter-storm — play a second, freeze, play a second — forcing the user to manually pause and "let it load" (notably MovieAPI on certain episodes). The player now does this automatically: when the buffer runs dry it **pauses once and resumes only after a healthy forward cushion has built** (8s to start, growing up to 30s on repeated stalls, then decaying back after a smooth stretch). This turns a freeze-loop into a single deliberate wait and is bandwidth-agnostic — ABR still picks the quality, this only governs when playback is allowed to run. Lives in `VideoPlayer.tsx` (`startRebuffer`/`endRebuffer`).
- **HLS Decryption-Key Failure Fallback**: A `keyLoadError` / `keyLoadTimeOut` (the HLS AES key URI failing to load) means segments can never be decrypted — quality capping or nudging can't help. After a couple of failures the player now **auto-switches to the next collected source** instead of stalling forever (unless the source is user-pinned, in which case it keeps retrying).

### Changed
- **Stall Recovery Reworked — Build Buffer, Don't Drop Quality**: Non-fatal `bufferStalledError` / `fragLoadTimeOut` errors are now handled by kicking the loader and handing off to the auto-rebuffer controller, rather than force-capping the bitrate down. On a provider-bound stall (where the client has bandwidth to spare — e.g. 400 Mbps), dropping quality doesn't help and just degrades the picture; building a buffer does. ABR is left to adapt quality to the measured throughput on its own.
- **User-Pinned Source Is Never Auto-Abandoned**: When the user explicitly picks a source (e.g. the only mirror with the black-and-white cut of a series), the player now *pins* it — the auto-fallback watchdog will keep trying to recover that source instead of silently switching to a different one. Previously a slow/encrypted source the user chose deliberately could be swapped out from under them mid-watch.
- **Player Starts in Pure AUTO**: Removed the `hls.nextLevel = highest` override on `MANIFEST_PARSED` that forced the first fragment to the top resolution. On slow providers that guaranteed an immediate buffer stall on startup. The player now starts in AUTO and lets ABR ramp quality up from a safe level once throughput proves out. (Supersedes the "start at highest via `nextLevel`" guidance in DN-011 — see DN-035.)
- **Deeper Forward Buffer & More Patient Retries**: `maxMaxBufferLength` raised 120s → 600s, added a stall watchdog (`highBufferWatchdogPeriod`, `nudgeOffset`, `nudgeMaxRetry`) to slip past tiny gaps, and made fragment loading more patient (8 retries, 30s timeout, exponential backoff). `maxBufferLength` (60s) and `maxBufferSize` (180 MB) preserved per DN-021.
- **Source-Switch Watchdog Is Now Progress-Aware**: The 25s "stuck → switch source" safety net no longer fires while a source is *slowly but steadily* filling its buffer — it only falls back when the buffered end makes **no progress for 20s** (a genuinely dead source). This stops the player from yanking the user off a deliberately-chosen source (e.g. the only black-and-white mirror) just because it's slow.

### Fixed
- **"Continue Watching" Duplicated The Same Series**: `playback_positions` stores one row per episode, so a show appeared once per watched episode in the carousel (and tripped React's "two children with the same key" warning). Continue Watching now shows **one card per title — the most advanced in-progress episode** (`dedupeByTitle` in `api/playback.ts`).
- **"Viewing History" Duplicated The Same Series**: Same root cause. History now shows **one entry per title — the most advanced episode watched** (e.g. after finishing 1–3 and jumping to 4, it shows a single `S1:E4` row, not four). Season/episode numbers are now populated so the UI labels the episode.
- **"Trending Now" & Genre Rows Duplicated**: `Browse.tsx` rendered the recommendation rows (which already contain Trending + every genre) *and* a standalone Trending row *and* the home genre rows — so each appeared twice. Removed the redundant recommendation block (a duplicate fetch of the same TMDB data). Also added a defensive de-dupe-by-id inside the catalog mapper so a title TMDB returns twice in one result set never renders a duplicate card.
- **Encrypted Streams `keyLoadError` (Root Cause) — Key URL Now Proxied**: The stream proxy's manifest rewriter only rewrote segment URLs that sit on their own line; it missed the AES-128 decryption key, whose URL lives *inside* the `#EXT-X-KEY:...,URI="https://…"` tag. hls.js therefore fetched the key straight from the CDN with no `Referer`/`Origin`/cookies, getting a 403/timeout — the persistent `keyLoadError` that broke MovieAPI's encrypted streams. The proxy now rewrites `URI="…"` attributes on `#EXT-X-KEY` / `#EXT-X-MAP` / `#EXT-X-MEDIA` / `#EXT-X-SESSION-KEY` tags so the key (and init segment / alt-media) load through the proxy with the right headers. Also hardened hls.js's `keyLoadPolicy` (the default retries a timed-out key only **once**) to 8 retries with long timeouts and backoff.

---

## [1.0.4-beta] — 2026-05-28 — Security Hardening, User-Configured TMDB Keys & New Branding Icon

### Added
- **Automatic Updates**: Wired `electron-updater` end-to-end. The app checks for new releases on launch and every 4 hours, downloads them in the background, and shows an in-app notification (`UpdateNotification`) naming the new version with a "Restart & Install" action; updates also install automatically on quit. The release CI now publishes the `latest.yml` / `latest-linux.yml` and `.blockmap` update metadata alongside the installers (without these, updates are never detected), and the GitHub publish target was corrected from `kokomovie-pc` to `KokoMovie`.
- **TMDB v4 Read Token Support**: `tmdbFetch` and the Settings validation now accept both v3 API keys (`api_key` query param) and v4 read access tokens (JWT sent as `Authorization: Bearer`). Previously a pasted v4 token returned 401 on every call, silently degrading the whole catalog to the local database.
- **API Key Required Gate**: When the signed-in account has no TMDB key configured, the catalog pages (Home, Movies, Series) now show a clear "A TMDB API key is required" screen that links to Settings — instead of silently rendering a thin local-only catalog. The key is stored per account in the OS keychain and loaded automatically on reconnect, so it only needs to be entered once per account.
- **Limited-Catalog Indicator**: Catalog responses now report their data source (`meta.source: 'tmdb' | 'local'`). If a key is configured but TMDB can't be reached, a non-blocking banner explains that a limited offline catalog is being shown.
- **Player Loading Overlay**: The video player now shows a "Loading video…" overlay from when a stream begins loading until the first frame actually plays, replacing the brief black screen before playback starts.
- **Unified Player Settings Menu**: The three separate player buttons (subtitles, source, quality) were consolidated behind a single gear icon with a **drill-down layout** like mainstream players — a home list shows each category (Source · Subtitles · Quality) with its current value, and tapping one opens its options with a back arrow. Click-away to dismiss.
- **Automatic Source Fallback**: If the playing source can't actually deliver video — segments never start, buffering hangs past 25s, or hls.js hits repeated fatal network errors — the player now automatically switches to the next collected alternative source instead of spinning on "Loading video…". Sources already tried are remembered per title; when none are left it shows a clear, actionable error. This is the main reliability win for flaky CDNs.
- **Subtitle Size Remembered**: The chosen subtitle size (S / M / L) now persists across titles and sessions via `localStorage`, instead of resetting to Medium for every video.
- **User-Facing README**: Rewrote `README.md` for end users — themed download buttons per platform, plain-language setup/FAQ, and developer docs moved into a collapsible section.

### Fixed
- **"See All" Pagination Regression**: Restored the full TMDB-backed catalog in the category "See All" views. The pages had been showing only the ~2 pages of the local fallback DB; with a valid key they again page through the full TMDB library (hundreds to thousands of pages).
- **Duplicate Titles in "See All"**: Re-added de-duplication by content ID in the Browse/Movies/Series category grids (the grid had dropped the dedup during the rows redesign).
- **Playback Stalls / `ERR_CONTENT_LENGTH_MISMATCH`**: The local stream proxy now streams segments resiliently. Flaky CDNs that close the socket mid-segment (delivering fewer bytes than their advertised `Content-Length`) previously caused Chromium to abort the request and playback to freeze. The proxy now tracks bytes delivered and transparently resumes the missing tail via HTTP Range requests (up to 6 attempts), only finishing the response once every promised byte has been sent — and resets the connection for a clean player retry if it truly can't recover. Hop-by-hop headers (`connection`, `transfer-encoding`, etc.) are no longer forwarded.
- **Subtitle Timing Controls Inverted**: The in-player subtitle sync stepper had its `+`/`−` tooltips reversed (labelled "Advance"/"Delay" backwards relative to the actual offset), so adjusting timing often made it worse. Relabelled to clear "earlier / later" semantics with a hint and a Reset button; steps are rounded to avoid floating-point drift.
- **Seek Freeze With No Feedback**: Seeking on a slow CDN could leave the player on a frozen frame for a long time with no indication anything was happening. Added a debounced buffering overlay (driven by the video `waiting`/`seeking`/`stalled` events) so the user sees a "Loading…" spinner while the new position fetches.
- **`ERR_EMPTY_RESPONSE` On Seek**: A seek that hit a range the CDN answered with an empty `206` previously committed those headers and then reset the socket, surfacing to Chromium as `ERR_EMPTY_RESPONSE`. The segment proxy now defers the response headers until the first body byte arrives, so a zero-byte/early-failed range is retried wholesale (up to 6 attempts) before anything is sent — and returns a clean `502` only if truly exhausted, never an empty `206`. Backpressure is honoured via manual writes + the response `drain` event.
- **"Continue Watching" Out of Sync With History**: Deleting an item from Viewing History left it in the Continue Watching carousel, because the two are backed by separate stores (history in `viewing_history`, resume points in `playback_positions`). Added `DELETE /playback/position/:contentId` and made the history-delete action clear the matching resume position as well, so removing something from history now also removes it from Continue Watching.
- **Automatic Subtitle Sync (VAD)**: New opt-in "Auto-sync subtitles" action in the player's subtitle settings. It taps the playing audio non-invasively (`captureStream` → Web Audio `AnalyserNode`, which never reroutes/mutes playback), runs Voice Activity Detection over a ~28s window measuring energy only in the **human voice band (~300–3400 Hz)** so music/score/SFX aren't mistaken for speech, builds the subtitle cue-activity timeline, and cross-correlates the two to estimate the offset — applied instantly via the in-memory cue shift. It's fail-safe: it only applies an offset when the correlation has a sharp, dominant peak (high confidence **and** a clear winner over competing lags); otherwise it changes nothing and prompts the manual nudge. This prevents music-heavy intros (e.g. stylised shows) from syncing to the soundtrack. Lives in `lib/subtitleAutoSync.ts`.
- **Subtitle Delay Refactor — No More Bleeding / Instant Offset**: The manual subtitle-timing control previously re-fetched the whole VTT through the proxy with a new `&offset=` and remounted the `<track>`, which left residual cues on screen ("bleeding") and made every nudge a network round-trip. Subtitles now load once and the offset is applied **in-memory by shifting each cue's start/end time** — instant, no refetch, no remount, and the browser's native cue lifecycle clears cleanly.
- **Duplicated Subtitles After Switching Source**: Changing the stream source while subtitles were on showed them twice. Each source switch builds a fresh hls.js instance, which auto-enabled an internal subtitle track on top of the selected external one. The player now re-applies the active subtitle choice whenever a new source's tracks load (and when the instance is created), and disables the outgoing instance's track before teardown — so exactly one subtitle layer is ever shown.
- **"Continue Watching" Stuck Loading Forever**: Resuming a title could spin on the loading overlay indefinitely. The provider race (`getFirstStream`) only resolved once every worker drained, so a single worker hung on an inner call (e.g. a stuck resolution probe) blocked the whole search. Added an absolute 40s safety-net timeout in the main process that resolves with the best stream found so far (or `null`), plus a 50s client-side guard on the IPC round-trip — so the resume flow always ends in either playback or a clear error.

### Added (original 1.0.4-beta scope)
- **User-Configurable TMDB API Key**: Integrated a local settings store (`settingsStore` via Zustand/localStorage) and professional API Configuration UI. Users can input and validate their own TMDB API keys directly in the application Settings. This allows zero-config binary execution without requiring local/backend `.env` variables, passing the key dynamically via `X-TMDB-Key` HTTP headers to backend services.
- **Premium Tabbed Settings Dashboard**: Refactored the settings screen into a highly structured, horizontal-tab layout (Preferences, API Configuration, Downloads, and Privacy) and removed all emojis in favor of sleek, custom vector SVG graphics. Includes an interactive Preset Avatar selector featuring 6 theme options (Sunset Palm, Retro Cinema, Voyager, Spotlight, Synthwave, and Peak) to update profile pictures instantly without server load, while preserving custom image uploads.
- **Tropical Branding & Brand Icon**: Recreated the KokoMovie logo and application icon with a fresh theme: a vibrant neon-accented palm tree wrapped in a classic celluloid film strip (styled like a decorated Christmas tree) over a dark-purple glassmorphic background. Rebuilt icons for all platforms (Windows `.ico`, macOS `.icns`, Linux `.png`s).

### Fixed & Hardened (Snyk Vulnerabilities Mitigation)
- **Electron Main Process & IPC Security**:
  - Addressed 51 security issues reported during the repository audit.
  - Implemented strict regex and path resolution validation in the downloader to prevent directory traversal attacks.
  - Restricted provider IPC service listeners to the local loopback (127.0.0.1) and added rate limiting, timeout handling, and request bounds.
  - Restricted the `postMessage` event handlers in `HeroBanner` to target origin `https://www.youtube.com` only.
  - Sanitized backend error responses to prevent internal stack trace or system information leakage.
- **Client & Subtitles Sanity**:
  - Implemented secure URL sanitization for movie trailers and background backdrop images in `ContentDetail` to block open redirects and cross-site scripting (XSS).
  - Validated buffer types in the DRM widevine handler to prevent out-of-bounds memory exposure.
  - Hardened automated unit/integration tests by purging hardcoded authentication passwords and API key secrets.
  - Upgraded dependencies (`drizzle-orm`, `@fastify/jwt`) to resolve upstream CVEs.
  - **Redis Cache Isolation**: Varied Redis cache keys in the catalog microservice by the user's `X-TMDB-Key` API key hash to prevent cross-user cache leakage and resolve catalog pagination UI bugs.
  - **Subtitle Proxy Port Fallback**: Added a local IPC listener to query the dynamic stream proxy port from the Electron main process, restoring sideloaded closed captions/subtitles for unproxied CDN video sources.
  - **Local DB Fallback Home Section**: Restored the "Trending Now" section on the home page when falling back to the local database.
- **Infrastructure Security**:
  - Hardened Terraform AWS modules: configured AWS KMS CMK encryption for S3 buckets, turned on DynamoDB Point-in-Time Recovery (PITR), enabled ECS Container Insights, locked down ECR tags with immutability, and configured AWS VPC flow logs.
  - Established a `.snyk` baseline policy file to track accepted architecture choices.

---

## [1.0.3-beta] — 2026-05-22 — Custom Settings, Offline Support & Downloader Stabilisation

### Added
- **Offline Playback & Custom Protocol**: Registered `offline://` custom protocol scheme to securely fetch and decrypt downloaded segments on-the-fly, enabling smooth video playback without internet access.
- **Custom Download Location**: Added configuration settings to type or browse (via native directory picker) a custom download path, stored persistently in `localStorage`.
- **Viewing History List Tab**: Added a "+ My List" watchlist tab inside the Watch History page to easily browse bookmarked movies and series.
- **Episode-Level & Multi-Season Downloads**: Introduced a 3-dots actions menu next to "+ My List" on movie/series details and next to episode play buttons, enabling download of individual episodes, movies, or all seasons.
- **Watchlist Optimistic Updates**: Implemented React Query optimistic cache mutations for instant visual toggling of "+ My List" / "✓ In My List" buttons.
- **HLS Stream Quality Optimization (1080p Target)**: Master HLS manifest parser now grades and selects standard height 1080p variants first, using standard aspect-ratio mapping (getStandardHeight), before falling back to highest bandwidth or standard resolutions.
- **Startup Queue Auto-Resume**: Interrupted active downloads are automatically reset to 'pending' and resumed on application start.

### Fixed
- **Picture-in-Picture Removal**: Disabled Picture-in-Picture globally in the media player and removed its buttons/handlers to maintain layout integrity.
- **Downloader Timeout & Progress Calculations**: Added a 30-second request timeout to prevent hanging connections, and fixed progress percentage tracking for segments with unknown/chunked HTTP content lengths.
- **Immediate Cancel Deletion**: Updated cancel behavior to instantly abort running segment fetches, delete the corresponding local files/folders, and wipe the sqlite database record.
- **Header Merging & Casing Conflicts**: Merges scraper and custom headers case-insensitively, preventing duplicate cased header keys (e.g. Referer vs referer) that caused CDN 403 Forbidden blocks.
- **Original Protocol Preservation**: Proxy URLs and downloaded segment requests correctly preserve HTTP vs HTTPS protocols, preventing timeouts and socket connection errors on HTTP-only stream variants.

---

## [1.0.2-beta] — 2026-05-20 — Source Switching & Availability Indicators

### Added
- **Source Availability Badges (A/S)**: "Select Source" dropdown now shows a green **A** badge for providers with a confirmed pre-extracted stream, and a dimmed red **S** badge for providers that returned nothing during the initial race. Available sources are listed first above a divider; shut-down entries remain clickable for on-demand re-extraction.

### Fixed
- **Source Switching Broken**: `VideoPlayer` accepted an `allStreams` prop from `Player.tsx` but it was missing from the TypeScript `Props` interface, causing it to be silently dropped. Every source switch triggered a fresh 30s extraction instead of using the pre-collected streams, making nearly all alternative sources appear broken.
- **Instant Source Switching**: `handleSourceChange` now checks `allStreams` first. Providers collected during the initial race switch instantly with no IPC call; only uncached providers fall through to the slow extraction path.
- **Duplicate Movie Keys**: `Movies.tsx` deduplicates entries by ID before rendering, resolving the React `key` warning when the catalog API returns duplicate records.

---

## [1.0.1-beta] — 2026-05-19 — UI, UX and Provider Expansion

### Added
- **UI/UX Purple Theme**: Completely redesigned the UI moving away from a Netflix clone to a premium dark-purple aesthetic with dynamic animations, glassmorphism, and updated dropdown components.
- **Hero Trailer Backgrounds**: Added dynamic YouTube background trailers in the HeroBanner. Uses `ResizeObserver` for exact 16:9 full-cover scaling and `postMessage` API for fluid mute/unmute toggling without iframe reloads.
- **Expanded Provider Engine**: Added multiple new active stream providers (`VidSrc.pro`, `VidSrc.rip`, `VidSrc.su`, `VidSrc.pm`, `VidSrc.in`, `VidLink`, `VidSrc.cc`).
- **Direct Video Extraction**: Added `.mp4` and `.webm` format capture in the extraction engine for faster direct-play media link discovery.

### Changed
- **Staggered Parallel Racing**: Sped up provider stream discovery by reducing stagger time to 1.5 seconds and timeout to 8 seconds.
- **Resource Blocking**: Stream extractor headless window now aggressively blocks `.css` and font assets to speed up extraction page loads.
- **High-Quality Resolution Filtering**: Integrated resolution parsing into the HLS local proxy. The proxy automatically filters out stream variants below 720p (such as 360p or 480p) from HLS manifests, ensuring playback defaults to HD (720p/1080p).
- **Auto 720p/1080p Selection**: Standardized stream levels so the player presents Auto, 720p, and 1080p, and defaults to 1080p when bandwidth is sufficient.

### Fixed
- **"Content Not Found" on Reload**: Implemented reversible UUID encoding for content IDs to allow dynamic on-the-fly TMDB synchronization, eliminating 404s when reloading a content detail page.
- **CAM/TS Quality Filter**: Implemented `isCamStream` detection in the extractor to aggressively reject low-quality theater recordings and prioritize HD streams.
- **TV Season Sync Dropouts**: Forced the synchronization engine to always upsert all episodes for all seasons rather than skipping if some already existed.
- **Search Sync Drift**: Fixed `Search.tsx` state drift by syncing the query parameter in the URL with the local React state via `useEffect`.
- **VidLink Extraction 404**: Corrected VidLink provider URL mapping by stripping the `/embed` route prefix, restoring instant stream extraction and high-quality 1080p streams.
- **VidSrc.me Domain Update**: Swapped the defunct `vidsrc.me` with the active `vidsrcme.su` domain.
- **VidSrc.in Domain Update**: Swapped the defunct `vidsrc.in` with the active `vsrc.su` domain.

---

## [1.0.0] — 2026-05-17 — Aggregator Architecture Pivot

### Breaking Changes

This release is a fundamental architectural pivot from a self-hosted Netflix clone to a **content aggregator**. The application no longer hosts or serves video — it sources streams from third-party providers on demand.

### Removed

- **Billing Service** — Stripe subscriptions, plan tiers (Basic/Standard/Premium 4K), invoice history, billing UI, billing API client. All content is now free to watch.
- **Kafka / Redpanda** — All Kafka brokers, producers, and consumers removed from every service. Playback events and recommendation pipelines were fully decoupled.
- **OpenSearch** — Full-text search replaced with TMDB `/search/multi` endpoint. No local search index required.
- **AWS infrastructure requirement** — No S3, CloudFront, MediaConvert, MSK, Personalize, or ECS required. Docker Compose with 3 containers is sufficient.
- **"AI Search" / Semantic search mode** — UI toggle removed; search now calls TMDB directly. `catalogApi.semanticSearch` kept in API client but not exposed in UI.
- **Plan tier badges** on content cards — `planMinimum` no longer displayed.
- **Billing nav item** — Replaced with Providers.

### Added

#### TMDB Integration

- **Catalog service** now backed by TMDB API (`TMDB_API_KEY` env var)
  - `GET /catalog/browse/home` — live TMDB trending + 12 genre rows from `discoverMovie`/`discoverTv`
  - `GET /catalog/browse` — TMDB `/movie/popular` + `/tv/popular` when no filters applied
  - `GET /catalog/trending` — TMDB `/trending/all/week`
  - `GET /catalog/search` — TMDB `/search/multi`
  - `POST /catalog/sync` — on-demand full sync of a TMDB item: fetches `external_ids.imdb_id`, cast (top 10), and all season episodes into local PostgreSQL DB
- **Deterministic UUIDs** from TMDB type+id (`tmdbContentId()`): stable content IDs across all services, computed client-side before DB sync
- **All seasons synced** — `syncTv()` now fetches episode details for all seasons (up to 8), not just season 1
- **Lazy episode loading** — `serveFromDb()` detects seasons with 0 episodes and fetches them from TMDB on first content detail request, retroactively fixing old synced entries

#### Providers Framework (Electron Main Process)

- **Provider interface** (`client/src/main/providers/interface.ts`) — `Provider`, `StreamRequest`, `ProviderResult`, `StreamSource`
- **Registered providers:**
  - `vidsrc` — vidsrc.to, IMDB ID preferred, TMDB fallback
  - `vidsrc-me` — vidsrc.me, TMDB ID via `?tmdb=` query params
  - `2embed` — 2embed.cc, IMDB ID preferred
  - `superembed` — multiembed.mov, TMDB ID only
- **Provider registry** (`registry.ts`) — persistent JSON prefs in Electron `userData`, enabled by default, survives restarts
- **Stream extractor** (`stream-extractor/index.ts`) — hidden `BrowserWindow` with persistent session, `webRequest.onSendHeaders` as primary stream detector (captures URL + headers simultaneously), `onHeadersReceived` as Content-Type fallback, `onBeforeRequest` for ad blocking; 2-attempt retry; 30s timeout; UA rotation
- **IPC handlers** (`ipc/providers.ts`) — `providers:list`, `providers:toggle`, `providers:getStream`, `providers:getFirstStream`, `providers:registerStreamHeaders`
- **Stream header injector** — `initStreamHeaderInjector()` patches `session.defaultSession.webRequest.onBeforeSendHeaders` on startup; injects provider-captured headers (Referer, etc.) into all HLS segment requests transparently

#### Frontend Updates

- **Source picker modal** in `ContentDetailPage` — shows all enabled providers, per-provider loading spinner, error display, link to Providers settings if none enabled
- **Providers settings page** (`/providers`) — toggle switches per provider with descriptions
- **Player accepts direct stream URLs** — navigation state `{ streamUrl, streamHeaders }` bypasses playback service session creation; synthetic `PlaybackSession` created locally
- **`streamHeaders` prop** on `VideoPlayer` — registers headers with main process header injector on mount
- **HLS.js error recovery** — `NETWORK_ERROR` → `startLoad()`, `MEDIA_ERROR` → `recoverMediaError()`, fatal → error state UI with "Choose Another Source" button
- **HLS.js retry config** — `manifestLoadingMaxRetry: 3`, `fragLoadingMaxRetry: 3`
- **`ContentCard`** passes `{ tmdbId, tmdbType }` in navigation state for TMDB sync on detail view
- **`HeroBanner`** uses `backdropUrl ?? s3Thumbnail`; passes `{ tmdbId, tmdbType }` state
- **`ContentSummary` type** updated: `backdropUrl`, `imdbId`, `tmdbId` fields added
- **`HomeData.featured`** typed as `ContentSummary | null` (TMDB home returns summaries, not full detail)
- **Download button** hidden when content has no `s3HlsKey` (TMDB content has no hosted HLS)

### Fixed

- **Season 2+ empty episode list** — `syncTv` was only fetching episodes for season 1; now syncs all seasons
- **Empty headers on provider streams** — `onBeforeRequest` was firing before headers were set; switched to `onSendHeaders` as primary detector
- **Provider registry crash on first run** — `writeFileSync` failing when `userData` dir didn't exist; added `mkdirSync(dirname(path), { recursive: true })`
- **`billingClient` leftover export** in `api/client.ts` — removed
- **`ContentDetail.backdropUrl` duplicate** in TypeScript interface — removed redundant field declaration from `ContentDetail` (inherited from `ContentSummary`)

### Architecture

- Architecture document (`docs/architecture.md`) rewritten from v1.0.0 (AWS microservices self-hosted Netflix) to v2.0.0 (aggregator model)
- `docker-compose.yml` reduced to 3 services: PostgreSQL, Redis, DynamoDB Local
- README rewritten to reflect aggregator model and new Getting Started flow

---

## [1.0.0] — 2026-05-15 — Phase 5 Complete (Sprint 9) — Production Ready

### Added

#### Epic 9 — DevOps, Infrastructure & Hardening

**Terraform IaC (E9-S1)**
- Full modular Terraform infrastructure under `infra/terraform/`
  - `modules/vpc` — VPC with 3 AZs, 3-tier subnets (public/private/database), 3 NAT Gateways, 5 security groups (ALB, ECS, RDS, Redis, MSK), VPC flow logs to CloudWatch
  - `modules/ecr` — 6 ECR repositories (auth, catalog, playback, user, recommendation, billing) with lifecycle policies (keep 10 tagged + 5 untagged) and `scan_on_push = true`
  - `modules/rds` — Aurora PostgreSQL 16 Global Database, Multi-AZ writer + reader, 35-day automated backups, PITR enabled, enhanced monitoring, Secrets Manager rotation
  - `modules/dynamodb` — 6 tables (playback_sessions, playback_positions, watchlists, viewing_history, ab_experiments, ab_assignments) with Global Tables replication (us-east-1 + us-west-2), TTL, PITR
  - `modules/elasticache` — Redis 7.2 cluster mode (3 shards), TLS + AUTH token, slow logs
  - `modules/msk` — MSK Kafka 3.6.0, SASL/IAM auth, 3 brokers (kafka.m5.large), 4 topics with retention config
  - `modules/s3` — media/assets/ingest buckets, versioning, Intelligent-Tiering, access logging, public access blocked
  - `modules/cloudfront` — 2 distributions (media CDN + API passthrough), OAC for S3 access, WAF v2 (OWASP CRS + rate limit 3k req/5min per IP), custom cache policies
  - `modules/ecs` — ECS Fargate cluster, ALB with HTTPS listener + ACM cert, 6 task definitions, path-based routing, deployment circuit breaker with rollback, Container Insights, auto-scaling at 70% CPU
  - `modules/route53` — A/AAAA alias records, health checks, automatic failover policy to us-west-2
  - Root module: S3 + DynamoDB remote state backend, separate staging/production tfvars
  - `envs/staging.tfvars` — reduced instance sizes for cost (t3.small DB, cache.t3.medium Redis)
  - `envs/production.tfvars` — production sizing (r6g.large Aurora, cache.r7g.large Redis, kafka.m5.large MSK)

**Terraform CI/CD (E9-S2)**
- `.github/workflows/terraform.yml` — OIDC AWS authentication, validate → plan-staging → apply-staging → plan-production → apply-production (manual gate), plan artifacts uploaded, PR comments with plan output

**k6 Load Tests (E9-S4)**
- `load-tests/k6/config.js` — shared BASE_URL, TEST_ACCOUNT, global thresholds (http_req_failed < 1%, p95 < 500ms)
- `load-tests/k6/auth.js` — 200 concurrent logins/min, ramping-arrival-rate, login + refresh rotation; `login_duration_ms` p95 < 500ms threshold
- `load-tests/k6/catalog.js` — 500 req/s total (350 browse + 150 search), constant-arrival-rate; `browse_duration_ms` p95 < 150ms (cached), `search_duration_ms` p95 < 300ms
- `load-tests/k6/streaming.js` — 10,000 concurrent streams (ramping-vus: 5m ramp → 10m sustain → 3m ramp-down), 10s position heartbeats; `session_create_duration` p95 < 300ms, `position_update_duration` p95 < 100ms
- `load-tests/k6/smoke.js` — 1 VU sanity check (auth → refresh → catalog browse/genres/search → playback health → user profiles → billing plans), all checks must pass (rate == 1.0)

**Security Audit (E9-S5)**
- `docs/security-audit.md` — comprehensive security assessment
  - OWASP Top 10 (2021): all 10 categories assessed; A06 (Vulnerable Components) flagged for monthly audit schedule
  - Electron Security Checklist: `contextIsolation`, `nodeIntegration: false`, `sandbox`, `webSecurity`, `contextBridge`-only preload, CSP, certificate pinning — all PASS
  - Authentication audit: bcrypt cost 12, JWT RS256 algorithm pinned, 15-min token TTL, refresh rotation, SHA-256 hash-only refresh storage, Redis denylist, MFA brute-force protection — all PASS
  - API security audit: rate limiting, Zod validation, Drizzle parameterised queries, CORS, Helmet headers, Stripe HMAC — all PASS
  - Offline encryption audit: AES-256-GCM, HKDF-SHA256, device-bound keys, per-segment random IV, GCM auth tag — all PASS
  - Infrastructure audit: VPC private subnets, least-privilege SGs, RDS encryption at rest, S3 public access blocked, CloudFront OAC, WAF OWASP CRS, ECR scan-on-push, Secrets Manager — all PASS
  - GDPR: right to export PASS; right to erasure PARTIAL (hard-delete Lambda not deployed — MEDIUM finding)
  - 3 actionable findings: [MEDIUM] hard-delete Lambda pending; [LOW] COMPUTERNAME fingerprint on shared Windows; [LOW] 2 low-severity npm audit advisories
  - Pen test scope defined: auth service, Electron IPC, DRM license proxy, Stripe webhook, S3 signed URLs, API Gateway

**DR Runbook (E9-S6)**
- `docs/dr-runbook.md` — full failover procedure from us-east-1 to us-west-2
  - Phase 1: Aurora Global Database promotion with replication lag verification and Secrets Manager update
  - Phase 2: DynamoDB Global Tables verification (active-active, no promotion needed)
  - Phase 3: ElastiCache Redis DR cluster scale-up and endpoint update
  - Phase 4: MSK Kafka DR cluster verification
  - Phase 5: ECS Fargate service scale-up (warm standby → production), force new deployment, health check validation
  - Phase 6: Route 53 DNS failover (automatic health-check-triggered + manual override procedure)
  - Post-failover: k6 smoke test + manual verification checklist
  - RTO/RPO measurement commands
  - Failback procedure
  - Quarterly DR drill schedule with logging requirements

### Architecture
- RTO < 15 minutes, RPO < 5 minutes achieved via Aurora Global Database + DynamoDB Global Tables + Route 53 health check failover
- ECS deployment circuit breaker with automatic rollback on health check failure
- All secrets in AWS Secrets Manager (DB password, Redis auth token, Stripe key, JWT private key) — no plaintext environment variables in production

---

## [0.5.0] — 2026-05-15 — Phase 4 Complete (Sprints 7–8)

### Added

#### Epic 7 — Stripe Billing

- Billing Service (`services/billing/`) — Fastify 5, Drizzle ORM, PostgreSQL `billing` schema
  - `billing.subscriptions` — account→plan mapping, Stripe customer/sub IDs, trial/renewal dates
  - `billing.invoices` — per-account invoice records with Stripe PDF URLs
  - `billing.webhook_events` — idempotency table keyed on `stripe_event_id`
  - `GET /billing/plans` — public plan comparison (Basic $9.99, Standard $15.99, Premium 4K $22.99)
  - `POST /billing/subscribe` — create subscription (dev: mock IDs, prod: real Stripe customer + subscription)
  - `PUT /billing/subscribe` — upgrade/downgrade plan (prod: proration via Stripe API)
  - `DELETE /billing/subscribe` — cancel at period end
  - `GET /billing/subscription` — current subscription status + planDetails
  - `GET /billing/invoices` — invoice history
  - `POST /billing/portal` — Stripe Customer Portal session URL
  - `POST /billing/webhook` — Stripe webhook handler with HMAC signature verification (raw body via `addContentTypeParser`), two-layer idempotency (unique index + pre-record), handles `customer.subscription.*`, `invoice.paid`, `invoice.payment_failed`
  - Dev mode bypass: `STRIPE_SECRET_KEY = 'sk_test_placeholder'` skips all Stripe API calls
- Auth Service updated: plan embedded in JWT at login/register/refresh time
  - `services/auth/src/lib/plan.ts` — `getAccountPlan()` queries `billing.subscriptions` cross-schema; returns `'none'` on expired trial, cancelled, or if billing not yet migrated
  - `services/auth/src/lib/billing.ts` — `createTrialSubscription()` inserts 14-day trial at registration with `ON CONFLICT DO NOTHING`
  - Login, register, and refresh handlers now include `plan` claim in access token
- Client Billing UI
  - `BillingPage` (`/billing`) — three-plan grid with price, features, current-plan badge, Subscribe/Switch buttons; trial countdown; cancel with confirmation; error feedback
  - `InvoicesPage` (`/billing/invoices`) — invoice table with date, amount, status, PDF download; Stripe Customer Portal button
  - `api/billing.ts` — full billing API client (getPlans, getSubscription, create/update/cancelSubscription, getInvoices, createPortalSession)
  - AppLayout: added Billing (`/billing`) nav item

#### Epic 8 — Offline Downloads

- Electron main process — offline download engine (`client/src/main/ipc/download.ts`)
  - AES-256-GCM segment encryption: HKDF key derivation from device fingerprint (SHA-256 of userData + platform + COMPUTERNAME) + drmKeyId as salt, info string `kokomovie-offline-v1`
  - Segment layout: `[IV(12 bytes)][GCM AuthTag(16 bytes)][Ciphertext]`
  - HLS manifest parser: fetches master playlist → picks highest-bandwidth variant → downloads all segments
  - Segments encrypted and stored as `.enc` files; manifest rewritten with `offline://downloadId/seg_N.enc` URLs
  - Concurrent download queue: MAX_CONCURRENT=3, SQLite-persisted status (`pending`/`downloading`/`completed`/`cancelled`/`error`)
  - 30-day TTL enforcement: `purgeExpiredDownloads()` called on app startup
- SQLite store (`client/src/main/db/sqlite.ts`) — WAL mode, `downloads` table with all metadata
- Electron `offline://` custom protocol — registered as privileged scheme, decrypts `.enc` segments on-the-fly via `decryptLocalSegment()` and returns `video/mp2t` responses to hls.js
- IPC channels: `download:start`, `download:cancel`, `download:delete`, `download:list`, `download:get-manifest`
- Preload: `downloadContent`, `cancelDownload`, `deleteDownload`, `listDownloads`, `getOfflineManifest` (replaces legacy `downloadSegment`/`getDownloadQueue` shims)
- Client renderer
  - `api/downloads.ts` — renderer-side download API wrapping `window.electronAPI` calls
  - `DownloadsPage` (`/downloads`) — in-progress list with segment progress bars, available-offline grid with expiry countdown, delete/cancel/play buttons
  - `ContentDetailPage` — Download button queues content; shows `✓ Queued` on success
  - `AppLayout` — added Downloads (`/downloads`) nav item
  - `vite-env.d.ts` — full `ElectronAPI` interface declaration (replaces ad-hoc inline declaration in `main.tsx`)
- New routes: `/downloads`, `/billing`, `/billing/invoices`

#### Infrastructure

- `docker-compose.yml` — Billing service: added `STRIPE_PRICE_*` env vars, added `auth` health-check dependency

---

## [0.4.0] — 2026-05-15 — Phase 3 Complete (Sprints 5–6)

### Added

#### Epic 5 — User Features

- User Service DynamoDB tables: `watchlists` (PK=profileId, SK=contentId, GSI contentId-index) and `viewing_history` (PK=profileId, SK=watchedAt#contentId, 90-day TTL)
- `GET /user/watchlist` — list all watchlist items for active profile
- `POST /user/watchlist/:contentId` — add content to watchlist (409 if already added)
- `DELETE /user/watchlist/:contentId` — remove from watchlist
- `GET /user/watchlist/:contentId/check` — check if specific content is in watchlist
- `GET /user/history` — paginated viewing history with cursor-based pagination (base64url encoded DynamoDB LastEvaluatedKey)
- `GET /user/preferences` — fetch profile language, subtitle, autoplay, maturity rating
- `PUT /user/preferences` — update profile preferences (language, subtitleDefault, autoplay, maturityRating)
- `POST /user/avatar/presign` — generate S3 presigned PUT URL for avatar upload (dev: returns mock localhost URL, prod: real AWS S3 presigned URL via dynamic import)
- `PUT /user/avatar/confirm` — confirm avatar upload and persist CloudFront CDN URL to profile
- `GET /user/export` — GDPR data export: returns all profiles + watchlists + viewing history as downloadable JSON

#### Epic 6 — Recommendations & ML

- Recommendation Service full implementation (was scaffold only)
  - DynamoDB tables: `ab_experiments` and `ab_assignments` — auto-provisioned on startup
  - Default A/B experiments seeded: EXP-001 (row order: 80% control/20% ML-first), EXP-002 (autoplay delay: 10s/5s/15s)
  - Deterministic A/B assignment: `hash(profileId + experimentId) % 100` (no database read needed per request)
  - `GET /recommendations/home` — personalised homepage rows with A/B variant; Redis 2-min cache per profileId+variant
  - `GET /recommendations/similar/:contentId` — "More Like This" content; Redis 2-min cache
  - `GET /recommendations/trending` — trending content by segment; Redis 2-min cache
  - AWS Personalize integration (prod): `USER_PERSONALIZATION` campaign via `PERSONALIZE_CAMPAIGN_ARN` env var, `SIMILAR_ITEMS` campaign via `PERSONALIZE_SIMILAR_CAMPAIGN_ARN`; dev falls back to catalog trending
  - Kafka `playback.events` consumer (non-fatal): receives playback events — logs for prod Personalize event tracker forwarding
  - JWT RS256 authentication on all recommendation endpoints

#### Client UI (Epic 5 + Epic 6)

- `BrowsePage` — added Continue Watching row (from Playback Service `GET /playback/continue-watching`) with per-item progress bars; added Recommendation rows from Recommendation Service above catalog genre rows
- `ContentDetailPage` — Watchlist button (+ My List / ✓ In My List) with optimistic TanStack Query invalidation; "More Like This" row at bottom via Recommendation Service
- `HistoryPage` (`/history`) — infinite-scroll paginated viewing history with per-item progress bars, completion badge, thumbnail, navigate-to-detail on click
- `SettingsPage` (`/settings`) — avatar upload (file picker → S3 presigned PUT → confirm), language selector, autoplay toggle, maturity rating selector, subtitle default input, GDPR data export download
- `AppLayout` — added History and Settings nav items with matching icons
- New routes: `/history`, `/settings`
- New API modules: `api/recommendation.ts` (getHomeRows, getSimilar, getTrending)
- Extended `api/user.ts`: watchlist (get/add/remove/check), history, preferences (get/update), avatar (presign/confirm), export
- Extended `api/playback.ts`: `getContinueWatching` endpoint

#### Infrastructure
- `docker-compose.yml` — User service now depends on `dynamodb-local` with full DynamoDB env vars (region, access keys, endpoint, S3 assets bucket)
- `docker-compose.yml` — Recommendation service now depends on `dynamodb-local` and `auth` with DynamoDB + Personalize env vars

---

## [0.3.0] — 2026-05-15 — Phase 2 Complete (Sprints 3–4)

### Added

#### Epic 3 — Content Catalog & Search

- Catalog Service (`services/catalog/`) — Fastify 5, TypeScript 5.5 strict, Zod validation
  - Full PostgreSQL schema: `content`, `genres`, `content_genres`, `cast_members`, `content_cast`, `seasons`, `episodes` in `catalog` schema
  - Migration + seed data (15 genres, 5 sample titles)
  - `GET /catalog/browse` — paginated browse with genre/type/year filters, Redis 1hr cache
  - `GET /catalog/browse/home` — home page rows (6 genre rows + featured hero), Redis 1hr cache
  - `GET /catalog/trending` — trending content ordered by IMDB score, Redis 1hr cache
  - `GET /catalog/genres` — genre taxonomy, Redis 24hr cache
  - `GET /catalog/content/:id` — full content detail with genres, cast, seasons, episodes; Redis 30min cache
  - `GET /catalog/search` — full-text search via OpenSearch BM25 (fuzzy match, multi-field boost)
  - `GET /catalog/search/semantic` — Claude-powered semantic search: `claude-sonnet-4-20250514` query expansion → 5 alternative terms → OpenSearch multi-term query
  - `POST /catalog/ingest` — admin content ingestion: writes to PostgreSQL + indexes to OpenSearch + emits `content.ingested` Kafka event
- OpenSearch 2.12.0 integration: index auto-provisioned on startup, single-node dev config in Docker Compose
- Kafka producer: `content.ingested` topic for downstream DRM key setup

#### Epic 4 — Video Playback Engine

- Playback Service (`services/playback/`) — Fastify 5, DynamoDB Local backend
  - DynamoDB tables: `playback_sessions` (24hr TTL), `playback_positions` (90-day TTL) — auto-created via `ensureTables()`
  - `POST /playback/session` — creates playback session, generates CloudFront signed URL (dev: mock unsigned), emits `playback.events` Kafka `started` event
  - `GET /playback/session/:id` — session lookup
  - `PUT /playback/position` — position heartbeat (every 10s), auto-marks completed at >95%
  - `GET /playback/position/:contentId` — resume position lookup
  - `GET /playback/continue-watching` — profile's in-progress content (5%–95% watched)
  - `GET /playback/drm/license` — Widevine license proxy (dev: mock license bypass, prod: forwards challenge to license server)
  - `POST /playback/quality-report` — ABR quality change telemetry → Kafka `playback.events`
- CloudFront signed URL generation — dev mode returns unsigned mock URL; prod uses key pair ID + RSA signature with 15-min expiry
- DynamoDB Local added to Docker Compose with persistent volume

#### Client UI (Epic 3 + Epic 4)

- `AppLayout` — sidebar nav: Home, Search, Movies, Series; profile avatar; Sign Out
- `BrowsePage` (`/browse`) — hero banner (top IMDB score), genre rows, trending row; TanStack Query with 5-min stale time
- `SearchPage` (`/search`) — keyword (OpenSearch BM25) and AI semantic toggle; debounced 400ms; expanded terms shown for semantic mode
- `ContentDetailPage` (`/content/:id`) — backdrop image, title/meta/genres/cast, season + episode selector, direct play
- `PlayerPage` (`/player/:contentId/:episodeId?`) — creates playback session then launches player
- `VideoPlayer` — hls.js v1.5 with custom ABR config, auto-level, hardware decode in Electron; full keyboard shortcuts (Space, k, ←→ 10s, ↑↓ volume, m mute, f fullscreen, Esc close)
- `PlayerControls` — seek bar (buffered + progress), play/pause, mute/volume slider, CC selector, quality selector (AUTO + per-level), PiP, fullscreen
- `NextEpisodeOverlay` — countdown timer (10s default), auto-advances; dismiss button
- Skip Intro / Skip Credits buttons appear based on timestamp metadata from catalog
- Position heartbeat every 10s → Playback Service → DynamoDB
- Level change reports to Playback Service → Kafka `playback.events`
- All new routes: `/browse`, `/search`, `/content/:id`, `/player/:contentId`, `/player/:contentId/:episodeId`
- `/home` redirects to `/browse`

#### Infrastructure
- Docker Compose: added `opensearch_data` and `dynamodb_data` named volumes
- Catalog and Playback Dockerfiles fixed (EXPOSE port bug from scaffolding)

---

## [0.2.0] — 2026-05-15 — Phase 1 Complete (Sprints 1–2)

### Added

#### Electron Shell (Epic 1)
- Electron 31 + React 19 + Vite 5 + TailwindCSS 3 monorepo (`client/`)
- Main/Renderer IPC bridge via `contextBridge` — whitelisted API surface only (`preload.ts`)
- `electron-updater` auto-update with delta updates; stable/beta release channels
- `electron-builder` packaging config for Windows (NSIS + portable), macOS (DMG + MAS), Linux (AppImage + deb + Snap)
- Certificate pinning for `api.kokomovie.com` — MITM-resistant, skipped in dev (`cert-pinning.ts`)
- Sentry Electron SDK wired for crash reporting
- Content Security Policy enforced via `session.webRequest.onHeadersReceived`
- Electron security hardening: `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`, `webSecurity: true`

#### Authentication & Profiles (Epic 2)
- Auth Service (`services/auth/`) — Fastify 5, TypeScript 5.5 strict, Zod validation
  - `POST /auth/register` — email/password registration, timing-safe response
  - `POST /auth/login` — credential login with constant-time password comparison
  - `POST /auth/refresh` — refresh token rotation (old token revoked on every use)
  - `POST /auth/logout` — access token Redis denylist + refresh token revocation
  - `GET /auth/oauth/google` / `GET /auth/oauth/google/callback` — Google OAuth2 PKCE-state flow
  - `POST /auth/mfa/setup` — TOTP secret + QR code + 8 backup codes
  - `POST /auth/mfa/verify` — brute-force throttled (5 attempts / 5 min via Redis)
  - `GET /auth/devices` — list active device sessions
  - `DELETE /auth/devices/:id` — remote device revocation
  - `GET /auth/public-key` — RS4096 public key endpoint (used by downstream services for local JWT verification)
- JWT RS256 (RS4096) with `jose` — 15-min access tokens, 30-day refresh tokens
- Refresh tokens stored as SHA-256 hashes in PostgreSQL; plaintext never persisted
- IP addresses SHA-256+salt hashed before storage (data minimisation)
- OS keychain token storage via `keytar` IPC (never `localStorage`)
- User Service (`services/user/`) — Fastify 5, JWT verification via Auth public-key endpoint (stateless)
  - `GET /user/profiles` — list profiles
  - `POST /user/profiles` — create profile (max 5 per account enforced)
  - `PUT /user/profiles/:id` — update name, avatar, maturity rating, language, autoplay
  - `DELETE /user/profiles/:id` — soft delete

#### Client UI
- Login page with MFA step-up flow (token field auto-shown on `AUTH_MFA_REQUIRED`)
- Register page with password confirm validation
- Profile selection page with avatar initials + colour, kids badge, add-profile card
- Home page placeholder (catalog coming in Phase 2)
- Zustand stores: `auth` (account + active profile), `ui` (sidebar, modals), `player` (playback state)
- TanStack Query client with per-service base URLs, silent token refresh on 401
- Lazy-loaded routes via React `Suspense`

#### Infrastructure & CI/CD
- `docker-compose.yml` — PostgreSQL 16, Redis 7, Redpanda (single-node Kafka), all 6 services
- npm workspaces monorepo: `client/`, `services/*`, `packages/shared`
- `packages/shared` — shared TypeScript types (`ApiResponse`, `AuthTokenPair`, `Profile`, error codes)
- DB migration runner (raw SQL, `services/*/src/db/migrations/0000_initial.sql`)
- `scripts/generate-keys.mjs` — RSA-4096 key generation for JWT signing
- `scripts/setup-dev.sh` — full dev environment bootstrap
- `.github/workflows/service-deploy.yml` — parallel matrix test (6 services) → ECR build → staging deploy → production deploy (manual gate)
- `.github/workflows/electron-release.yml` — cross-platform build on `v*` tags (Windows/macOS/Linux)

### Architecture
- `docs/architecture.md` — BMAD master architecture document (ARCH-001 v1.0.0)
- Polyglot persistence: PostgreSQL (auth schema, user schema) + DynamoDB (Phase 3+) + Redis
- ADRs 001–007 documented and accepted

---

## [0.1.0] — 2026-05-14 — Project Initialisation

### Added
- Repository created with `architecture.md` (ARCH-001 v1.0.0)
- BMAD v6 architecture approved covering all 9 epics
- ADRs accepted: Electron (001), HLS (002), PostgreSQL+DynamoDB (003), JWT RS256 (004), AWS Personalize (005), Kafka MSK (006), Terraform (007)

---

## Upcoming Releases

_All planned epics (1–9) are now shipped in v1.0.0._
