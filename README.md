# Witanime Queue

An **IDM-style batch downloader for Witanime / Blkom**: a browser extension that scrapes the episode
list and finds the download link, plus a native desktop app that owns the queue and the disk —
**one episode at a time**, with retry, progress, and a real "is it finished?" check.

```
[content script] --scrape eps--> [service worker] --ws--> [desktop queue] --spawn--> IDM / aria2c / native
       ^                                                          |
       +--------------- "started / done / failed" <----------------+
```

- **Extension = eyes and hands.** Only the page knows the episode list and where the file link is.
- **App = queue and disk.** Survives page navigations and browser restarts; schedules strictly one file
  at a time; verifies the file actually finished growing before it starts the next.

They talk over `ws://127.0.0.1:47610` (`47611…47615` if taken). The app exposes
`GET http://127.0.0.1:<port>/hello` so the extension can discover the port by itself.

---

## Quick start (no build needed)

1. **Node 20+**, then in this folder:
   ```powershell
   npm ci
   npm start
   ```
   The app window opens. Bottom-right shows the port the extension will use.
2. **Load the extension**: `chrome://extensions` → *Developer mode* → *Load unpacked* → pick the
   `extension\` folder.
3. Open the series page on **witanime** (or **blkom**) that lists the episodes.
4. Click the extension icon → **Scan page** → set `From` (leave `To` empty for "until the last one")
   → **Queue batch**.
5. Watch the app download them in order. Status also shows in the popup log.

You can close the popup; keep the browser open. Closing the browser stops the orchestration
(the app keeps whatever is already queued).

### The Ragna Crimson test case

Series page → **From = 8**, **To = empty** → **Queue batch**.
Episode 8 is scraped, opened, its file link resolved, handed to the queue, downloaded, verified,
and only then does episode 9 start. Same for 10, 11, … to the last one.

---

## Download backends (picked automatically)

| Backend | When | Notes |
|---|---|---|
| **aria2c** | `aria2c` on PATH | best progress reporting, resumable (`--continue`) |
| **IDM** | `IDMan.exe` found | `IDMan.exe /d <url> /p <dir> /f <name> /a /q`; completion verified by watching file growth |
| **native** | always available | Node `fetch` stream → `.part` → rename; prints bytes/s, checks `content-length` |

Force one with the app's folder button / `settings.json` (`preferIdm`), or just install aria2 —
zero config.

Files land in `%USERPROFILE%\Downloads\WitanimeQueue\` (change with the **Folder** button).
Names come from the URL, prefixed with the episode number when there isn't one.

---

## Build installers + extension zip

```powershell
npm run build:extension     # -> dist-extension\WitanimeQueue-Extension-<ver>.zip
npm run dist                # -> dist\WitanimeQueue-Setup-<ver>.exe + Portable exe
```

CI does the same on GitHub:

- `.github/workflows/build.yml` — tests + artifacts on every push/PR.
- `.github/workflows/release.yml` — push tag `v1.0.0` → builds Setup `.exe`, Portable `.exe`,
  extension `.zip`, `SHA256SUMS.txt`, and publishes the GitHub Release.

Release flow:

```powershell
npm version patch --no-git-tag-version   # bump package.json (+ sync extension/manifest.json)
git add -A; git commit -m "v1.0.1"; git tag v1.0.1; git push --tags
```

`installer\setup.iss` is an optional Inno Setup wrapper around the portable exe — electron-builder's
NSIS target is the default and needs nothing.

## Tests

```powershell
npm test    # node --test: range picking, filename derivation, link scoring, queue concurrency/retry
```

The queue tests are the important ones: they fake the downloader and assert
**maxConcurrent === 1**, in-order execution, and exactly one retry before `failed`.

---

## Limits (read this)

- **Personal use only.** You are downloading files you'd otherwise fetch by hand; this only automates
  the clicking. Respect the sites' terms and your local law.
- **No DRM, no paywall, no premium bypass.** It reads what the page already renders for you and does
  not touch embed hosts that hide the file behind their own players (those links open as pages, not
  media; the extension hops into up to 2 download pages, then reports `no downloadable link found`).
- **Site markup changes break scrapers.** Selectors in `extension/content.js` are pattern-based
  (episode regex + `<video>/<source>` + download anchors), not hard-coded CSS, which survives most
  redesigns — but not all.
- **Chrome may sleep the service worker** during long idle gaps. The loop is kept busy by tab
  navigation and WS traffic; if a batch dies mid-way, the app still finishes what it already queued.
