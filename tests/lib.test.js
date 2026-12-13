'use strict';

const test = require('node:test');
const assert = require('node:assert');
const {
  parseEpisodeNumber,
  parseRange,
  pickEpisodes,
  sanitizeFilename,
  filenameFromUrl,
  normalizeUrl,
  isDirectMedia,
  scoreMediaLink,
  pickBestMediaLink
} = require('../app/lib');

test('parseEpisodeNumber handles witanime / blkom / dash patterns', () => {
  assert.strictEqual(parseEpisodeNumber('https://witanime.site/anime/ragna-crimson/watch/8'), 8);
  assert.strictEqual(parseEpisodeNumber('https://witanime.site/episode/ragna-crimson-episode-8/'), 8);
  assert.strictEqual(parseEpisodeNumber('https://blkom.com/series/x/episode-12'), 12);
  assert.strictEqual(parseEpisodeNumber('https://blkom.com/watch/ragna-1x8'), 8);
  assert.strictEqual(parseEpisodeNumber('Episode 24'), 24);
  assert.strictEqual(parseEpisodeNumber('no digits here'), null);
  assert.strictEqual(parseEpisodeNumber(null), null);
});

test('parseRange defaults to from=1, to=null (to the end)', () => {
  assert.deepStrictEqual(parseRange('', ''), { from: 1, to: null });
  assert.deepStrictEqual(parseRange('8', ''), { from: 8, to: null });
  assert.deepStrictEqual(parseRange('8', '0'), { from: 8, to: null });
  assert.deepStrictEqual(parseRange('8', '12'), { from: 8, to: 12 });
});

test('pickEpisodes filters, sorts, de-dupes (the Ragna Crimson ep 8 -> last case)', () => {
  const list = [
    { n: 12, url: 'u12' },
    { n: 8, url: 'u8' },
    { n: 9, url: 'u9' },
    { n: 7, url: 'u7' },
    { n: 9, url: 'u9-dup' },
    { n: null, url: 'https://witanime.site/anime/x/watch/10' }
  ];
  const picked = pickEpisodes(list, 8, '');
  assert.deepStrictEqual(picked.map((e) => e.n), [8, 9, 10, 12]);
  assert.strictEqual(picked[1].url, 'u9');
  const bounded = pickEpisodes(list, 8, 10);
  assert.deepStrictEqual(bounded.map((e) => e.n), [8, 9, 10]);
});

test('sanitizeFilename strips windows-illegal characters', () => {
  assert.strictEqual(sanitizeFilename('Ragna: Crimson / ep 8?'), 'Ragna Crimson ep 8');
  assert.strictEqual(sanitizeFilename('   ...   '), 'download');
  assert.strictEqual(sanitizeFilename('', 'Episode'), 'Episode');
});

test('filenameFromUrl derives a usable name and adds an extension', () => {
  assert.strictEqual(filenameFromUrl('https://cdn.x.com/a/Ragna_Crimson_08.mp4?token=1'), 'Ragna_Crimson_08.mp4');
  assert.strictEqual(filenameFromUrl('https://cdn.x.com/stream/ragna8'), 'ragna8.mp4');
  assert.strictEqual(filenameFromUrl('https://cdn.x.com/a/ep8.mkv', { prefix: '08' }), '08 ep8.mkv');
});

test('normalizeUrl rejects non-http schemes', () => {
  assert.strictEqual(normalizeUrl('javascript:alert(1)'), null);
  assert.strictEqual(normalizeUrl('/watch/8', 'https://witanime.site/anime/x'), 'https://witanime.site/watch/8');
});

test('isDirectMedia only accepts real file extensions', () => {
  assert.ok(isDirectMedia('https://x/y.mp4'));
  assert.ok(isDirectMedia('https://x/y.mkv?t=1'));
  assert.ok(!isDirectMedia('https://x/watch/8'));
});

test('link scoring prefers direct media over embeds and ignores ads', () => {
  const ads = scoreMediaLink('https://ads.doubleclick.net/banner.gif');
  const embed = scoreMediaLink('https://witanime.site/watch/8');
  const direct = scoreMediaLink('https://dl3.example.com/files/ragna-08.mp4');
  assert.ok(ads < 0);
  assert.ok(direct > embed);
  assert.strictEqual(
    pickBestMediaLink([
      'https://witanime.site/watch/9',
      'https://ads.doubleclick.net/banner.gif',
      'https://dl3.example.com/files/ragna-08.mp4'
    ]),
    'https://dl3.example.com/files/ragna-08.mp4'
  );
  assert.strictEqual(pickBestMediaLink([]), null);
});
