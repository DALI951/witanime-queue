# HANDOFF

State as of 2026-12-13.

**Repo:** https://github.com/DALI951/witanime-queue (public, `main`, pushed + `build` workflow running).
**Release:** https://github.com/DALI951/witanime-queue/releases/tag/v1.0.0 — Setup 77.9 MB, Portable 77.7 MB, extension zip, SHA256SUMS (CI green, 2026-12-13).

## Done

- Repo scaffolded end-to-end, all files filled with working code (no placeholders):
  - `extension/` — MV3 manifest, `content.js` (episode scrape + media/ page collection),
    `background.js` (port discovery, WS client, sequential batch loop, retry-free per-item,
    progress persisted in `chrome.storage.local`), `popup.html/js` (scan → range → queue, live log).
  - `app/` — `main.js` (single-instance, HTTP `/hello` + WS server on 47610..47615, IPC),
    `queue.js` (strict sequential queue, 1 retry, persistence, pause/resume/clear),
    `downloader.js` (aria2c → IDM → native backends, all with a file-growth verification loop),
    `preload.js`, `renderer/` (dark queue UI: rows, progress, speed, retry, folder picker, log).
  - `tests/` — `lib.test.js` (range/regex/filename/scoring), `queue.test.js` (concurrency == 1,
    in-order, single retry, duplicate skip, pause) via `node --test`.
  - `.github/workflows/build.yml` + `release.yml` (windows-latest: npm ci → test → pack extension →
    electron-builder → artifacts / GitHub Release with SHA256SUMS).
  - `scripts/pack-extension.mjs` (zip with no npm deps), `installer/setup.iss` (optional Inno wrapper),
    `README.md`, `RULES.md`, `AGENTS.md`, `.gitignore`.

## In progress / unverified

- `npm test` = 13/13 green locally and in CI; app smoke-tested: `npm start` equivalent launched, `GET /hello`
  returned `{"app":"witanime-queue","port":47610,"backend":"aria2c","dir":"...Downloads\\WitanimeQueue"}`.
- Extension never loaded in a real Chrome yet, so the witanime/blkom selectors are **UNVERIFIED**
  against live markup. Expect one round of selector tuning on the real series page.
- The actual download of a real episode file (Ragna Crimson ep 8) is unproven end-to-end.

## Next step

1. `npm ci && npm test` (must be green before anything else).
2. `npm start`, load `extension/` unpacked, open a witanime series page, **From 8 / To empty**,
   **Queue batch**, watch the first episode resolve + download.
3. If scraping misses: open DevTools on the episode page, check what the download anchor looks like,
   extend the `HOST_PAGE`/`direct` patterns in `extension/content.js` (and mirror the episode regex
   change in `app/lib.js`).

## Blocked

Nothing.

## Environment

Node 20+, Windows 10 LTSC, PowerShell 5.1. Electron 33, electron-builder 25, `ws` 8. Optional external:
aria2c and/or IDM (both auto-detected).

## Watch-outs

- Extension service worker can be killed by Chrome during long idle gaps; the app still finishes
  whatever was already queued (queue state is persisted in `%APPDATA%\Witanime Queue\queue-state.json`).
- Never commit `node_modules/`, `dist*/`, or `queue-state.json` (already gitignored).
- IDM has no completion callback — verification is file-growth polling, so a stalled IDM job times out
  after 30 min rather than hanging forever.
