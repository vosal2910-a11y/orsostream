import express from 'express';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ensureDirs, memCacheStats } from './utils/cache.js';
import { assertSafePublicUrl, compressMiddleware, rateLimit, securityHeaders } from './utils/security.js';
import { adBlockStats, loadAdBlock, refreshAdBlock } from './services/adblock.js';
import {
  GENRES,
  getAioHomeRows,
  getAnimeEntryIds,
  getBrands,
  getCatalogList,
  getRecommendations,
  getSkipTimes,
  getTitleDetail,
  languagesForRegion,
  servicesForRegion
} from './services/catalog.js';
import { getExtractionResult, runNativeExtraction } from './services/extractor.js';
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
  maybeRefreshSources,
  refreshAllSources,
  removeIndex,
  removeSource,
  resolveDeeplink,
  toggleMatureSources
} from './services/sources.js';
import { buildProxiedUrl, handleProxyM3u8, handleProxySegment } from './services/streamProxy.js';
import { buildWebProxyUrl, handleWebProxy, handleWebProxyRelay } from './services/webProxy.js';
import { fetchAndConvertSubtitle, searchAllSubtitles } from './services/subtitles.js';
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
import {
  checkUpstreamUpdates,
  getUpstreamStatus,
  initUpstreamSync,
  maybeTriggerLazyUpstreamSync,
  syncScripts
} from './services/upstreamSync.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT || 3001);

