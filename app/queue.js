'use strict';

// Sequential queue: exactly one item downloads at a time.
// A new item only starts after the previous one reports done/failed.
// State is persisted so the queue survives an app restart.

const fs = require('node:fs');
const path = require('node:path');
const { EventEmitter } = require('node:events');
const { filenameFromUrl, sanitizeFilename } = require('./lib');

const STATUS = {
  PENDING: 'pending',
  RUNNING: 'running',
  DONE: 'done',
  FAILED: 'failed'
};

class Queue extends EventEmitter {
  constructor({ downloader, stateFile }) {
    super();
    this.downloader = downloader;
    this.stateFile = stateFile;
    this.items = [];
    this.running = false;
    this.paused = false;
    this.stopped = false;
    this.currentId = null;
    this.load();
  }

  load() {
    if (!this.stateFile) return;
    try {
      const raw = JSON.parse(fs.readFileSync(this.stateFile, 'utf8'));
      if (Array.isArray(raw.items)) {
        this.items = raw.items
          // anything that was mid-flight when the app died goes back to pending
          .map((it) => ({ ...it, status: it.status === STATUS.RUNNING ? STATUS.PENDING : it.status, bytes: 0, speed: 0 }));
      }
    } catch {
      /* first run / corrupt state -> start empty */
    }
  }

  save() {
    if (!this.stateFile) return;
    try {
      fs.mkdirSync(path.dirname(this.stateFile), { recursive: true });
      fs.writeFileSync(this.stateFile, JSON.stringify({ items: this.items }, null, 2), 'utf8');
    } catch (err) {
      this.emit('log', `state save failed: ${err.message}`);
    }
  }

  snapshot() {
    return {
      running: this.running,
      paused: this.paused,
      currentId: this.currentId,
      items: this.items.map((it) => ({
        id: it.id,
        url: it.url,
        episode: it.episode,
        title: it.title,
        status: it.status,
        bytes: it.bytes || 0,
        total: it.total || 0,
        speed: it.speed || 0,
        file: it.file || null,
        error: it.error || null,
        attempts: it.attempts || 0
      }))
    };
  }

  emitState() {
    this.emit('state', this.snapshot());
  }

  add(items) {
    let added = 0;
    for (const raw of items || []) {
      if (!raw || !raw.url) continue;
      const episode = Number.isFinite(raw.episode) ? raw.episode : null;
      const url = String(raw.url);
      const dup = this.items.some(
        (it) => it.url === url || (episode !== null && it.episode === episode && it.status !== STATUS.FAILED)
      );
      if (dup) continue;
      this.items.push({
        id: `${Date.now()}-${this.items.length}-${Math.random().toString(36).slice(2, 7)}`,
        url,
        episode,
        title: sanitizeFilename(raw.title || (episode !== null ? `Episode ${episode}` : filenameFromUrl(url)), 'Episode'),
        filename: raw.filename ? sanitizeFilename(raw.filename) : null,
        status: STATUS.PENDING,
        bytes: 0,
        total: 0,
        speed: 0,
        file: null,
        error: null,
        attempts: 0
      });
      added += 1;
    }
    if (added) {
      this.save();
      this.emitState();
    }
    return added;
  }

  retry(id) {
    const it = this.items.find((x) => x.id === id);
    if (!it) return false;
    it.status = STATUS.PENDING;
    it.error = null;
    it.bytes = 0;
    it.speed = 0;
    it.attempts = 0;
    this.save();
    this.emitState();
    if (!this.running) this.start();
    return true;
  }

  clearFinished() {
    this.items = this.items.filter((it) => it.status !== STATUS.DONE && it.status !== STATUS.FAILED);
    this.save();
    this.emitState();
  }

  start() {
    if (this.running) return;
    this.running = true;
    this.paused = false;
    this.stopped = false;
    this.emitState();
    this.pump().catch((err) => {
      this.running = false;
      this.emit('log', `queue crashed: ${err.message}`);
      this.emitState();
    });
  }

  pause() {
    this.paused = true;
    this.emitState();
  }

  resume() {
    this.paused = false;
    this.emitState();
    if (!this.running) this.start();
  }

  async stop() {
    this.stopped = true;
    if (this.downloader && typeof this.downloader.cancel === 'function') {
      try {
        await this.downloader.cancel();
      } catch {
        /* ignore */
      }
    }
  }

  nextPending() {
    return this.items.find((it) => it.status === STATUS.PENDING) || null;
  }

  async pump() {
    while (!this.stopped) {
      if (this.paused) {
        this.running = false;
        this.currentId = null;
        this.save();
        this.emitState();
        this.emit('idle');
        return;
      }
      const item = this.nextPending();
      if (!item) break;

      this.currentId = item.id;
      item.status = STATUS.RUNNING;
      item.attempts = (item.attempts || 0) + 1;
      item.startedAt = Date.now();
      this.save();
      this.emitState();
      this.emit('log', `start ep ${item.episode ?? '?'} (attempt ${item.attempts}) ${item.url}`);

      let lastBytes = 0;
      let lastTick = Date.now();

      try {
        const result = await this.downloader.download(item, (progress) => {
          if (typeof progress.bytes === 'number') item.bytes = progress.bytes;
          if (typeof progress.total === 'number' && progress.total > 0) item.total = progress.total;
          const now = Date.now();
          if (now - lastTick >= 500) {
            item.speed = Math.round(((item.bytes - lastBytes) * 1000) / (now - lastTick));
            lastBytes = item.bytes;
            lastTick = now;
            this.emitState();
          }
        });

        item.status = STATUS.DONE;
        item.file = result && result.file ? result.file : item.file;
        item.speed = 0;
        if (!item.total && item.bytes) item.total = item.bytes;
        this.emit('log', `done ep ${item.episode ?? '?'} -> ${item.file}`);
        this.emit('done', { id: item.id, episode: item.episode, file: item.file });
      } catch (err) {
        const message = err && err.message ? err.message : String(err);
        if (/cancelled|aborted/i.test(message)) {
          item.status = STATUS.PENDING;
          item.bytes = 0;
          item.speed = 0;
          this.emit('log', `cancelled ep ${item.episode ?? '?'}`);
        } else if (item.attempts < 2) {
          // one automatic retry, exactly like the spec
          item.status = STATUS.PENDING;
          item.bytes = 0;
          item.speed = 0;
          item.error = message;
          this.emit('log', `retry ep ${item.episode ?? '?'}: ${message}`);
        } else {
          item.status = STATUS.FAILED;
          item.error = message;
          item.speed = 0;
          this.emit('log', `failed ep ${item.episode ?? '?'}: ${message}`);
          this.emit('failed', { id: item.id, episode: item.episode, error: message });
        }
      }

      this.currentId = null;
      this.save();
      this.emitState();
    }

    this.running = false;
    this.save();
    this.emitState();
    this.emit('idle');
  }
}

module.exports = { Queue, STATUS };
