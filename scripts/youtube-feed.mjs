import { createHash, randomUUID } from 'node:crypto';
import { appendFile, mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const channelId = 'UCQdBOTZ4d9dOp0Kr8sulu4A';
const channelUrl = 'https://www.youtube.com/channel/' + channelId;
const rssUrl = 'https://www.youtube.com/feeds/videos.xml?channel_id=' + channelId;
const rootDir = fileURLToPath(new URL('../', import.meta.url));
const idPattern = /^[A-Za-z0-9_-]{11}$/;
const watchUrl = id => 'https://www.youtube.com/watch?v=' + id;
const thumbnailName = id => 'youtube-' + id + '.jpg';
const publicPoster = id => '/media/' + thumbnailName(id);
const json = value => JSON.stringify(value, null, 2) + '\n';
const uniqueVideos = videos => [...new Map(videos.filter(v => idPattern.test(v.id ?? ''))
  .map(v => [v.id, v])).values()].slice(0, 3);

const get = async (fetcher, url) => {
  const r = await fetcher(url, { signal: AbortSignal.timeout(15000) });
  if (!r.ok) throw new Error(`YouTube returned HTTP ${r.status}`);
  return r.text();
};

const decode = s => s.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'");

function fromRss(xml) {
  return uniqueVideos([...xml.matchAll(/<entry>([\s\S]*?)<\/entry>/g)].map(([,entry]) => {
    const id = entry.match(/<yt:videoId>([\w-]{11})<\/yt:videoId>/)?.[1];
    const title = decode(entry.match(/<title>([\s\S]*?)<\/title>/)?.[1] || 'วิดีโอจากฝ่ายดนตรี');
    const published = entry.match(/<published>([^<]+)<\/published>/)?.[1] || '';
    return { id, title, published, date: published.slice(0,10), url: `https://www.youtube.com/watch?v=${id}`, poster: `https://i.ytimg.com/vi/${id}/hqdefault.jpg` };
  }).filter(v => v.id && Number.isFinite(Date.parse(v.published))).sort((a,b) => Date.parse(b.published)-Date.parse(a.published)));
}

async function fromVideosTab(fetcher, log) {
  const videosHtml = await get(fetcher, `${channelUrl}/videos`);
  const dataText = videosHtml.match(/(?:var\s+)?ytInitialData\s*=\s*({.*?});<\/script>/s)?.[1];
  if (!dataText) throw new Error('Cannot read the YouTube videos tab');
  const data = JSON.parse(dataText);
  const tabs = data.contents?.twoColumnBrowseResultsRenderer?.tabs || [];
  const tab = tabs.map(t=>t.tabRenderer).find(t=>t?.selected) || tabs.map(t=>t.tabRenderer).find(t=>t?.content);
  const items = [];
  const visit = node => {
    if (!node || typeof node !== 'object') return;
    if (node.videoRenderer?.videoId) items.push(node.videoRenderer);
    if (node.lockupViewModel?.contentId && node.lockupViewModel.contentType === 'LOCKUP_CONTENT_TYPE_VIDEO') {
      const v = node.lockupViewModel;
      items.push({ videoId:v.contentId, title:{simpleText:v.metadata?.lockupMetadataViewModel?.title?.content} });
    }
    for (const v of Object.values(node)) if (v && typeof v === 'object') Array.isArray(v) ? v.forEach(visit) : visit(v);
  };
  visit(tab?.content);
  log.log(`YouTube videos tab: ${items.length} video entries`);
  return uniqueVideos(items.map(v=>({
    id:v.videoId,title:v.title?.runs?.map(r=>r.text).join('') || v.title?.simpleText || 'วิดีโอจากฝ่ายดนตรี',
    url:`https://www.youtube.com/watch?v=${v.videoId}`,poster:`https://i.ytimg.com/vi/${v.videoId}/hqdefault.jpg`,
  })));
}

function isJpeg(bytes) {
  return bytes.length > 4 && bytes[0] === 0xff && bytes[1] === 0xd8 &&
    bytes.at(-2) === 0xff && bytes.at(-1) === 0xd9;
}

function validFeed(feed) {
  return feed?.channelId === channelId && feed.channelUrl === channelUrl &&
    Number.isFinite(Date.parse(feed.updatedAt)) && Array.isArray(feed.videos) &&
    feed.videos.length === 3 && feed.videos.every(v => v && idPattern.test(v.id ?? '') &&
      typeof v.title === 'string' && v.title.trim() &&
      v.url === watchUrl(v.id) && v.poster === publicPoster(v.id)) &&
    new Set(feed.videos.map(v => v.id)).size === 3;
}

async function readSnapshot(feedPath, imageDir) {
  try {
    const feed = JSON.parse(await readFile(feedPath, 'utf8'));
    if (!validFeed(feed)) return null;
    const thumbnails = await Promise.all(feed.videos.map(v => readFile(join(imageDir, thumbnailName(v.id)))));
    return thumbnails.every(isJpeg) ? { feed, thumbnails } : null;
  } catch (error) {
    if (error instanceof SyntaxError || error.code === 'ENOENT' || error.code === 'ENOTDIR') return null;
    throw error;
  }
}

async function writeAtomic(path, bytes) {
  const tmp = join(dirname(path), '.' + basename(path) + '-' + randomUUID() + '.tmp');
  try {
    await writeFile(tmp, bytes, { flag: 'wx' });
    await rename(tmp, path);
  } finally {
    await unlink(tmp).catch(error => { if (error.code !== 'ENOENT') throw error; });
  }
}

async function writeSnapshot(snapshot, feedPath, imageDir) {
  await mkdir(imageDir, { recursive: true });
  await mkdir(dirname(feedPath), { recursive: true });
  // Do not change the visible feed until all three thumbnail files are present.
  for (const [i, v] of snapshot.feed.videos.entries()) {
    await writeAtomic(join(imageDir, thumbnailName(v.id)), snapshot.thumbnails[i]);
  }
  await writeAtomic(feedPath, json(snapshot.feed));
}

function describeError(error) {
  return error.cause?.code || error.code || error.message;
}

export async function refreshYouTube({
  root = rootDir, fetcher = globalThis.fetch, log = console, now = () => new Date(),
} = {}) {
  const feedPath = join(root, 'src/data/youtube-feed.json');
  const imageDir = join(root, 'public/media');
  const cacheDir = join(root, '.cache/rtpband-youtube');
  const cacheFeed = join(cacheDir, 'feed.json');

  let videos;
  try {
    videos = fromRss(await get(fetcher, rssUrl));
    if (videos.length !== 3) throw new Error('RSS did not contain three distinct videos');
  } catch (error) {
    log.warn('YouTube RSS unavailable (' + describeError(error) + '); checking videos tab.');
    try {
      videos = await fromVideosTab(fetcher, log);
      if (videos.length !== 3) throw new Error('Videos tab did not contain three distinct videos');
    } catch (error) {
      log.warn('YouTube videos tab unavailable (' + describeError(error) + ').');
      videos = null;
    }
  }

  let thumbnails;
  if (videos) {
    try {
      thumbnails = await Promise.all(videos.map(async video => {
        const response = await fetcher(video.poster, { signal: AbortSignal.timeout(15000) });
        if (!response.ok || !response.headers.get('content-type')?.startsWith('image/jpeg')) {
          throw new Error('Invalid thumbnail response for ' + video.id + ' (HTTP ' + response.status + ')');
        }
        const image = Buffer.from(await response.arrayBuffer());
        if (!isJpeg(image)) throw new Error('Invalid JPEG for ' + video.id);
        return image;
      }));
    } catch (error) {
      log.warn('YouTube thumbnails unavailable (' + describeError(error) + ').');
    }
  }

  if (videos && thumbnails) {
    const feed = {
      channelUrl, channelId, updatedAt: now().toISOString(),
      videos: videos.map(v => ({ ...v, poster: publicPoster(v.id) })),
    };
    const snapshot = { feed, thumbnails };
    await writeSnapshot(snapshot, feedPath, imageDir);
    await writeSnapshot(snapshot, cacheFeed, cacheDir);
    const digest = createHash('sha256').update(json(feed.videos));
    for (const image of thumbnails) digest.update(createHash('sha256').update(image).digest());
    log.log('YouTube refreshed: three videos with local thumbnails.');
    return { status: 'fresh', cacheKey: digest.digest('hex') };
  }

  const baseline = await readSnapshot(feedPath, imageDir);
  const cached = await readSnapshot(cacheFeed, cacheDir);
  if (cached && (!baseline || Date.parse(cached.feed.updatedAt) > Date.parse(baseline.feed.updatedAt))) {
    await writeSnapshot(cached, feedPath, imageDir);
    log.warn('YouTube unavailable; restored the last verified snapshot from ' + cached.feed.updatedAt + '.');
    return { status: 'cached' };
  }
  if (baseline) {
    log.warn('YouTube unavailable; kept the verified bundled snapshot from ' + baseline.feed.updatedAt + '.');
    return { status: 'bundled' };
  }
  throw new Error('YouTube unavailable and no complete local snapshot exists');
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const result = await refreshYouTube();
  if (process.env.GITHUB_OUTPUT && result.cacheKey) {
    await appendFile(process.env.GITHUB_OUTPUT, 'cache_key=' + result.cacheKey + '\n');
  }
}