async function bootstrap() {
  await ensureDirs();
  await Promise.all([initUpstreamSync(), initSources(), initIptv(), loadAdBlock()]);

  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);
  app.use(securityHeaders);
  app.use(compressMiddleware);
  app.use(express.json({ limit: '512kb' }));

  // Lazy SWR background sync triggered only on active traffic (zero idle timers on Render)
  app.use('/api', (_req, _res, next) => {
    maybeTriggerLazyUpstreamSync();
    maybeRefreshSources();
    next();
  });

  // Rate limits: generous for HLS segments, stricter for extraction/mutation endpoints
  const apiLimiter = rateLimit(180, 60);
  const extractLimiter = rateLimit(30, 10);
  const proxyLimiter = rateLimit(900, 120);

  // ---- Health & Telemetry ----
  app.get('/api/health', (_req, res) => {
    const mem = process.memoryUsage();
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      ok: true,
      name: 'Orso Stream',
      engine: 'native-stateless-v2',
      rssMb: Math.round(mem.rss / 1048576),
      heapMb: Math.round(mem.heapUsed / 1048576),
      cache: memCacheStats(),
      adblock: adBlockStats(),
      upstream: getUpstreamStatus()
    });
  });

  app.get('/api/upstream/status', apiLimiter, (_req, res) => {
    res.json(getUpstreamStatus());
  });

  app.post('/api/upstream/check', extractLimiter, async (_req, res) => {
    const status = await checkUpstreamUpdates();
    await syncScripts();
    res.json(status);
  });

  // ---- Sources & Sites ----
  app.get('/api/sources', apiLimiter, async (_req, res) => {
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

  app.post('/api/sources/index', extractLimiter, async (req, res) => {
    try {
      const url = String(req.body?.url || DEFAULT_INDEX_URL);
      await assertSafePublicUrl(url);
      const addDefaults = Boolean(req.body?.addDefaults);
      const result = await addIndex(url, addDefaults);
      invalidateIptvCache();
      res.json({ ok: true, ...result });
    } catch (err) {
      res.status(400).json({ ok: false, error: (err as Error).message });
    }
  });

  app.delete('/api/sources/index', extractLimiter, async (req, res) => {
    await removeIndex(String(req.body?.url || ''));
    invalidateIptvCache();
    res.json({ ok: true });
  });

  app.post('/api/sources/item', extractLimiter, async (req, res) => {
    try {
      await assertSafePublicUrl(String(req.body?.url || ''));
      await addSource(req.body);
      invalidateIptvCache();
      res.json({ ok: true });
    } catch (err) {
      res.status(400).json({ ok: false, error: (err as Error).message });
    }
  });

  app.delete('/api/sources/item', extractLimiter, async (req, res) => {
    await removeSource(String(req.body?.url || ''));
    invalidateIptvCache();
    res.json({ ok: true });
  });

  app.post('/api/sources/mature', extractLimiter, async (req, res) => {
    await toggleMatureSources(String(req.body?.indexUrl || DEFAULT_INDEX_URL), Boolean(req.body?.enable));
    invalidateIptvCache();
    res.json({ ok: true });
  });

  app.post('/api/sources/refresh', extractLimiter, async (req, res) => {
    const type = typeof req.body?.type === 'string' ? req.body.type : undefined;
    const changed = await refreshAllSources(type);
    if (changed) invalidateIptvCache();
    res.json({ ok: true, changed });
  });

  app.get('/api/sources/preview-index', extractLimiter, async (req, res) => {
    try {
      const url = String(req.query.url || DEFAULT_INDEX_URL);
      await assertSafePublicUrl(url);
      res.json({ listed: await fetchIndex(url) });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.get('/api/sites', apiLimiter, async (_req, res) => {
    const [sites, deeplinks] = await Promise.all([getSitesData(), getDeeplinks()]);
    res.setHeader('Cache-Control', 'private, max-age=120');
    res.json({ ...sites, deeplinks });
  });

  app.post('/api/sites/resolve', apiLimiter, async (req, res) => {
    const { siteUrl, key, vars } = req.body as {
      siteUrl: string;
      key: 'movie' | 'tv' | 'episode' | 'anime';
      vars: Record<string, string>;
    };
    const [resolved, rules] = await Promise.all([resolveDeeplink(siteUrl, key, vars || {}), getSiteRules(siteUrl)]);
    res.json({ url: resolved, rules });
  });

  // ---- Catalog & Discovery ----
  app.get('/api/catalog/meta', apiLimiter, async (req, res) => {
    const region = String(req.query.region || 'US').toUpperCase().slice(0, 2);
    const aioUrl = String(req.query.aioUrl || '');
    if (aioUrl) await assertSafePublicUrl(aioUrl).catch(() => undefined);
    const aioRows = aioUrl ? await getAioHomeRows(aioUrl) : [];
    res.setHeader('Cache-Control', 'private, max-age=300');
    res.json({
      genres: GENRES,
      languages: languagesForRegion(region),
      services: servicesForRegion(region),
      aioRows
    });
  });

  app.get('/api/catalog/list', apiLimiter, async (req, res) => {
    const type = req.query.type === 'series' ? 'series' : 'movie';
    const extra = String(req.query.extra || '').slice(0, 200);
    const region = String(req.query.region || 'US').slice(0, 2);
    const aioUrl = String(req.query.aioUrl || '');
    const items = await getCatalogList(type, extra, region, aioUrl);
    res.setHeader('Cache-Control', extra.startsWith('search=') ? 'private, max-age=60' : 'private, max-age=300');
    res.json({ items });
  });

  app.get('/api/catalog/brands', apiLimiter, async (req, res) => {
    const platform = String(req.query.platform || 'studios').slice(0, 32);
    res.setHeader('Cache-Control', 'private, max-age=600');
    res.json({ brands: await getBrands(platform) });
  });

  app.get('/api/catalog/title/:type/:id', apiLimiter, async (req, res) => {
    const type = req.params.type === 'series' ? 'series' : 'movie';
    const id = req.params.id.slice(0, 32);
    const country = String(req.query.region || 'US').slice(0, 2);
    const aioUrl = String(req.query.aioUrl || '');
    const title = await getTitleDetail(type, id, country, aioUrl);
    if (!title) {
      res.status(404).json({ error: 'Title not found' });
      return;
    }
    res.setHeader('Cache-Control', 'private, max-age=300');
    res.json({ title });
  });

  app.get('/api/catalog/recs/:type/:id', apiLimiter, async (req, res) => {
    const type = req.params.type === 'series' ? 'series' : 'movie';
    res.setHeader('Cache-Control', 'private, max-age=600');
    res.json({ items: await getRecommendations(req.params.id.slice(0, 32), type) });
  });

  app.get('/api/catalog/skips', apiLimiter, async (req, res) => {
    const skips = await getSkipTimes(
      String(req.query.tmdb || '').slice(0, 20),
      String(req.query.imdb || '').slice(0, 20),
      req.query.anime === 'true',
      Number(req.query.season || 0),
      Number(req.query.episode || 0)
    );
    res.setHeader('Cache-Control', 'private, max-age=600');
    res.json({ skips });
  });

  app.get('/api/catalog/anime-ids', apiLimiter, async (req, res) => {
    const ids = await getAnimeEntryIds(
      String(req.query.imdb || '').slice(0, 20),
      Number(req.query.season || 1),
      Number(req.query.episode || 1)
    );
    res.json({ ids });
  });

  app.get('/api/sports', apiLimiter, async (req, res) => {
    res.setHeader('Cache-Control', 'private, max-age=120');
    res.json({ events: await getSportsEvents(String(req.query.region || 'US').slice(0, 2)) });
  });

  // ---- IPTV & Stalker ----
  app.get('/api/iptv/channels', apiLimiter, async (req, res) => {
    const adult = req.query.adult === 'true';
    const hideDead = req.query.hideDead !== 'false';
    const channels = await getAllChannels(adult, hideDead);
    res.setHeader('Cache-Control', 'private, max-age=60');
    res.json({
      channels,
      hiddenCount: getHiddenChannels(adult).length,
      customPlaylists: getCustomPlaylists(),
      sweep: getSweepProgress()
    });
  });

  app.get('/api/iptv/hidden', apiLimiter, (req, res) => {
    res.json({ channels: getHiddenChannels(req.query.adult === 'true') });
  });

  app.post('/api/iptv/restore', extractLimiter, async (req, res) => {
    await restoreChannel(typeof req.body?.url === 'string' ? req.body.url : undefined);
    res.json({ ok: true });
  });

  app.post('/api/iptv/played', apiLimiter, async (req, res) => {
    if (typeof req.body?.url === 'string') await markChannelPlayed(req.body.url);
    res.json({ ok: true });
  });

  app.post('/api/iptv/sweep', extractLimiter, async (req, res) => {
    res.json(await checkChannelSweep(Boolean(req.body?.force)));
  });

  app.get('/api/iptv/sweep', apiLimiter, (_req, res) => {
    res.json(getSweepProgress());
  });

  app.post('/api/iptv/playlist', extractLimiter, async (req, res) => {
    try {
      const { url, name } = req.body as { url: string; name: string };
      await assertSafePublicUrl(url);
      res.json({ ok: true, ...(await addCustomPlaylistOrStream(url, name)) });
    } catch (err) {
      res.status(400).json({ ok: false, error: (err as Error).message });
    }
  });

  app.post('/api/iptv/xtream', extractLimiter, async (req, res) => {
    try {
      const { server, username, password, name } = req.body as { server: string; username: string; password: string; name: string };
      await assertSafePublicUrl(server);
      res.json({ ok: true, ...(await addXtreamPlaylist(server, username, password, name)) });
    } catch (err) {
      res.status(400).json({ ok: false, error: (err as Error).message });
    }
  });

  app.post('/api/iptv/stalker', extractLimiter, async (req, res) => {
    try {
      const { portal, mac, name } = req.body as { portal: string; mac: string; name: string };
      const account = buildStalkerAccount(portal, mac);
      if (!account) {
        res.status(400).json({ ok: false, error: 'Invalid MAC address' });
        return;
      }
      await assertSafePublicUrl(account);
      res.json({ ok: true, ...(await addCustomPlaylistOrStream(account, name || 'Stalker')) });
    } catch (err) {
      res.status(400).json({ ok: false, error: (err as Error).message });
    }
  });

  app.delete('/api/iptv/playlist', extractLimiter, async (req, res) => {
    await removeCustomPlaylist(String(req.body?.url || ''));
    res.json({ ok: true });
  });

  app.post('/api/iptv/resolve', apiLimiter, async (req, res) => {
    try {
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
      await assertSafePublicUrl(target);
      const headers: Record<string, string> = {};
      if (ua) headers['user-agent'] = ua;
      if (ref) headers.referer = ref;
      const { proxiedUrl, isHls } = buildProxiedUrl(target, headers);
      res.json({ directUrl: target, proxiedUrl, isHls });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  // ---- Subtitles ----
  app.get('/api/subtitles/search', apiLimiter, async (req, res) => {
    const imdb = String(req.query.imdb || '');
    if (!/^tt\d{1,10}$/.test(imdb)) {
      res.status(400).json({ error: 'Valid IMDb id required' });
      return;
    }
    const addonUrl = String(req.query.addonUrl || '');
    if (addonUrl) {
      try {
        await assertSafePublicUrl(addonUrl);
      } catch {
        res.status(400).json({ error: 'Invalid addon URL' });
        return;
      }
    }
    const results = await searchAllSubtitles({
      imdb,
      season: Number(req.query.season || 0),
      episode: Number(req.query.episode || 0),
      lang: String(req.query.lang || 'eng').slice(0, 8),
      addonUrl,
      subdlKey: String(req.query.subdlKey || '').slice(0, 64)
    });
    res.json({ results });
  });

  app.get('/api/subtitles/vtt', apiLimiter, async (req, res) => {
    try {
      const url = String(req.query.url || '');
      await assertSafePublicUrl(url);
      const vtt = await fetchAndConvertSubtitle({
        url,
        encoding: String(req.query.encoding || '').slice(0, 32),
        lang: String(req.query.lang || 'eng').slice(0, 8),
        season: Number(req.query.season || 0),
        episode: Number(req.query.episode || 0)
      });
      res.setHeader('Content-Type', 'text/vtt; charset=utf-8');
      res.setHeader('Cache-Control', 'private, max-age=3600');
      if (req.query.download === '1') {
        res.setHeader('Content-Disposition', 'attachment; filename="subtitles.vtt"');
      }
      res.send(vtt);
    } catch (err) {
      res.status(502).send(`Subtitle error: ${(err as Error).message}`);
    }
  });

  // ---- Zero-Browser Native Extractor & Stateless Signed Stream Proxy ----
  app.post('/api/extract/start', extractLimiter, async (req, res) => {
    try {
      const url = String(req.body?.url || '');
      await assertSafePublicUrl(url);
      const result = await runNativeExtraction({
        url,
        siteName: String(req.body?.siteName || '').slice(0, 80),
        adBlock: req.body?.adBlock !== false
      });
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.get('/api/extract/:id', apiLimiter, (req, res) => {
    const s = getExtractionResult(req.params.id.slice(0, 32));
    if (!s) {
      res.status(404).json({ error: 'Not cached' });
      return;
    }
    res.json(s);
  });

  app.post('/api/extract/:id/click', extractLimiter, async (req, res) => {
    const target = String(req.body?.key || '');
    try {
      await assertSafePublicUrl(target);
      res.json(await runNativeExtraction({ url: target, siteName: 'Mirror', adBlock: true }));
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.delete('/api/extract/:id', (_req, res) => {
    res.json({ ok: true });
  });

  app.post('/api/proxy/session', apiLimiter, async (req, res) => {
    try {
      const url = String(req.body?.url || '');
      await assertSafePublicUrl(url);
      const headers = (req.body?.headers && typeof req.body.headers === 'object' ? req.body.headers : {}) as Record<string, string>;
      res.json(buildProxiedUrl(url, headers));
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.get('/api/proxy/m3u8', proxyLimiter, handleProxyM3u8);
  app.get('/api/proxy/seg', proxyLimiter, handleProxySegment);
  app.get('/api/web-proxy', apiLimiter, handleWebProxy);
  app.all('/api/web-proxy/relay', proxyLimiter, handleWebProxyRelay);
  app.post('/api/web-proxy/url', apiLimiter, async (req, res) => {
    try {
      const url = String(req.body?.url || '');
      await assertSafePublicUrl(url);
      res.json({ proxyUrl: buildWebProxyUrl(url, typeof req.body?.referer === 'string' ? req.body.referer : undefined) });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  // ---- AdBlock ----
  app.post('/api/adblock/refresh', extractLimiter, async (_req, res) => {
    const ok = await refreshAdBlock();
    res.json({ ok, ...adBlockStats() });
  });

  // ---- Watch Trackers ----
  app.post('/api/trackers/simkl/code', extractLimiter, async (_req, res) => res.json(await simklNewCode()));
  app.post('/api/trackers/simkl/check', apiLimiter, async (req, res) => res.json(await simklCheckCode(String(req.body?.deviceCode || ''))));
  app.post('/api/trackers/simkl/scrobble', apiLimiter, async (req, res) => res.json(await simklScrobble(req.body)));
  app.post('/api/trackers/punchplay/code', extractLimiter, async (_req, res) => res.json(await punchPlayNewCode()));
  app.post('/api/trackers/punchplay/check', apiLimiter, async (req, res) =>
    res.json(await punchPlayCheckCode(String(req.body?.deviceCode || ''), String(req.body?.deviceId || 'orso-ios')))
  );
  app.post('/api/trackers/punchplay/scrobble', apiLimiter, async (req, res) => res.json(await punchPlayScrobble(req.body)));
  app.post('/api/trackers/mal/token', extractLimiter, async (req, res) =>
    res.json(await malExchangeCode(req.body.code, req.body.verifier, req.body.redirectUri))
  );
  app.post('/api/trackers/mal/progress', apiLimiter, async (req, res) =>
    res.json(await malUpdateProgress(req.body.token, Number(req.body.malId), Number(req.body.episode)))
  );
  app.post('/api/trackers/anilist/progress', apiLimiter, async (req, res) =>
    res.json(await anilistUpdateProgress(req.body.token, Number(req.body.anilistId), Number(req.body.episode)))
  );

  // ---- Serve built SPA in production with immutable asset caching ----
  const clientDist = path.resolve(__dirname, '../../client/dist');
  try {
    await fs.access(clientDist);
    app.use(
      '/assets',
      express.static(path.join(clientDist, 'assets'), {
        maxAge: '1y',
        immutable: true,
        etag: true
      })
    );
    app.use(express.static(clientDist, { maxAge: '10m', etag: true }));
    app.get('*', (_req, res) => {
      res.setHeader('Cache-Control', 'no-cache');
      res.sendFile(path.join(clientDist, 'index.html'));
    });
  } catch {
    // Dev mode: Vite serves frontend
  }

  const server = app.listen(PORT, '0.0.0.0', () => {
    console.log(`[Orso Stream] Native Stateless Engine listening on :${PORT}`);
  });
  server.keepAliveTimeout = 65_000;
  server.headersTimeout = 66_000;
}

void bootstrap();
