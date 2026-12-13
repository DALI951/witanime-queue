/* global chrome */
const $ = (id) => document.getElementById(id);
let scanned = [];

function pick(list, from, to) {
  const f = Number(from) || 1;
  const t = Number(to) || null;
  return list
    .filter((e) => Number.isFinite(e.n) && e.n >= f && (t === null || e.n <= t))
    .sort((a, b) => a.n - b.n);
}

async function activeTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  return tab;
}

async function askTab(tabId, type, payload = {}) {
  try {
    return await chrome.tabs.sendMessage(tabId, { type, ...payload });
  } catch {
    try {
      await chrome.scripting.executeScript({ target: { tabId }, files: ['content.js'] });
      return await chrome.tabs.sendMessage(tabId, { type, ...payload });
    } catch (err) {
      return { ok: false, error: String(err && err.message ? err.message : err) };
    }
  }
}

async function scan() {
  const tab = await activeTab();
  if (!tab || !tab.id) return setSummary('No active tab.');
  const res = await askTab(tab.id, 'SCRAPE_EPISODES');
  if (!res || !res.ok) return setSummary(`Scan failed: ${(res && res.error) || 'no answer'} (open a witanime/blkom series page)`);
  scanned = res.episodes || [];
  if (!scanned.length) return setSummary('No episodes found on this page. Open the series page (the one listing episodes).');
  const first = scanned[0].n;
  const last = scanned[scanned.length - 1].n;
  $('from').value = String(first);
  $('to').placeholder = String(last);
  setSummary(`${scanned.length} episodes found (${first} → ${last}) on ${res.site}.`);
}

function setSummary(text) {
  $('summary').textContent = text;
}

async function queue() {
  if (!scanned.length) await scan();
  if (!scanned.length) return;

  const items = pick(scanned, $('from').value, $('to').value);
  if (!items.length) return setSummary('Range selects nothing.');

  const res = await chrome.runtime.sendMessage({ type: 'START_BATCH', items });
  if (!res || !res.ok) return setSummary(`Cannot start: ${(res && res.error) || 'app not running'}`);
  setSummary(`Queued ${res.count} episode(s). Keep this browser open — you can close the popup.`);
}

async function refresh() {
  try {
    const res = await chrome.runtime.sendMessage({ type: 'BATCH_STATUS' });
    if (!res || !res.ok) return;
    const { batch, app } = res;
    $('app').textContent = app ? `app :${app.port} · ${app.backend || 'native'}` : 'app: offline';
    $('dot').className = 'dot ' + (app ? (batch && batch.running ? 'live' : 'ok') : 'bad');

    if (batch && batch.items && batch.items.length) {
      const done = batch.items.filter((x) => x.status === 'done').length;
      const failed = batch.items.filter((x) => x.status === 'failed').length;
      const cur = batch.items.find((x) => x.status === 'working');
      const line = batch.running
        ? `Running ${done}/${batch.items.length}${cur ? ` — ep ${cur.n}` : ''}${failed ? ` · ${failed} failed` : ''}`
        : `Finished ${done}/${batch.items.length}${failed ? ` · ${failed} failed` : ''}`;
      setSummary(line);
      $('log').textContent = (batch.logs || []).slice(-40).join('\n');
      $('log').scrollTop = $('log').scrollHeight;
    }
  } catch {
    /* service worker asleep */
  }
}

$('scrape').onclick = scan;
$('go').onclick = queue;
refresh();
setInterval(refresh, 1500);
