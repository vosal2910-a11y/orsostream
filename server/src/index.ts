import cors from 'cors';
import express from 'express';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ensureDirs } from './utils/cache.js';
import { adBlockStats, loadAdBlock, refreshAdBlock } from './services/adblock.js';
import {
  getAioHomeRows,
  getAnimeEntryIds,
  getBrands,
  getCatalogList,
  getRecommendations,
  getSkipTimes,
  getTitleDetail,
  languagesForRegion,
  servicesForRegion,
  GENRES
} from './services/catalog.js';
import {
  addCustomPlaylistOrStream,
  addXtreamPlaylist,
  buildStalkerAccount,
  checkChannelSweep,
  getAllChannels,
  getCustomPlaylists,
  getHiddenChannels,
  getSweepProgress,
  initIptv,
  invalidateIptvCache,
  markChannelPlayed,
  removeCustomPlaylist,
  resolveStalkerLink,
  restoreChannel
} from './services/iptv.js';
import {
  DEFAULT_INDEX_URL,
  addIndex,
  addSource,
  fetchIndex,
  getAddedSources,
  getDeeplinks,
  getIndexListed,
  getIndexes,
  getSiteRules,
  getSitesData,
  getSportsEvents,
  initSources,
  refreshAllSources,
  removeIndex,
  removeSource,
  resolveDeeplink,
  toggleMatureSources
} from './services/sources.js';
import { fetchAndConvertSubtitle, searchAllSubtitles } from './services/subtitles.js';
import { createStreamSession, handleProxyM3u8, handleProxySegment } from './services/streamProxy.js';
import {
  anilistUpdateProgress,
  malExchangeCode,
  malUpdateProgress,
  punchPlayCheckCode,
  punchPlayNewCode,
  punchPlayScrobble,
  simklCheckCode,
  simklNewCode,
  simklScrobble
} from './services/trackers.js';
import { checkUpstreamUpdates, getUpstreamStatus, initUpstreamSync, syncScripts } from './services/upstreamSync.js';
import { closeExtractionSession, getExtractionSession, isPlaywrightAvailable, startExtraction } from './services/extractor.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT || 3001);

