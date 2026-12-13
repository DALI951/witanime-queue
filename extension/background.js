/* global chrome */
// The orchestrator: lives between the page (content script) and the native app (WebSocket).
// It walks the batch ONE episode at a time: navigate -> collect -> hand URL to app -> wait for done.

const APP_PORTS = [47610, 47611, 47612, 47613, 47614, 47615];
const NAP = (ms) => new Promise((r) => setTimeout(r, ms));

let ws = null;
let appInfo = null;
let connecting = null;
let listener = null; // current waiter for app events
let stopRequested = false;

/* ---------------- app link ---------------- */

async function discoverApp() {
  if (appInfo) return appInfo;
  for (const port of APP_PORTS) {
    try {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 700);
      const res = await fetch(`http://127.0.0.1:${port}/hello`, { signal: ctrl.signal, cache: 'no-store' });
      clearTimeout(timer);
      if (!res.ok) continue;
      const json = await res.json();
      if (json && json.app === 'witanime-queue') {
        appInfo = { port, ...json };
        return appInfo;
      }
    } catch {
      /* port closed */
    }
  }
  return null;
}

async function connect() {
  if (ws && ws.readyState === 1) return ws;
  if (connecting) return connecting;

  connecting = (async () => {
    const info = await discoverApp();
    if (!info) {
      connecting = null;
      throw new Error('desktop app not running (start Witanime Queue)');
    }
    return new Promise((resolve, reject) => {
      const socket = new WebSocket(`ws://127.0.0.1:${info.port}`);
      const fail = (e) => {
        connecting = null;
        reject(new Error(`ws failed: ${e && e.message ? e.message : 'closed'}`));
      };
      const timer = setTimeout(() => fail(new Error('ws timeout')), 4000);
      socket.onopen = () => {
        clearTimeout(timer);
        ws = socket;
        connecting = null;
        resolve(socket);
      };
      socket.onerror = fail;
      socket.onclose = () => {
        if (ws === socket) ws = null;
        appInfo = null;
      };
      socket.onmessage = (ev) => {
        let msg;
        try {
          msg = JSON.parse(ev.data);
        } catch {
          return;
        }
        if (listener) listener(msg);
      };
    });
  })();

  return connecting;
}

function once(eventName, predicate = () => true, timeoutMs = 30000) {
  return new Promise((resolve, reject) => {
    const prev = listener;
    const timer = setTimeout(() => {
      listener = prev;
      reject(new Error(`timeout waiting for ${eventName}`));
    }, timeoutMs);
    listener = (msg) => {
      if (prev) prev(msg);
      if (msg.event === eventName && predicate(msg)) {
        clearTimeout(timer);
        listener = prev;
        resolve(msg);
      }
    };
  });
}

async function sendApp(payload, expectEvent, timeoutMs = 15000) {
  const socket = await connect();
  const wait = expectEvent ? once(expectEvent, () => true, timeoutMs) : Promise.resolve(null);
  socket.send(JSON.stringify(payload));
  return wait;
}

/* ---------------- batch state ---------------- */

async function getBatch() {
  const { batch } = await chrome.storage.local.get('batch');
  return batch || { running: false, index: -1, items: [], logs: [] };
}

async function setBatch(batch) {
  batch.logs = (batch.logs || []).slice(-120);
  await chrome.storage.local.set({ batch });
}

async function log(line) {
  const batch = await getBatch();
  batch.logs = batch.logs || [];
  batch.logs.push(`${new Date().toLocaleTimeString([], { hour12: false })} ${line}`);
  await setBatch(batch);
}

/* ---------------- page helpers ---------------- */

function waitForLoad(tabId, timeoutMs = 35000) {
  return new Promise((resolve) => {
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      chrome.tabs.onUpdated.removeListener(onUpdated);
      clearTimeout(timer);
      resolve(true);
    };
    const onUpdated = (id, info) => {
      if (id === tabId && info.status === 'complete') finish();
    };
    const timer = setTimeout(finish, timeoutMs);
    chrome.tabs.onUpdated.addListener(onUpdated);
    chrome.tabs.get(tabId).then((tab) => {
      if (tab && tab.status === 'complete') finish();
    }).catch(() => {});
  });
}

async function ask(tabId, type, payload = {}) {
  try {
    return await chrome.tabs.sendMessage(tabId, { type, ...payload });
  } catch {
    // content script not injected yet (fresh navigation) -> inject on demand
    try {
      await chrome.scripting.executeScript({ target: { tabId }, files: ['content.js'] });
      await NAP(300);
      return await chrome.tabs.sendMessage(tabId, { type, ...payload });
    } catch (err) {
      return { ok: false, error: String(err && err.message ? err.message : err) };
    }
  }
}

