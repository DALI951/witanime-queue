'use strict';

const $ = (id) => document.getElementById(id);
const rowsEl = $('rows');
const emptyEl = $('empty');
const logEl = $('log');
const metaEl = $('meta');
const dotEl = $('dot');
const portEl = $('port');

let state = { running: false, paused: false, items: [] };
let info = null;

function bytes(n) {
  if (!Number.isFinite(n) || n <= 0) return '0 B';
  const u = ['B', 'KB', 'MB', 'GB', 'TB'];
  let i = 0;
  let v = n;
  while (v >= 1024 && i < u.length - 1) { v /= 1024; i += 1; }
  return `${v.toFixed(v >= 10 || i === 0 ? 0 : 1)} ${u[i]}`;
}

function speed(n) {
  return n > 0 ? `${bytes(n)}/s` : '';
}

function appendLog(line) {
  const t = new Date().toLocaleTimeString([], { hour12: false });
  logEl.textContent += `[${t}] ${line}\n`;
  if (logEl.textContent.length > 60000) logEl.textContent = logEl.textContent.slice(-40000);
  logEl.scrollTop = logEl.scrollHeight;
}

function render() {
  const items = state.items || [];
  emptyEl.style.display = items.length ? 'none' : 'block';
  dotEl.className = 'dot ' + (state.running && !state.paused ? 'live' : items.length ? 'idle' : '');

  $('btnStart').disabled = state.running && !state.paused;
  $('btnPause').disabled = !state.running || state.paused;

  rowsEl.textContent = '';
  for (const it of items) {
    const row = document.createElement('div');
    row.className = 'row';

    const ep = document.createElement('span');
    ep.className = 'c-ep';
    ep.textContent = it.episode ?? '—';

    const name = document.createElement('span');
    name.className = 'c-name';
    name.title = it.url + (it.file ? `\n→ ${it.file}` : '');
    name.textContent = it.title || it.url;
    if (it.status === 'failed' && it.error) {
      const err = document.createElement('span');
      err.className = 'state failed';
      err.textContent = ` ${it.error}`;
      name.appendChild(err);
    }

    const bar = document.createElement('span');
    bar.className = 'c-bar';
    const track = document.createElement('div');
    track.className = 'track';
    const fill = document.createElement('div');
    fill.className = 'fill' + (it.status === 'done' ? ' done' : it.status === 'failed' ? ' failed' : '');
    const pct = it.total > 0 ? Math.min(100, Math.round((it.bytes / it.total) * 100)) : it.status === 'done' ? 100 : 0;
    fill.style.width = `${pct}%`;
    track.appendChild(fill);
    const label = document.createElement('div');
    label.className = 'pct';
    label.textContent = it.status === 'done' ? 'done' : it.status === 'failed' ? 'failed' : `${pct}% ${speed(it.speed)}`.trim();
    bar.append(track, label);

    const size = document.createElement('span');
    size.className = 'c-size';
    size.textContent = it.total > 0 ? bytes(it.total) : it.bytes > 0 ? bytes(it.bytes) : '—';

    const act = document.createElement('span');
    act.className = 'c-act';
    if (it.status === 'failed') {
      const b = document.createElement('button');
      b.className = 'mini';
      b.textContent = 'Retry';
      b.onclick = () => window.wq.retry(it.id);
      act.appendChild(b);
    }

    row.append(ep, name, bar, size, act);
    rowsEl.appendChild(row);
  }
}

async function refresh() {
  state = await window.wq.snapshot();
  render();
}

$('btnStart').onclick = () => window.wq.start();
$('btnPause').onclick = () => window.wq.pause();
$('btnClear').onclick = () => window.wq.clear();
$('btnFolder').onclick = async () => {
  const dir = await window.wq.chooseFolder();
  if (dir) {
    appendLog(`download folder -> ${dir}`);
    await loadInfo();
  }
};

$('btnAdd').onclick = addManual;
$('manualUrl').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') addManual();
});

async function addManual() {
  const url = $('manualUrl').value.trim();
  if (!url) return;
  const epRaw = $('manualEp').value.trim();
  const added = await window.wq.add([
    { url, episode: epRaw === '' ? null : Number(epRaw), title: null }
  ]);
  $('manualUrl').value = '';
  $('manualEp').value = '';
  if (!added) appendLog('duplicate skipped');
  await refresh();
}

async function loadInfo() {
  info = await window.wq.info();
  const backend = info.backend === 'native' ? 'native downloader' : info.backend;
  metaEl.textContent = `${backend} · ${info.dir}`;
  portEl.textContent = `ws 127.0.0.1:${info.port}`;
}

window.wq.onState((s) => {
  state = s;
  render();
});
window.wq.onLog(appendLog);

(async () => {
  await loadInfo();
  await refresh();
  appendLog('ready — extension talks to this app on the port shown bottom-right');
})();
