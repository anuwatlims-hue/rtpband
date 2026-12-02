import assert from 'node:assert/strict';
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { channelId, refreshYouTube } from './youtube-feed.mjs';

const feedPath = 'src/data/youtube-feed.json';
const cachePath = '.cache/rtpband-youtube';
const freshIds = ['aBcDeFgHiJ1', 'aBcDeFgHiJ2', 'aBcDeFgHiJ3'];
const poster = id => 'youtube-' + id + '.jpg';
const img = id => new URL('../public/media/' + poster(id), import.meta.url);
const expectedRss = 'https://www.youtube.com/feeds/videos.xml?channel_id=' + channelId;
const expectedTab = 'https://www.youtube.com/channel/' + channelId + '/videos';
const log = { log() {}, warn() {} };

async function setup(t) {
  const root = await mkdtemp(join(tmpdir(), 'rtpband-youtube-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(join(root, 'src/data'), { recursive: true });
  await mkdir(join(root, 'public/media'), { recursive: true });
  const seed = JSON.parse(await readFile(new URL('../' + feedPath, import.meta.url), 'utf8'));
  await writeFile(join(root, feedPath), JSON.stringify(seed));
  for (const video of seed.videos) await copyFile(img(video.id), join(root, 'public/media', poster(video.id)));
  const image = await readFile(img(seed.videos[0].id));
  return { root, seed, image, log, now: () => new Date('2026-12-03T00:00:00Z') };
}

async function visible(root) {
  return JSON.parse(await readFile(join(root, feedPath), 'utf8'));
}

function outage() {
  return async () => { throw new TypeError('fetch failed', { cause: { code: 'UND_ERR_HEADERS_OVERFLOW' } }); };
}

function rss() {
  return '<feed>' + [...freshIds].reverse().map((id, i) => '<entry><yt:videoId>' + id +
    '</yt:videoId><title>ทดสอบ &amp; เพลง ' + id + '</title><published>2026-12-0' + (3-i) +
    'T00:00:00Z</published></entry>').join('') + '</feed>';
}

function imageResponse(image) {
  return new Response(image, { headers: { 'content-type': 'image/jpeg' } });
}

test('uses the stable RSS ID directly and publishes three complete thumbnails', async t => {
  const state = await setup(t);
  const calls = [];
  const fetcher = async url => {
    calls.push(url);
    if (url === expectedRss) return new Response(rss());
    assert.match(url, /^https:\/\/i\.ytimg\.com\/vi\/aBcDeFgHiJ[123]\/hqdefault\.jpg$/);
    return imageResponse(state.image);
  };
  const result = await refreshYouTube({ ...state, fetcher });
  assert.equal(result.status, 'fresh');
  assert.match(result.cacheKey, /^[a-f0-9]{64}$/);
  assert.equal(calls[0], expectedRss);
  assert.equal(calls.length, 4);
  const data = await visible(state.root);
  assert.deepEqual(data.videos.map(v => v.id), [...freshIds].reverse());
  assert.equal(data.videos[0].title, 'ทดสอบ & เพลง aBcDeFgHiJ3');
  for (const video of data.videos) {
    assert.deepEqual(await readFile(join(state.root, 'public/media', poster(video.id))), state.image);
    assert.deepEqual(await readFile(join(state.root, cachePath, poster(video.id))), state.image);
  }
});

test('falls back from unavailable RSS to the channel videos tab', async t => {
  const state = await setup(t);
  const items = freshIds.map(id => ({ videoRenderer: { videoId: id, title: { simpleText: id } } }));
  const tab = { contents: { twoColumnBrowseResultsRenderer: { tabs: [{ tabRenderer: { selected: true, content: items } }] } } };
  const calls = [];
  const result = await refreshYouTube({ ...state, fetcher: async url => {
    calls.push(url);
    if (url === expectedRss) return new Response('', { status: 503 });
    if (url === expectedTab) return new Response('<script>var ytInitialData = ' + JSON.stringify(tab) + ';</script>');
    return imageResponse(state.image);
  } });
  assert.deepEqual(calls.slice(0, 2), [expectedRss, expectedTab]);
  assert.equal(result.status, 'fresh');
  assert.deepEqual((await visible(state.root)).videos.map(v => v.id), freshIds);
});

test('on upstream overflow and an empty cache, preserves the three shipped cards', async t => {
  const state = await setup(t);
  const result = await refreshYouTube({ ...state, fetcher: outage() });
  assert.equal(result.status, 'bundled');
  assert.deepEqual(await visible(state.root), state.seed);
});

test('on upstream outage, restores a newer complete cache over the bundled cards', async t => {
  const state = await setup(t);
  await refreshYouTube({ ...state, fetcher: async url => url === expectedRss ? new Response(rss()) : imageResponse(state.image) });
  const newer = await visible(state.root);
  await writeFile(join(state.root, feedPath), JSON.stringify(state.seed));
  for (const id of freshIds) await rm(join(state.root, 'public/media', poster(id)));
  assert.equal((await refreshYouTube({ ...state, fetcher: outage() })).status, 'cached');
  assert.deepEqual(await visible(state.root), newer);
  for (const id of freshIds) assert.deepEqual(await readFile(join(state.root, 'public/media', poster(id))), state.image);
});

test('ignores a newer cache with a bad thumbnail rather than losing bundled cards', async t => {
  const state = await setup(t);
  await refreshYouTube({ ...state, fetcher: async url => url === expectedRss ? new Response(rss()) : imageResponse(state.image) });
  await writeFile(join(state.root, feedPath), JSON.stringify(state.seed));
  await writeFile(join(state.root, cachePath, poster(freshIds[1])), 'not a JPEG');
  assert.equal((await refreshYouTube({ ...state, fetcher: outage() })).status, 'bundled');
  assert.deepEqual(await visible(state.root), state.seed);
});

test('does not publish a partial refresh when just one remote thumbnail fails', async t => {
  const state = await setup(t);
  const fetcher = async url => {
    if (url === expectedRss) return new Response(rss());
    if (url.includes(freshIds[1])) return imageResponse(Buffer.from('not a JPEG'));
    return imageResponse(state.image);
  };
  assert.equal((await refreshYouTube({ ...state, fetcher })).status, 'bundled');
  assert.deepEqual(await visible(state.root), state.seed);
  for (const id of freshIds) {
    await assert.rejects(readFile(join(state.root, 'public/media', poster(id))), { code: 'ENOENT' });
  }
});
