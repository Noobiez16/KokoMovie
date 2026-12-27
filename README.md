<div align="center">

<img src="client/src/renderer/assets/logo.png" width="120" alt="KokoMovie logo" />

# KokoMovie

**A free desktop app to discover, stream, and save movies and TV shows — all from one place.**

[![Version 2.2.1](https://img.shields.io/badge/version-2.2.1-8B5CF6?style=for-the-badge)](docs/changelog.md)
[![Platforms](https://img.shields.io/badge/Windows%20·%20Linux%20·%20macOS-100B21?style=for-the-badge&labelColor=8B5CF6)](#download)
[![Auto-Update](https://img.shields.io/badge/updates-automatic-A78BFA?style=for-the-badge)](#automatic-updates)

</div>

---

## Download

Pick your operating system to download the latest installer from the **[Releases page](https://github.com/Noobiez16/KokoMovie/releases/latest)**:

<div align="center">

[![Download for Windows](https://img.shields.io/badge/Windows-Download%20.exe-8B5CF6?style=for-the-badge&logo=windows&logoColor=white)](https://github.com/Noobiez16/KokoMovie/releases/latest)
&nbsp;
[![Download for Linux (.deb)](https://img.shields.io/badge/Linux-Download%20.deb-8B5CF6?style=for-the-badge&logo=debian&logoColor=white)](https://github.com/Noobiez16/KokoMovie/releases/latest)
&nbsp;
[![Download for Linux (AppImage)](https://img.shields.io/badge/Linux-Download%20.AppImage-A78BFA?style=for-the-badge&logo=linux&logoColor=white)](https://github.com/Noobiez16/KokoMovie/releases/latest)
&nbsp;
[![Download for macOS](https://img.shields.io/badge/macOS-Download%20.dmg-A78BFA?style=for-the-badge&logo=apple&logoColor=white)](https://github.com/Noobiez16/KokoMovie/releases/latest)

Choose **x64** for most Windows/Linux PCs and Intel Macs (`mac-x64`), or **ARM64** for ARM Linux devices and Apple Silicon Macs (`mac-arm64`).

</div>

> **Using a Mac (macOS 12+)?** Download the `mac-x64` (Intel) or `mac-arm64` (Apple Silicon) `.dmg`, open it, and drag KokoMovie into Applications. Because Mac builds are community-signed without Apple notarization yet, macOS Gatekeeper may ask you to allow the app the first time you open it ([Apple's guide](https://support.apple.com/102445)). Mac updates are installed manually by downloading a newer release; your local library stays preserved.

---

## Why KokoMovie?

**KokoMovie 2.2.1** makes browsing, watching, and keeping track of movies and series feel effortless on desktop. Launch into a calm animated palm intro and brief loading screen (which you can click or press `Escape` / `Space` / `Enter` to skip anytime), then explore thousands of titles in a clean, distraction-free player with no accounts to pay for and no cloud tracking.

- **Rich Movie & TV Catalog** — Posters, ratings, trailers, episode guides, cast portraits, and recommendations powered by your free TMDB key
- **Instant Header Search** — Start typing anywhere in the top bar to see matching posters and jump straight to any title
- **Smooth Built-in Player** — Automatic best-quality selection (up to 4K when available), manual source switching, subtitles, Picture-in-Picture, and keyboard shortcuts
- **Private Local Library** — Continue Watching, Watchlist, Likes, and playback history stay saved directly on your computer
- **Picked for You** — Tap **Like** on movies and shows you enjoy to get personal suggestions on your Home screen — computed purely on your device
- **Watch Offline** — Download compatible titles as portable MP4 files you can keep and play without internet
- **English, Español, Français** — Switch languages anytime in Settings without restarting the app
- **Automatic Updates** — New versions download quietly in the background so you stay up to date

---

## Preview

Actual `1440×900` (`en-US`) screenshots of **KokoMovie 2.2.1** running with a live catalog (UI captures originally taken on `2.2.0`):

**Home — clean transparent top bar, featured spotlight, and trending rows**

![KokoMovie home screen with transparent navbar, circular palm emblem, featured hero banner, and Trending Now row](docs/screenshots/home.png)

<details>
<summary><strong>More screenshots</strong> — Catalog, Title Details, Instant Search &amp; Settings</summary>

**Catalog — browse by genre with smooth pill navigation and poster grids**

![KokoMovie Action catalog gallery with centered genre pills, pagination counter, and poster grid](docs/screenshots/catalog-gallery.png)

**Title details — backdrop, ratings, cast portraits, and recommendations**

![KokoMovie title details page with feathered backdrop, ratings, action controls, and circular Cast portrait strip](docs/screenshots/title-details.png)

**Instant search — live suggestions right from the header**

![KokoMovie expanded header search showing live suggested titles, posters, ratings, and View results](docs/screenshots/inline-search.png)

**Settings — language, portable library, playback, updates, and privacy controls**

![KokoMovie Settings on the Preferences tab showing Languages, Portable Library, Playback, Application Updates, and Privacy](docs/screenshots/settings.png)

</details>

---

## Getting Started

1. **Download and install** KokoMovie using the buttons above.
2. **Add your free TMDB key** so the catalog loads posters, descriptions, and ratings (one-time setup, takes about 1 minute).
3. **Browse or search**, pick any movie or episode, and press **Watch**.

### Getting your free TMDB key

KokoMovie uses [TMDB](https://www.themoviedb.org/) (a free community movie and TV database) to display catalog details:

1. Create a free account at [themoviedb.org](https://www.themoviedb.org/).
2. Open **[Settings → API](https://www.themoviedb.org/settings/api)** and request a free **Developer** key.
3. Copy your **API Key** or **Read Access Token**.
4. Inside KokoMovie, open **Settings → API Configuration**, paste the key, and click **Validate & Save**. Your key stays stored locally on your device.

---

## Automatic Updates

You only need to install KokoMovie once. After that, it checks for published updates automatically and installs them quietly in the background — the next time you open the app, you'll be on the latest version.

> On Linux, automatic updates apply to the **AppImage** release. `.deb` packages are updated manually when you install a newer release.

---

## FAQ

**Is KokoMovie free?**
Yes. It is free, open-source software with no subscriptions, ads, or paid accounts.

**Where do the streams come from?**
KokoMovie does not host or upload any video files. When you click **Watch**, the app searches public third-party sources and plays the stream inside its built-in player. Availability depends on those external sources.

**Do I need a TMDB key?**
Yes, a free TMDB key is required to load catalog posters, search results, and title info (see the 4 steps above).

**Is my library or watch history uploaded anywhere?**
No. Your watchlist, playback progress, downloads, and preferences remain private on your own computer.

**How do I see release notes or report an issue?**
Open **Help → Documentation** inside KokoMovie anytime (even offline) to read the changelog, or click **Help → Send Feedback…** to submit a bug report or feature request on GitHub. Only an anonymous app tracking ID is attached so KokoMovie can let you know inside the app if your suggestion ships — your watch history and personal data are never sent.

**Why does Windows or Linux show a security warning when opening the installer?**
Current Windows and Linux builds are unsigned open-source installers, so your system may show a standard unknown-publisher prompt. Every official release includes a `SHA256SUMS.txt` file so anyone can verify that their download matches the published build.

---

<a id="for-developers"></a>

<details>
<summary><h2>For Developers</h2></summary>

Architecture, local setup, build commands, verification gates, and release pipeline for contributors and maintainers.

### Overview & v2.2.1 architecture notes

- **Desktop architecture:** Fully local Electron + React application (`client/src/main/` and `client/src/renderer/`). Watchlists, history, preferences, and TMDB cache live in an on-device SQLite database (`better-sqlite3`). External catalog requests run via validated main-process IPC, and third-party streams are resolved inside a sandboxed extraction `BrowserWindow` (`webSecurity: true`, context isolation, strict CSP).
- **v2.2.1 reliability fix:** Shared `resilientLookup` / `resolvePublicAddresses` (`client/src/main/providers/resilient-dns.ts`) is now attached directly to the keep-alive `http.Agent`/`https.Agent` instances and extractor DNS/proxy checks so ISP-filtered streaming CDNs fall back to public DNS (`1.1.1.1`, `8.8.8.8`, `9.9.9.9`) while still rejecting private/reserved addresses (`EACCES`). Child HLS variant probes now preserve non-credential headers (`Referer`, Chrome `User-Agent`) and circular cast portraits use `object-position: 50% 35%`.
- **v2.2.0 startup sequence:** Borderless `4.90s` (`4.908s`) 60fps `yuva420p` VP9 + stereo 48 kHz Opus `intro.webm` (3-note legato orchestral flute progression ending in a 3-tap stereo ping-pong echo + hall IR decay), followed by a `2000ms` minimalist progress bar (`AppLoadingScreen.tsx`, `INTRO_POST_LOADING_MS = 2000`, `INTRO_SAFETY_TIMEOUT_MS = 7600`), click/`Escape`/`Space`/`Enter` skip in both phases, and `prefers-reduced-motion: reduce` support.
- **Tech stack:** Electron 43 (Chromium 150 · Node 24) · React 19 · Vite 8 · TypeScript · SQLite 3 (`better-sqlite3` v13) · TanStack Query v5 · Zustand v5 · Zod v4 · `react-router-dom` v7 · `hls.js` v1.5 · bundled LGPL FFmpeg 8.1.
- **Project docs:** [Current State](docs/current-state.md) · [Architecture](docs/architecture.md) · [Changelog](docs/changelog.md) · [Security Model](docs/SECURITY-MODEL.md) · [Security Audit](docs/security-audit.md) · [Testing & Verification](docs/testing.md) · [Privacy](docs/PRIVACY.md).

### Prerequisites

- **Node.js 22+** and **npm 10+**
- A free [TMDB API key](https://www.themoviedb.org/settings/api)

### Run locally

```bash
git clone https://github.com/Noobiez16/KokoMovie
cd KokoMovie
npm install
npm run dev:client
```

This compiles the main process in watch mode and launches the desktop Electron window. Opening `http://localhost:5173/` directly in a regular browser only serves the renderer without Electron's preload bridge (the page displays desktop guidance instead of mounting privileged IPC flows).

### Project structure

```text
KokoMovie/
├── client/                 # Electron + React desktop client (workspace)
│   └── src/
│       ├── main/           # Node main process: providers, stream-extractor, SQLite, IPC, updater
│       └── renderer/       # React UI (Vite): pages, components, Zustand stores, locales
├── docs/                   # Architecture, changelog, security model/audit, testing, screenshots
└── scripts/                # Production audit policy, GPL/LGPL licence gate, FFmpeg vendor fetcher
```

### Development commands

| Command | Description |
|---|---|
| `npm run dev:client` | Start the Vite renderer + Electron main watcher + desktop window |
| `npm run build` | Build production renderer (`vite build`) and main process (`tsc`) |
| `npm run lint` | Run ESLint across `.ts` and `.tsx` sources |
| `npm run typecheck` | Typecheck renderer, Playwright E2E, and main process |
| `npm test` | Run the deterministic Vitest unit/component test suite |
| `npm run test:e2e --workspace=client` | Run Playwright real-Electron boundary & UI E2E specs |
| `npm run audit:production` | Enforce high/critical zero-vulnerability policy on production deps |
| `npm run check:licenses` | Verify GPL-3.0-or-later compatibility & LGPL FFmpeg provenance (`-- --report` for inventory) |
| `npm run vendor:ffmpeg` | Download and checksum-verify pinned LGPL-3.0 FFmpeg for this host |

### Bundled FFmpeg

FFmpeg is not installed as an npm package. `npm run vendor:ffmpeg` fetches a checksum-pinned **LGPL-3.0** build into `client/vendor/ffmpeg/<platform>-<arch>/` and rejects any GPL-configured binary. The `dist:*` scripts run it automatically; run it manually before using torrent remuxing or MP4 download finalization during local dev.

### Building installers

Linux targets are published separately for **x64/amd64** and **ARM64/aarch64** (`uname -m`: `x86_64` → `x64`, `aarch64` → `arm64`):

```bash
# Linux host architecture (.AppImage + .deb) -> client/release/linux/
sudo apt install build-essential python3 libsecret-1-dev
cd client && npm run dist:linux

# Explicit Linux targets (run on a native host of the matching architecture)
cd client && npm run dist:linux:x64
cd client && npm run dist:linux:arm64

# Windows (.exe) -> client/release/windows/ (run on Windows)
cd client && npm run dist:win

# macOS (.dmg / .zip) -> client/release/mac/ (run on a Mac; ad-hoc signed without Apple notarization)
cd client && npm run dist:mac
cd client && npm run dist:mac:x64
cd client && npm run dist:mac:arm64
```

### Releasing (auto-update pipeline)

Releases are built by GitHub Actions (`.github/workflows/electron-release.yml`) whenever a `v*` tag is pushed (or dispatched manually to validate Linux x64/ARM64 builds without publishing). The pipeline runs `lint`, `typecheck`, `npm test`, `npm run audit:production`, LGPL FFmpeg vendoring, `npm run check:licenses`, production build, Electron fuse verification, and Electron E2E tests, then publishes installers, `SHA256SUMS.txt`, `latest.yml` / `latest-linux*.yml`, and `.blockmap` files to the GitHub Release.

```bash
git tag v2.2.1
git push origin v2.2.1
```

Auto-update checks are configured in `client/src/main/updater.ts` and the `publish:` block of each `client/electron-builder.*.yml`.

### Maintainer feedback notification protocol

To notify a user in-app when a feedback issue submitted via **Help → Send Feedback…** ships, close the GitHub issue with a final comment in this format:

```text
[DONE] Implemented in v2.2.1 (changelog v2.2.1): Brief user-facing explanation of what changed.
```

KokoMovie only polls the public issue comments tied to that installation's anonymous tracking ID and never transmits watch history, library records, or API keys.

</details>

---

## Legal Notice & License

KokoMovie does not host, store, or distribute any video content. All streams are located by loading third-party embed pages in a sandboxed context at your explicit request — equivalent to visiting those pages in your own browser. Use of third-party streaming sites is subject to their terms of service and applicable laws in your jurisdiction. For personal and educational use only.

KokoMovie is free software licensed under **GPL-3.0-or-later** ([`LICENSE`](LICENSE)). It ships an unmodified **LGPL-3.0** FFmpeg binary at `resources/ffmpeg/` alongside its licence text and provenance. Third-party notices are listed in [`THIRD-PARTY-NOTICES.md`](THIRD-PARTY-NOTICES.md). Every release ships `SHA256SUMS.txt` (`sha256sum -c SHA256SUMS.txt`); macOS builds remain manual/build-only until Apple signing and notarization are configured.
