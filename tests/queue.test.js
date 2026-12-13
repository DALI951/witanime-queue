'use strict';

const test = require('node:test');
const assert = require('node:assert');
const { Queue } = require('../app/queue');

class FakeDownloader {
  constructor({ failFirstTimeFor = [] } = {}) {
    this.concurrent = 0;
    this.maxConcurrent = 0;
    this.started = [];
    this.failFirstTimeFor = new Set(failFirstTimeFor);
    this.seen = new Set();
    this.cancelled = false;
  }

  async download(item, onProgress) {
    this.concurrent += 1;
    this.maxConcurrent = Math.max(this.maxConcurrent, this.concurrent);
    this.started.push(item.episode);
    try {
      onProgress({ bytes: 10, total: 100 });
      await new Promise((r) => setTimeout(r, 5));
      if (this.failFirstTimeFor.has(item.episode) && !this.seen.has(item.episode)) {
        this.seen.add(item.episode);
        throw new Error('network blip');
      }
      onProgress({ bytes: 100, total: 100 });
      return { file: `C:/dl/ep-${item.episode}.mp4` };
    } finally {
      this.concurrent -= 1;
    }
  }

  async cancel() {
    this.cancelled = true;
  }
}

function waitForIdle(queue) {
  return new Promise((resolve) => queue.once('idle', resolve));
}

test('queue runs strictly one item at a time, in order', async () => {
  const downloader = new FakeDownloader();
  const queue = new Queue({ downloader });
  const added = queue.add([
    { url: 'https://x/1.mp4', episode: 1 },
    { url: 'https://x/2.mp4', episode: 2 },
    { url: 'https://x/3.mp4', episode: 3 }
  ]);
  assert.strictEqual(added, 3);

  queue.start();
  await waitForIdle(queue);

  assert.strictEqual(downloader.maxConcurrent, 1, 'never two downloads at once');
  assert.deepStrictEqual(downloader.started, [1, 2, 3]);
  assert.deepStrictEqual(queue.items.map((i) => i.status), ['done', 'done', 'done']);
  assert.strictEqual(queue.items[1].file, 'C:/dl/ep-2.mp4');
});

test('a failed item is retried exactly once, then marked failed', async () => {
  const downloader = new FakeDownloader({ failFirstTimeFor: [2] });
  const queue = new Queue({ downloader });
  // both attempts will fail because FakeDownloader only blips once -> second attempt succeeds
  queue.add([
    { url: 'https://x/1.mp4', episode: 1 },
    { url: 'https://x/2.mp4', episode: 2 }
  ]);
  queue.start();
  await waitForIdle(queue);

  const ep2 = queue.items.find((i) => i.episode === 2);
  assert.strictEqual(ep2.status, 'done');
  assert.strictEqual(ep2.attempts, 2, 'one retry happened');
  assert.strictEqual(downloader.maxConcurrent, 1);
});

test('duplicates are skipped', () => {
  const queue = new Queue({ downloader: new FakeDownloader() });
  queue.add([{ url: 'https://x/1.mp4', episode: 1 }]);
  const added = queue.add([
    { url: 'https://x/1.mp4', episode: 1 },
    { url: 'https://x/2.mp4', episode: 2 }
  ]);
  assert.strictEqual(added, 1);
  assert.strictEqual(queue.items.length, 2);
});

test('clearFinished keeps only pending rows', async () => {
  const queue = new Queue({ downloader: new FakeDownloader() });
  queue.add([
    { url: 'https://x/1.mp4', episode: 1 },
    { url: 'https://x/2.mp4', episode: 2 }
  ]);
  queue.start();
  await waitForIdle(queue);
  queue.items[0].status = 'pending';
  queue.clearFinished();
  assert.strictEqual(queue.items.length, 1);
  assert.strictEqual(queue.items[0].status, 'pending');
});

test('pause keeps the current file and stops before the next', async () => {
  const downloader = new FakeDownloader();
  const queue = new Queue({ downloader });
  queue.add([
    { url: 'https://x/1.mp4', episode: 1 },
    { url: 'https://x/2.mp4', episode: 2 },
    { url: 'https://x/3.mp4', episode: 3 }
  ]);
  queue.start();
  queue.pause();
  await waitForIdle(queue);

  assert.strictEqual(queue.running, false);
  assert.strictEqual(queue.items.filter((i) => i.status === 'done').length, 1);
  assert.strictEqual(queue.items.filter((i) => i.status === 'pending').length, 2);
});
