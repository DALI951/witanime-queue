/* global chrome */
// Runs inside witanime / blkom pages. Two jobs only:
//   1. SCRAPE_EPISODES -> the episode list with numbers
//   2. COLLECT_MEDIA   -> candidate file links (direct media first, download pages second)

(() => {
  const DIRECT = /\.(mp4|mkv|webm|m4v|mov|avi|flv|ts|mp3|m4a)(?:[?#].*)?$/i;
  const HOST_PAGE = /(download|episode|watch|serie|film)/i;

  const abs = (href) => {
    try {
      const u = new URL(href, location.href);
      return u.protocol.startsWith('http') ? u.toString() : null;
    } catch {
      return null;
    }
  };

  const episodeNumber = (input) => {
    const s = String(input || '');
    const patterns = [
      /episode[-_ ]?(\d+)/i,
      /\/ep(?:isode)?[-_ ]?(\d+)/i,
      /(?:^|[^\d])(\d{1,4})x(\d{1,4})(?:[^\d]|$)/,
      /\/(\d{1,4})\/?(?:[?#].*)?$/,
      /[-_](\d{1,4})\.(?:html?|php)(?:[?#].*)?$/i
    ];
    for (const re of patterns) {
      const m = s.match(re);
      if (!m) continue;
      const n = parseInt(m.length > 2 ? m[2] : m[1], 10);
      if (Number.isFinite(n)) return n;
    }
    return null;
  };

  function scrapeEpisodes() {
    const anchors = [...document.querySelectorAll('a[href]')];
    const seen = new Set();
    const out = [];

    for (const a of anchors) {
      const url = abs(a.getAttribute('href'));
      if (!url) continue;
      if (/(login|register|user|profile|genre|tag|search|contact|dmca|privacy)/i.test(url)) continue;

      const n = episodeNumber(url) ?? episodeNumber(a.textContent);
      if (!Number.isFinite(n) || n <= 0) continue;
      if (n > 5000) continue; // years / ids, not episodes
      if (seen.has(n)) continue;

      const title = (a.textContent || '').replace(/\s+/g, ' ').trim();
      const looksLikeEpisode = DIRECT.test(url) === false;
      if (!looksLikeEpisode) continue;

      seen.add(n);
      out.push({ n, url, title: title || `Episode ${n}` });
    }

    out.sort((a, b) => a.n - b.n);
    return out;
  }

  function collectMedia() {
    const media = new Set();
    const pages = new Set();

    const pushMedia = (raw) => {
      const url = abs(raw);
      if (url && DIRECT.test(url.split('?')[0])) media.add(url);
    };
    const pushPage = (raw) => {
      const url = abs(raw);
      if (!url) return;
      if (DIRECT.test(url.split('?')[0])) return media.add(url);
      if (HOST_PAGE.test(url)) pages.add(url);
    };

    // <video>/<source> and JSON-ish data attributes anywhere in the page
    document.querySelectorAll('video, video source, source[src]').forEach((el) => {
      pushMedia(el.getAttribute('src'));
      pushMedia(el.getAttribute('data-src'));
    });

    for (const el of document.querySelectorAll('[data-src], [data-url], [data-video], [data-file], [data-download]')) {
      pushMedia(el.getAttribute('data-src'));
      pushMedia(el.getAttribute('data-url'));
      pushMedia(el.getAttribute('data-video'));
      pushMedia(el.getAttribute('data-file'));
      pushMedia(el.getAttribute('data-download'));
    }

    for (const a of document.querySelectorAll('a[href]')) {
      const href = a.getAttribute('href') || '';
      const text = (a.textContent || '').trim();
      const isDownloadish = /download|تحميل|مشاهدة|watch|سيرفر|server/i.test(text + ' ' + href);
      if (DIRECT.test(href.split('?')[0])) pushMedia(href);
      else if (isDownloadish || /\/download\//i.test(href)) pushPage(href);
    }

    // iframes are usually players; direct ones are usable, others are just recorded
    for (const f of document.querySelectorAll('iframe[src]')) {
      const src = abs(f.getAttribute('src'));
      if (!src) continue;
      if (DIRECT.test(src.split('?')[0])) media.add(src);
    }

    const title = (document.querySelector('h1, .anime-title, .title')?.textContent || document.title || '')
      .replace(/\s+/g, ' ')
      .trim();

    return {
      pageUrl: location.href,
      title,
      episode: episodeNumber(location.href),
      media: [...media],
      pages: [...pages]
    };
  }

  chrome.runtime.onMessage.addListener((msg, _sender, reply) => {
    try {
      if (msg && msg.type === 'SCRAPE_EPISODES') {
        reply({ ok: true, site: location.host, episodes: scrapeEpisodes() });
        return true;
      }
      if (msg && msg.type === 'COLLECT_MEDIA') {
        reply({ ok: true, ...collectMedia() });
        return true;
      }
      if (msg && msg.type === 'PING') {
        reply({ ok: true, host: location.host });
        return true;
      }
    } catch (err) {
      reply({ ok: false, error: String(err && err.message ? err.message : err) });
      return true;
    }
    return false;
  });
})();