async function bootstrap() {
  await ensureDirs();
  await Promise.all([initUpstreamSync(), initSources(), initIptv(), loadAdBlock()]);

  const app = express();
  app.use(cors());
  app.use(express.json({ limit: '2mb' }));

  // ---- Health & Upstream Sync ----
  app.get('/api/health', async (_req, res) => {
    res.json({
      ok: true,
      name: 'Orso Stream',
      playwright: await isPlaywrightAvailable(),
      adblock: adBlockStats(),
      upstream: getUpstreamStatus()
    });
  });

  app.get('/api/upstream/status', (_req, res) => {
    res.json(getUpstreamStatus());
  });

  app.post('/api/upstream/check', async (_req, res) => {
    const status = await checkUpstreamUpdates();
    await syncScripts();
    res.json(status);
  });

  // ---- Sources & Sites ----
  app.get('/api/sources', async (_req, res) => {
    const indexes = getIndexes();
    const indexListings: Record<string, unknown[]> = {};
    for (const idx of indexes) {
      indexListings[idx] = await getIndexListed(idx);
    }
    res.json({
      defaultIndex: DEFAULT_INDEX_URL,
      indexes,
      sources: getAddedSources(),
      indexListings
    });
  });

  app.post('/api/sources/index', async (req, res) => {
    try {
      const url = String(req.body?.url || DEFAULT_INDEX_URL);
      const addDefaults = Boolean(req.body?.addDefaults);
      const result = await addIndex(url, addDefaults);
      invalidateIptvCache();
      res.json({ ok: true, ...result });
    } catch (err) {
      res.status(400).json({ ok: false, error: (err as Error).message });
    }
  });

  app.delete('/api/sources/index', async (req, res) => {
    const url = String(req.body?.url || '');
    await removeIndex(url);
    invalidateIptvCache();
    res.json({ ok: true });
  });

  app.post('/api/sources/item', async (req, res) => {
    await addSource(req.body);
    invalidateIptvCache();
    res.json({ ok: true });
  });

  app.delete('/api/sources/item', async (req, res) => {
    await removeSource(String(req.body?.url || ''));
    invalidateIptvCache();
    res.json({ ok: true });
  });

  app.post('/api/sources/mature', async (req, res) => {
    const indexUrl = String(req.body?.indexUrl || DEFAULT_INDEX_URL);
    const enable = Boolean(req.body?.enable);
    await toggleMatureSources(indexUrl, enable);
    invalidateIptvCache();
    res.json({ ok: true });
  });

  app.post('/api/sources/refresh', async (req, res) => {
    const type = typeof req.body?.type === 'string' ? req.body.type : undefined;
    const changed = await refreshAllSources(type);
    if (changed) invalidateIptvCache();
    res.json({ ok: true, changed });
  });

  app.get('/api/sources/preview-index', async (req, res) => {
    const url = String(req.query.url || DEFAULT_INDEX_URL);
    const listed = await fetchIndex(url);
    res.json({ listed });
  });

  app.get('/api/sites', async (_req, res) => {
    const [sites, deeplinks] = await Promise.all([getSitesData(), getDeeplinks()]);
    res.json({ ...sites, deeplinks });
  });

  app.post('/api/sites/resolve', async (req, res) => {
    const { siteUrl, key, vars } = req.body as {
      siteUrl: string;
      key: 'movie' | 'tv' | 'episode' | 'anime';
      vars: Record<string, string>;
    };
    const resolved = await resolveDeeplink(siteUrl, key, vars || {});
    const rules = await getSiteRules(siteUrl);
    res.json({ url: resolved, rules });
  });

  // ---- Catalog & Discovery ----
  app.get('/api/catalog/meta', async (req, res) => {
    const region = String(req.query.region || 'US').toUpperCase();
    const aioUrl = String(req.query.aioUrl || '');
    const aioRows = aioUrl ? await getAioHomeRows(aioUrl) : [];
    res.json({
      genres: GENRES,
      languages: languagesForRegion(region),
      services: servicesForRegion(region),
      aioRows
    });
  });

  app.get('/api/catalog/list', async (req, res) => {
    const type = req.query.type === 'series' ? 'series' : 'movie';
    const extra = String(req.query.extra || '');
    const region = String(req.query.region || 'US');
    const aioUrl = String(req.query.aioUrl || '');
    const items = await getCatalogList(type, extra, region, aioUrl);
    res.json({ items });
  });

  app.get('/api/catalog/brands', async (req, res) => {
    const platform = String(req.query.platform || 'studios');
    const brands = await getBrands(platform);
    res.json({ brands });
  });

  app.get('/api/catalog/title/:type/:id', async (req, res) => {
    const type = req.params.type === 'series' ? 'series' : 'movie';
    const id = req.params.id;
    const country = String(req.query.region || 'US');
    const aioUrl = String(req.query.aioUrl || '');
    const title = await getTitleDetail(type, id, country, aioUrl);
    if (!title) {
      res.status(404).json({ error: 'Title not found' });
      return;
    }
    res.json({ title });
  });

  app.get('/api/catalog/recs/:type/:id', async (req, res) => {
    const type = req.params.type === 'series' ? 'series' : 'movie';
    const items = await getRecommendations(req.params.id, type);
    res.json({ items });
  });

  app.get('/api/catalog/skips', async (req, res) => {
    const tmdb = String(req.query.tmdb || '');
    const imdb = String(req.query.imdb || '');
    const anime = req.query.anime === 'true';
    const season = Number(req.query.season || 0);
    const episode = Number(req.query.episode || 0);
    const skips = await getSkipTimes(tmdb, imdb, anime, season, episode);
    res.json({ skips });
  });

  app.get('/api/catalog/anime-ids', async (req, res) => {
    const imdb = String(req.query.imdb || '');
    const season = Number(req.query.season || 1);
    const episode = Number(req.query.episode || 1);
    const ids = await getAnimeEntryIds(imdb, season, episode);
    res.json({ ids });
  });

  app.get('/api/sports', async (req, res) => {
    const region = String(req.query.region || 'US');
    const events = await getSportsEvents(region);
    res.json({ events });
  });

  // ---- IPTV & Stalker ----
  app.get('/api/iptv/channels', async (req, res) => {
    const adult = req.query.adult === 'true';
    const hideDead = req.query.hideDead !== 'false';
    const channels = await getAllChannels(adult, hideDead);
    const hidden = getHiddenChannels(adult);
    res.json({
      channels,
      hiddenCount: hidden.length,
      customPlaylists: getCustomPlaylists(),
      sweep: getSweepProgress()
    });
  });

  app.get('/api/iptv/hidden', async (req, res) => {
    const adult = req.query.adult === 'true';
    res.json({ channels: getHiddenChannels(adult) });
  });

  app.post('/api/iptv/restore', async (req, res) => {
    await restoreChannel(req.body?.url);
    res.json({ ok: true });
  });

  app.post('/api/iptv/played', async (req, res) => {
    if (req.body?.url) await markChannelPlayed(String(req.body.url));
    res.json({ ok: true });
  });

  app.post('/api/iptv/sweep', async (req, res) => {
    const progress = await checkChannelSweep(Boolean(req.body?.force));
    res.json(progress);
  });

  app.get('/api/iptv/sweep', (_req, res) => {
    res.json(getSweepProgress());
  });

  app.post('/api/iptv/playlist', async (req, res) => {
    try {
      const { url, name } = req.body as { url: string; name: string };
      const out = await addCustomPlaylistOrStream(url, name);
      res.json({ ok: true, ...out });
    } catch (err) {
      res.status(400).json({ ok: false, error: (err as Error).message });
    }
  });

  app.post('/api/iptv/xtream', async (req, res) => {
    try {
      const { server, username, password, name } = req.body as {
        server: string;
        username: string;
        password: string;
        name: string;
      };
      const out = await addXtreamPlaylist(server, username, password, name);
      res.json({ ok: true, ...out });
    } catch (err) {
      res.status(400).json({ ok: false, error: (err as Error).message });
    }
  });

  app.post('/api/iptv/stalker', async (req, res) => {
    try {
      const { portal, mac, name } = req.body as { portal: string; mac: string; name: string };
      const account = buildStalkerAccount(portal, mac);
      if (!account) {
        res.status(400).json({ ok: false, error: 'Invalid MAC address' });
        return;
      }
      const out = await addCustomPlaylistOrStream(account, name || 'Stalker');
      res.json({ ok: true, ...out });
    } catch (err) {
      res.status(400).json({ ok: false, error: (err as Error).message });
    }
  });

  app.delete('/api/iptv/playlist', async (req, res) => {
    await removeCustomPlaylist(String(req.body?.url || ''));
    res.json({ ok: true });
  });

  app.post('/api/iptv/resolve', async (req, res) => {
    const url = String(req.body?.url || '');
    const ua = String(req.body?.ua || '');
    const ref = String(req.body?.ref || '');
    let target = url;
    if (url.startsWith('stalker:')) {
      const resolved = await resolveStalkerLink(url);
      if (!resolved) {
        res.status(502).json({ error: 'Could not resolve Stalker channel' });
        return;
      }
      target = resolved;
    }
    const headers: Record<string, string> = {};
    if (ua) headers['User-Agent'] = ua;
    if (ref) headers.Referer = ref;
    const sid = createStreamSession(headers);
    const isHls = /\.m3u8(\?|$)/i.test(target) || target.includes('m3u8');
    const proxiedUrl = isHls
      ? `/api/proxy/m3u8?sid=${encodeURIComponent(sid)}&url=${encodeURIComponent(target)}`
      : `/api/proxy/seg?sid=${encodeURIComponent(sid)}&url=${encodeURIComponent(target)}`;
    res.json({ directUrl: target, proxiedUrl, sid, isHls });
  });

  // ---- Subtitles ----
  app.get('/api/subtitles/search', async (req, res) => {
    const imdb = String(req.query.imdb || '');
    if (!imdb.startsWith('tt')) {
      res.status(400).json({ error: 'Valid IMDb id required' });
      return;
    }
    const results = await searchAllSubtitles({
      imdb,
      season: Number(req.query.season || 0),
      episode: Number(req.query.episode || 0),
      lang: String(req.query.lang || 'eng'),
      addonUrl: String(req.query.addonUrl || ''),
      subdlKey: String(req.query.subdlKey || '')
    });
    res.json({ results });
  });

  app.get('/api/subtitles/vtt', async (req, res) => {
    try {
      const url = String(req.query.url || '');
      if (!/^https?:\/\//i.test(url)) {
        res.status(400).send('Invalid subtitle URL');
        return;
      }
      const vtt = await fetchAndConvertSubtitle({
        url,
        encoding: String(req.query.encoding || ''),
        lang: String(req.query.lang || 'eng'),
        season: Number(req.query.season || 0),
        episode: Number(req.query.episode || 0)
      });
      res.setHeader('Content-Type', 'text/vtt; charset=utf-8');
      res.setHeader('Access-Control-Allow-Origin', '*');
      res.send(vtt);
    } catch (err) {
      res.status(502).send(`Subtitle error: ${(err as Error).message}`);
    }
  });

  // ---- Site Extractor & Stream Proxy ----
  app.post('/api/extract/start', async (req, res) => {
    const session = await startExtraction({
      url: String(req.body?.url || ''),
      siteName: String(req.body?.siteName || ''),
      query: typeof req.body?.query === 'string' ? req.body.query : undefined,
      season: typeof req.body?.season === 'number' ? req.body.season : undefined,
      episode: typeof req.body?.episode === 'number' ? req.body.episode : undefined,
      audio: typeof req.body?.audio === 'string' ? req.body.audio : undefined,
      lightPages: req.body?.lightPages !== false,
      adBlock: req.body?.adBlock !== false
    });
    res.json({
      id: session.id,
      status: session.status,
      stepMessage: session.stepMessage,
      playwrightAvailable: session.playwrightAvailable,
      bestStream: session.bestStream
    });
  });

  app.get('/api/extract/:id', (req, res) => {
    const s = getExtractionSession(req.params.id);
    if (!s) {
      res.status(404).json({ error: 'Session not found' });
      return;
    }
    res.json({
      id: s.id,
      targetUrl: s.targetUrl,
      siteName: s.siteName,
      status: s.status,
      stepMessage: s.stepMessage,
      playwrightAvailable: s.playwrightAvailable,
      streams: s.streams,
      bestStream: s.bestStream,
      subtitles: s.subtitles,
      servers: s.servers,
      qualities: s.qualities,
      audios: s.audios,
      error: s.error
    });
  });

  app.post('/api/extract/:id/click', async (req, res) => {
    const s = getExtractionSession(req.params.id);
    if (!s) {
      res.status(404).json({ error: 'Session not found' });
      return;
    }
    await s.clickControl(req.body?.kind || 'server', String(req.body?.key || ''));
    res.json({ ok: true });
  });

  app.delete('/api/extract/:id', async (req, res) => {
    await closeExtractionSession(req.params.id);
    res.json({ ok: true });
  });

  app.post('/api/proxy/session', (req, res) => {
    const headers = (req.body?.headers && typeof req.body.headers === 'object' ? req.body.headers : {}) as Record<string, string>;
    const url = String(req.body?.url || '');
    const sid = createStreamSession(headers);
    const isHls = /\.m3u8(\?|$)/i.test(url) || url.includes('m3u8');
    const proxiedUrl = url
      ? isHls
        ? `/api/proxy/m3u8?sid=${encodeURIComponent(sid)}&url=${encodeURIComponent(url)}`
        : `/api/proxy/seg?sid=${encodeURIComponent(sid)}&url=${encodeURIComponent(url)}`
      : '';
    res.json({ sid, proxiedUrl, isHls });
  });

  app.get('/api/proxy/m3u8', handleProxyM3u8);
  app.get('/api/proxy/seg', handleProxySegment);

  // ---- AdBlock ----
  app.post('/api/adblock/refresh', async (_req, res) => {
    const ok = await refreshAdBlock();
    res.json({ ok, ...adBlockStats() });
  });

  // ---- Watch Trackers ----
  app.post('/api/trackers/simkl/code', async (_req, res) => {
    res.json(await simklNewCode());
  });
  app.post('/api/trackers/simkl/check', async (req, res) => {
    res.json(await simklCheckCode(String(req.body?.deviceCode || '')));
  });
  app.post('/api/trackers/simkl/scrobble', async (req, res) => {
    res.json(await simklScrobble(req.body));
  });

  app.post('/api/trackers/punchplay/code', async (_req, res) => {
    res.json(await punchPlayNewCode());
  });
  app.post('/api/trackers/punchplay/check', async (req, res) => {
    res.json(await punchPlayCheckCode(String(req.body?.deviceCode || ''), String(req.body?.deviceId || 'orso-ios')));
  });
  app.post('/api/trackers/punchplay/scrobble', async (req, res) => {
    res.json(await punchPlayScrobble(req.body));
  });

  app.post('/api/trackers/mal/token', async (req, res) => {
    res.json(await malExchangeCode(req.body.code, req.body.verifier, req.body.redirectUri));
  });
  app.post('/api/trackers/mal/progress', async (req, res) => {
    res.json(await malUpdateProgress(req.body.token, Number(req.body.malId), Number(req.body.episode)));
  });

  app.post('/api/trackers/anilist/progress', async (req, res) => {
    res.json(await anilistUpdateProgress(req.body.token, Number(req.body.anilistId), Number(req.body.episode)));
  });

  // ---- Serve built SPA in production ----
  const clientDist = path.resolve(__dirname, '../../client/dist');
  try {
    await fs.access(clientDist);
    app.use(express.static(clientDist));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(clientDist, 'index.html'));
    });
  } catch {
    // Dev mode: Vite serves frontend on 5173
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`[Orso Stream] Server listening on http://0.0.0.0:${PORT}`);
  });
}

void bootstrap();