const DIRECT = /\.(mp4|mkv|webm|m4v|mov|avi|flv|ts|mp3|m4a)(?:[?#].*)?$/i;

function scoreLink(url) {
  let score = 0;
  if (DIRECT.test(String(url).split('?')[0])) score += 50;
  if (/\.(mp4|mkv)(?:[?#]|$)/i.test(url)) score += 20;
  if (/(download|dl)\d?\./i.test(url)) score += 10;
  if (/(mega|mediafire|drive\.google|pixeldrain|gofile|terabox|1fichier)/i.test(url)) score += 5;
  if (/(ads?|banner|analytics|telegram|facebook|twitter|doubleclick)/i.test(url)) score -= 40;
  return score;
}

function bestLink(candidates) {
  const list = (candidates || []).filter(Boolean)
    .map((u) => ({ u, s: scoreLink(u) }))
    .filter((x) => x.s > -40);
  if (!list.length) return null;
  list.sort((a, b) => b.s - a.s);
  return list[0].u;
}

async function collectFrom(tabId) {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const res = await ask(tabId, 'COLLECT_MEDIA');
    if (res && res.ok && res.media && res.media.length) return res;
    await NAP(1200 + attempt * 800);
  }
  const last = await ask(tabId, 'COLLECT_MEDIA');
  return last && last.ok ? last : { media: [], pages: [], title: null };
}

/* ---------------- the batch loop ---------------- */

async function runBatch(tabId, items) {
  const batch = await getBatch();
  batch.running = true;
  batch.items = items.map((it) => ({ ...it, status: 'pending' }));
  batch.index = 0;
  stopRequested = false;
  await setBatch(batch);
  await log(`batch start: ${items.length} episode(s)`);

  for (let i = 0; i < batch.items.length; i += 1) {
    if (stopRequested) break;

    const current = (await getBatch());
    if (!current.running) break;
    const item = current.items[i];
    item.status = 'working';
    item.startedAt = Date.now();
    current.index = i;
    await setBatch(current);
    await log(`ep ${item.n}: open ${item.url}`);

    try {
      await chrome.tabs.update(tabId, { url: item.url, active: false });
      await waitForLoad(tabId);
      await NAP(900);

      let collected = await collectFrom(tabId);
      let url = bestLink(collected.media);

      // hop into up to 2 download pages looking for the real file link
      for (let hop = 0; !url && hop < 2 && collected.pages && collected.pages.length; hop += 1) {
        const page = collected.pages[hop];
        await log(`ep ${item.n}: follow download page ${page}`);
        await chrome.tabs.update(tabId, { url: page });
        await waitForLoad(tabId);
        await NAP(900);
        collected = await collectFrom(tabId);
        url = bestLink(collected.media);
      }

      if (!url) throw new Error('no downloadable link found on page');

      const live = await getBatch();
      live.items[i].resolved = url;
      live.items[i].title = (collected && collected.title) || live.items[i].title;
      await setBatch(live);
      await log(`ep ${item.n}: ${url.slice(0, 120)}`);

      const wait = once('done', (m) => Number(m.episode) === Number(item.n), 40 * 60 * 1000);
      const fail = once('failed', (m) => Number(m.episode) === Number(item.n), 40 * 60 * 1000);
      const ack = await sendApp(
        { cmd: 'enqueue', items: [{ url, episode: item.n, title: live.items[i].title }] },
        'enqueued',
        10000
      );
      if (!ack || !ack.count) await log(`ep ${item.n}: app said duplicate/none added`);

      const outcome = await Promise.race([wait.then((m) => ({ ok: true, m })), fail.then((m) => ({ ok: false, m }))]);
      const done = await getBatch();
      done.items[i].status = outcome.ok ? 'done' : 'failed';
      done.items[i].file = outcome.m && outcome.m.file;
      done.items[i].error = outcome.ok ? null : outcome.m && outcome.m.error;
      await setBatch(done);
      await log(outcome.ok ? `ep ${item.n}: done` : `ep ${item.n}: FAILED ${done.items[i].error || ''}`);
    } catch (err) {
      const failed = await getBatch();
      failed.items[i].status = 'failed';
      failed.items[i].error = String(err && err.message ? err.message : err);
      await setBatch(failed);
      await log(`ep ${item.n}: FAILED ${failed.items[i].error}`);
    }

    await NAP(800);
  }

  const final = await getBatch();
  final.running = false;
  await setBatch(final);
  const okCount = final.items.filter((x) => x.status === 'done').length;
  await log(`batch finished: ${okCount}/${final.items.length} downloaded`);
}

/* ---------------- messages ---------------- */

chrome.runtime.onMessage.addListener((msg, _sender, reply) => {
  (async () => {
    if (msg && msg.type === 'START_BATCH') {
      if (!msg.items || !msg.items.length) return reply({ ok: false, error: 'empty batch' });
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      if (!tab || !tab.id) return reply({ ok: false, error: 'no active tab' });
      try {
        await connect();
      } catch (err) {
        return reply({ ok: false, error: String(err.message || err) });
      }
      runBatch(tab.id, msg.items).catch((err) => log(`batch crashed: ${err.message}`));
      return reply({ ok: true, count: msg.items.length });
    }

    if (msg && msg.type === 'STOP_BATCH') {
      stopRequested = true;
      const batch = await getBatch();
      batch.running = false;
      await setBatch(batch);
      return reply({ ok: true });
    }

    if (msg && msg.type === 'BATCH_STATUS') {
      const batch = await getBatch();
      const info = appInfo || (await discoverApp());
      return reply({ ok: true, batch, app: info ? { port: info.port, backend: info.backend, dir: info.dir } : null });
    }

    if (msg && msg.type === 'APP_INFO') {
      const info = await discoverApp();
      return reply({ ok: !!info, app: info });
    }

    return reply({ ok: false, error: 'unknown message' });
  })();
  return true;
});

chrome.runtime.onInstalled.addListener(() => {
  discoverApp().catch(() => {});
});
