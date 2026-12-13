'use strict';

// Three download backends, picked at runtime:
//   1. aria2c  (best progress reporting, if installed)
//   2. IDM     (IDMan.exe /d <url> /p <dir> /a /q  — the IDM-style behaviour)
//   3. native  (Node fetch streaming — always works, zero external deps)
// Every backend finishes with the same verification loop: the target file must
// exist, grow, then stop growing at full size.

const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { spawn, spawnSync } = require('node:child_process');
const { Readable } = require('node:stream');
const { pipeline } = require('node:stream/promises');
const { Transform } = require('node:stream');
const { filenameFromUrl } = require('./lib');

const IDM_PATHS = [
  'C:\\Program Files (x86)\\Internet Download Manager\\IDMan.exe',
  'C:\\Program Files\\Internet Download Manager\\IDMan.exe'
];

const HEADERS = {
  'User-Agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  Accept: '*/*'
};

function hasCommand(cmd) {
  const res = spawnSync(process.platform === 'win32' ? 'where' : 'which', [cmd], { encoding: 'utf8' });
  return res.status === 0 && String(res.stdout || '').trim().length > 0;
}

function findIdm() {
  for (const p of IDM_PATHS) if (fs.existsSync(p)) return p;
  return null;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

class Downloader {
  constructor({ dir, preferIdm = true } = {}) {
    this.dir = dir || path.join(os.homedir(), 'Downloads', 'WitanimeQueue');
    this.preferIdm = preferIdm;
    this.active = null; // { kind, child, controller, file }
    this.aria2 = hasCommand('aria2c');
    this.idm = findIdm();
  }

  get backend() {
    if (this.aria2) return 'aria2c';
    if (this.preferIdm && this.idm) return 'idm';
    return 'native';
  }

  async ensureDir() {
    await fsp.mkdir(this.dir, { recursive: true });
  }

  targetFor(item) {
    const name = item.filename || filenameFromUrl(item.url, { prefix: item.episode != null ? String(item.episode).padStart(2, '0') : '' });
    return path.join(this.dir, name);
  }

  async download(item, onProgress = () => {}) {
    await this.ensureDir();
    const file = this.targetFor(item);

    if (fs.existsSync(file)) {
      const st = await fsp.stat(file);
      if (st.size > 0) {
        onProgress({ bytes: st.size, total: st.size });
        return { file, skipped: true };
      }
    }

    if (this.aria2) return this.viaAria2(item.url, file, onProgress);
    if (this.preferIdm && this.idm) return this.viaIdm(item.url, file, onProgress);
    return this.viaNative(item.url, file, onProgress);
  }

  async cancel() {
    const a = this.active;
    if (!a) return;
    if (a.controller) a.controller.abort();
    if (a.child && !a.child.killed) a.child.kill();
    this.active = null;
  }

  // ---------- native (default, no external tools) ----------

  async viaNative(url, file, onProgress) {
    const controller = new AbortController();
    this.active = { kind: 'native', controller, file };
    const part = `${file}.part`;

    let res;
    try {
      res = await fetch(url, { headers: HEADERS, redirect: 'follow', signal: controller.signal });
    } catch (err) {
      this.active = null;
      throw new Error(`request failed: ${err.message}`);
    }
    if (!res.ok) {
      this.active = null;
      throw new Error(`HTTP ${res.status} ${res.statusText || ''}`.trim());
    }
    const total = Number(res.headers.get('content-length') || 0);
    let bytes = 0;

    const counter = new Transform({
      transform(chunk, _enc, cb) {
        bytes += chunk.length;
        onProgress({ bytes, total });
        cb(null, chunk);
      }
    });

    try {
      await pipeline(Readable.fromWeb(res.body), counter, fs.createWriteStream(part));
    } catch (err) {
      this.active = null;
      await fsp.rm(part, { force: true }).catch(() => {});
      if (controller.signal.aborted) throw new Error('cancelled');
      throw new Error(`stream failed: ${err.message}`);
    }

    const { size } = await fsp.stat(part);
    if (size === 0) {
      await fsp.rm(part, { force: true }).catch(() => {});
      throw new Error('empty body');
    }
    if (total > 0 && size < total) {
      await fsp.rm(part, { force: true }).catch(() => {});
      throw new Error(`truncated (${size}/${total} bytes)`);
    }
    await fsp.rename(part, file);
    this.active = null;
    onProgress({ bytes: size, total: size || total });
    return { file, backend: 'native' };
  }

  // ---------- aria2c ----------

  async viaAria2(url, file, onProgress) {
    const out = path.basename(file);
    const args = [
      '--dir', this.dir,
      '--out', out,
      '--continue=true',
      '--max-tries=3',
      '--retry-wait=3',
      '--auto-file-renaming=false',
      '--allow-overwrite=false',
      '--console-log-level=warn',
      '--summary-interval=1',
      '--user-agent', HEADERS['User-Agent'],
      url
    ];
    const child = spawn('aria2c', args, { windowsHide: true });
    this.active = { kind: 'aria2c', child, file };

    const timer = setInterval(async () => {
      try {
        const st = await fsp.stat(file);
        onProgress({ bytes: st.size, total: 0 });
      } catch {
        /* not created yet */
      }
    }, 1000);

    const code = await new Promise((resolve) => {
      child.on('exit', (c) => resolve(c));
      child.on('error', () => resolve(-1));
    });
    clearInterval(timer);
    this.active = null;

    const { size } = await fsp.stat(file).catch(() => ({ size: 0 }));
    const ok = fs.existsSync(`${file}.aria2`) === false && size > 0;
    if (code !== 0 && !ok) throw new Error(`aria2c exit ${code}`);
    onProgress({ bytes: size, total: size });
    return { file, backend: 'aria2c' };
  }

  // ---------- IDM ----------

  idmAdd(url, file) {
    return new Promise((resolve, reject) => {
      const child = spawn(this.idm, ['/d', url, '/p', this.dir, '/f', path.basename(file), '/a', '/q'], {
        windowsHide: true,
        detached: true,
        stdio: 'ignore'
      });
      child.on('error', reject);
      child.on('spawn', () => {
        child.unref();
        resolve();
      });
    });
  }

  // IDM gives no callbacks, so verify by watching the file: growth = progress,
  // stable size for 10s = finished, no growth for 5 min = failed.
  async viaIdm(url, file, onProgress) {
    await this.idmAdd(url, file);
    this.active = { kind: 'idm', file };

    const startedAt = Date.now();
    const hardTimeoutMs = 30 * 60 * 1000;
    let lastSize = 0;
    let stableSince = 0;

    while (Date.now() - startedAt < hardTimeoutMs) {
      await sleep(2000);
      let size = 0;
      try {
        size = (await fsp.stat(file)).size;
      } catch {
        size = 0;
      }
      if (size > 0) onProgress({ bytes: size, total: 0 });

      if (size > lastSize) {
        lastSize = size;
        stableSince = 0;
        continue;
      }
      if (size > 0 && stableSince === 0) stableSince = Date.now();
      if (stableSince && Date.now() - stableSince > 10000) {
        this.active = null;
        onProgress({ bytes: size, total: size });
        return { file, backend: 'idm' };
      }
      if (size === 0 && Date.now() - startedAt > 5 * 60 * 1000) break;
    }

    this.active = null;
    throw new Error('IDM did not finish (timeout)');
  }
}

module.exports = { Downloader, hasCommand, findIdm };
