# RULES — Witanime Queue

Two halves, one repo: MV3 browser extension (`extension/`, plain JS, no build step) and an Electron
desktop app (`app/`, CommonJS main + vanilla renderer). They only talk over a local WebSocket on
`127.0.0.1:47610..47615` — never through any remote server.

## Commands

- Install / test / run: `npm ci` → `npm test` → `npm start`
- Extension only: reload `chrome://extensions` (unpacked) — no build step, no bundler, no npm deps
- Pack extension: `npm run build:extension` → `dist-extension\WitanimeQueue-Extension-<ver>.zip`
- Installers: `npm run dist` → `dist\` Setup + Portable `.exe` (electron-builder, `--publish never`)
- Release: bump version, push tag `vX.Y.Z` → `.github/workflows/release.yml` publishes exes + zip + SHA256SUMS

## Conventions

- **Queue semantics are law:** exactly one download at a time; the next item starts only after
  `done`/`failed`; one automatic retry per item. `tests/queue.test.js` asserts this — keep it green.
- **Verification is never "the click fired".** A file is only `done` when it exists, grew, and stopped
  growing at full size (native checks `content-length`; IDM/aria2c poll the file).
- Pure helpers live in `app/lib.js` and are the only place episode-regex / filename / scoring logic
  belongs. `extension/content.js` duplicates the episode regex on purpose (no module imports in a
  content script) — if you change one, change both.
- Ports are probed, never assumed: app tries `47610..47615`, extension discovers via
  `GET /hello`. Don't hard-code a port in either side.
- Vanilla JS only in the renderer/extension: no frameworks, no bundler. CSP in `index.html` forbids
  remote script/style.
- Node/Electron code is CommonJS; `scripts/*.mjs` are ESM. Don't mix inside one folder.
- File edits via Node/editor tools (never PowerShell `Set-Content` — it adds a UTF-8 BOM).

## Do nots

- No secrets, cookies, tokens, or scraped personal data in the repo.- No dependency on a headless browser or Playwright for scraping — the user's own logged-in tab is
  the crawler; that's what keeps it simple and unblocked.
- Don't add a remote server, telemetry, or auto-update phone-home. Local-only by design.
- Don't bypass DRM/paywalls or add host-specific "premium unlock" tricks.

## Environment gotchas (this machine, 2026-12-13)

- `npm install` runs, but **npm blocks lifecycle scripts** here (`allow-scripts` warning) → `electron`'s
  postinstall never downloads its binary, and running `node node_modules/electron/install.js` exits 0
  without extracting. Fix used: `npm install --ignore-scripts`, then unzip the cached
  `%LOCALAPPDATA%\electron\Cache\electron-v33.4.11-win32-x64.zip` into `node_modules\electron\dist`
  and write `path.txt` = `electron.exe`.
- `aria2c` **is installed** on this PC (app reports `backend: "aria2c"`), so that's the active backend.
- `node --test tests/*.test.js` does **not** glob on Node 20 (CI) → list test files explicitly.

## Decisions

- **2026-12-13 — Electron, not Tauri** for the app: no Rust toolchain needed, and it matches the
  existing LyricStage release pipeline (electron-builder NSIS + portable on GitHub Actions).
- **2026-12-13 — native downloader is the default fallback** so the app works on a machine with no
  IDM and no aria2: `fetch` stream → `.part` → verify size → rename.
- **2026-12-13 — extension drives navigation, app owns downloading.** Splitting any other way means
  either the service worker holds file bytes (impossible) or the app tries to render JS pages (no).
