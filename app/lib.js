'use strict';

// Pure helpers shared by the queue app and the tests. No Electron, no I/O.

const MEDIA_EXT = /\.(mp4|mkv|webm|m4v|mov|avi|flv|ts|mp3|m4a|aac|ogg)(?:[?#].*)?$/i;
const EPISODE_PATTERNS = [
  /episode[-_ ]?(\d+)/i,
  /\/ep(?:isode)?[-_ ]?(\d+)/i,
  /(?:^|[^\d])(\d{1,4})x(\d{1,4})(?:[^\d]|$)/,
  /\/(\d{1,4})\/?(?:[?#].*)?$/,
  /[-_](\d{1,4})\.(?:html?|php)(?:[?#].*)?$/i
];

function parseEpisodeNumber(input) {
  if (input === null || input === undefined) return null;
  const s = String(input);
  for (const re of EPISODE_PATTERNS) {
    const m = s.match(re);
    if (!m) continue;
    const raw = m.length > 2 ? m[2] : m[1];
    const n = parseInt(raw, 10);
    if (Number.isFinite(n)) return n;
  }
  return null;
}

function parseRange(fromRaw, toRaw) {
  const from = fromRaw === '' || fromRaw === null || fromRaw === undefined ? 1 : parseInt(fromRaw, 10);
  const to = toRaw === '' || toRaw === null || toRaw === undefined ? null : parseInt(toRaw, 10);
  return {
    from: Number.isFinite(from) && from > 0 ? from : 1,
    to: Number.isFinite(to) && to > 0 ? to : null
  };
}

// episodes: [{ n, url, title }] -> sorted, de-duped, filtered by range
function pickEpisodes(episodes, fromRaw, toRaw) {
  const { from, to } = parseRange(fromRaw, toRaw);
  const seen = new Set();
  const out = [];
  for (const ep of episodes || []) {
    const n = Number.isFinite(ep.n) ? ep.n : parseEpisodeNumber(ep.url || ep.title);
    if (!Number.isFinite(n)) continue;
    if (n < from) continue;
    if (to !== null && n > to) continue;
    if (seen.has(n)) continue;
    seen.add(n);
    out.push({ ...ep, n });
  }
  out.sort((a, b) => a.n - b.n);
  return out;
}

function sanitizeFilename(name, fallback = 'download') {
  const cleaned = String(name || '')
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, '')
    .replace(/\s+/g, ' ')
    .replace(/^[. ]+|[. ]+$/g, '')
    .slice(0, 180);
  return cleaned || fallback;
}

function filenameFromUrl(url, opts = {}) {
  let base = 'download';
  try {
    const u = new URL(url);
    const last = decodeURIComponent(u.pathname.split('/').filter(Boolean).pop() || '');
    if (last) base = last;
  } catch {
    base = String(url || 'download').split('/').pop() || 'download';
  }
  base = base.split('?')[0];
  if (!/\.[a-z0-9]{2,5}$/i.test(base)) base = `${base}.mp4`;
  if (opts.prefix) base = `${opts.prefix} ${base}`;
  return sanitizeFilename(base);
}

function normalizeUrl(raw, base) {
  if (!raw) return null;
  try {
    const u = new URL(String(raw).trim(), base || undefined);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
    return u.toString();
  } catch {
    return null;
  }
}

function isDirectMedia(url) {
  return !!url && MEDIA_EXT.test(String(url).split('?')[0]);
}

// Higher score = more likely to be the real file host, not an embed page.
function scoreMediaLink(url) {
  if (!url) return -1;
  let score = 0;
  if (isDirectMedia(url)) score += 50;
  if (/\.(mp4|mkv)(?:[?#]|$)/i.test(url)) score += 20;
  if (/(download|dl)\d?\./i.test(url)) score += 10;
  if (/(mega|mediafire|drive\.google|pixeldrain|gofile|terabox|1fichier|racaty|upload)/i.test(url)) score += 5;
  if (/(ads?|banner|analytics|telegram|facebook|twitter)/i.test(url)) score -= 40;
  return score;
}

function pickBestMediaLink(candidates) {
  const scored = (candidates || [])
    .map((c) => ({ url: typeof c === 'string' ? c : c && c.url, score: scoreMediaLink(typeof c === 'string' ? c : c && c.url) }))
    .filter((c) => c.url && c.score > -40);
  if (!scored.length) return null;
  scored.sort((a, b) => b.score - a.score);
  return scored[0].url;
}

function formatBytes(n) {
  if (!Number.isFinite(n) || n <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let i = 0;
  let v = n;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i += 1;
  }
  return `${v.toFixed(v >= 10 || i === 0 ? 0 : 1)} ${units[i]}`;
}

module.exports = {
  MEDIA_EXT,
  parseEpisodeNumber,
  parseRange,
  pickEpisodes,
  sanitizeFilename,
  filenameFromUrl,
  normalizeUrl,
  isDirectMedia,
  scoreMediaLink,
  pickBestMediaLink,
  formatBytes
};
