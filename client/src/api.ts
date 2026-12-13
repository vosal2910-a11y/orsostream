import type { ChannelItem, SiteEntry, SportsEvent, TitleItem } from './types';

const getCache = new Map<string, { ts: number; val: unknown }>();
const inflight = new Map<string, Promise<unknown>>();

async function req<T>(url: string, init?: RequestInit, ttlMs = 0): Promise<T> {
  const isGet = !init?.method || init.method.toUpperCase() === 'GET';
  if (isGet && ttlMs > 0) {
    const hit = getCache.get(url);
    if (hit && Date.now() - hit.ts < ttlMs) return hit.val as T;
  }
  const run = async (): Promise<T> => {
    const res = await fetch(url, {
      ...init,
      headers: {
        'Content-Type': 'application/json',
        ...(init?.headers || {})
      }
    });
    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      throw new Error(errText || `HTTP ${res.status}`);
    }
    const data = (await res.json()) as T;
    if (isGet && ttlMs > 0) {
      if (getCache.size > 120) {
        const oldest = getCache.keys().next().value;
        if (oldest) getCache.delete(oldest);
      }
      getCache.set(url, { ts: Date.now(), val: data });
    }
    return data;
  };
  if (isGet) {
    const pending = inflight.get(url);
    if (pending) return pending as Promise<T>;
    const p = run().finally(() => inflight.delete(url));
    inflight.set(url, p);
    return p;
  }
  return run();
}

export function clearClientApiCache(): void {
  getCache.clear();
}

export const api = {
  health: () => req<{ ok: boolean; playwright: boolean; upstream: UpstreamStatus }>('/api/health'),
  upstreamStatus: () => req<UpstreamStatus>('/api/upstream/status'),
  checkUpstream: () => req<UpstreamStatus>('/api/upstream/check', { method: 'POST' }),

  sources: () =>
    req<{
      defaultIndex: string;
      indexes: string[];
      sources: SourceItem[];
      indexListings: Record<string, SourceItem[]>;
    }>('/api/sources'),
  addIndex: (url: string, addDefaults: boolean) =>
    req<{ ok: boolean; listed: SourceItem[]; addedCount: number }>('/api/sources/index', {
      method: 'POST',
      body: JSON.stringify({ url, addDefaults })
    }),
  removeIndex: (url: string) =>
    req<{ ok: boolean }>('/api/sources/index', { method: 'DELETE', body: JSON.stringify({ url }) }),
  addSource: (item: SourceItem) =>
    req<{ ok: boolean }>('/api/sources/item', { method: 'POST', body: JSON.stringify(item) }),
  removeSource: (url: string) =>
    req<{ ok: boolean }>('/api/sources/item', { method: 'DELETE', body: JSON.stringify({ url }) }),
  refreshSources: (type?: string) =>
    req<{ ok: boolean; changed: boolean }>('/api/sources/refresh', {
      method: 'POST',
      body: JSON.stringify({ type })
    }),
  toggleMature: (indexUrl: string, enable: boolean) =>
    req<{ ok: boolean }>('/api/sources/mature', {
      method: 'POST',
      body: JSON.stringify({ indexUrl, enable })
    }),

  sites: () =>
    req<{
      rows: Record<string, SiteEntry[]>;
      languages: Record<string, SiteEntry[]>;
      deeplinks: Record<string, Record<string, unknown>>;
    }>('/api/sites', undefined, 120_000),

  resolveSiteUrl: (siteUrl: string, key: 'movie' | 'tv' | 'episode' | 'anime', vars: Record<string, string>) =>
    req<{ url: string | null; rules: Record<string, unknown> | null }>('/api/sites/resolve', {
      method: 'POST',
      body: JSON.stringify({ siteUrl, key, vars })
    }),

  catalogMeta: (region: string, aioUrl: string) =>
    req<{
      genres: string[];
      languages: string[];
      services: Array<{ id: string; name: string; color: string }>;
      aioRows: Array<{ type: string; id: string; name: string }>;
    }>(`/api/catalog/meta?region=${encodeURIComponent(region)}&aioUrl=${encodeURIComponent(aioUrl)}`, undefined, 300_000),

  catalogList: (type: 'movie' | 'series', extra: string, region: string, aioUrl = '') =>
    req<{ items: TitleItem[] }>(
      `/api/catalog/list?type=${type}&extra=${encodeURIComponent(extra)}&region=${encodeURIComponent(region)}&aioUrl=${encodeURIComponent(aioUrl)}`,
      undefined,
      extra.startsWith('search=') ? 60_000 : 300_000
    ),

  brands: (platform: string) =>
    req<{
      brands: Array<{
        id: string;
        name: string;
        color: string;
        groups: Array<{ id: string; name: string }>;
        titles: TitleItem[];
      }>;
    }>(`/api/catalog/brands?platform=${encodeURIComponent(platform)}`, undefined, 600_000),

  titleDetail: (type: 'movie' | 'series', id: string, region: string, aioUrl = '') =>
    req<{ title: TitleItem }>(
      `/api/catalog/title/${type}/${encodeURIComponent(id)}?region=${encodeURIComponent(region)}&aioUrl=${encodeURIComponent(aioUrl)}`,
      undefined,
      300_000
    ),

  recs: (type: 'movie' | 'series', id: string) =>
    req<{ items: TitleItem[] }>(`/api/catalog/recs/${type}/${encodeURIComponent(id)}`, undefined, 600_000),

  skips: (tmdb: string, imdb: string, anime: boolean, season = 0, episode = 0) =>
    req<{ skips: Array<{ kind: 'intro' | 'recap' | 'credits' | 'preview'; startMs: number; endMs: number }> }>(
      `/api/catalog/skips?tmdb=${encodeURIComponent(tmdb)}&imdb=${encodeURIComponent(imdb)}&anime=${anime}&season=${season}&episode=${episode}`
    ),

  animeIds: (imdb: string, season: number, episode: number) =>
    req<{ ids: Record<string, string> }>(`/api/catalog/anime-ids?imdb=${encodeURIComponent(imdb)}&season=${season}&episode=${episode}`),

  sports: (region: string) => req<{ events: SportsEvent[] }>(`/api/sports?region=${encodeURIComponent(region)}`),

  iptvChannels: (adult: boolean, hideDead: boolean) =>
    req<{
      channels: ChannelItem[];
      hiddenCount: number;
      customPlaylists: Array<{ url: string; name: string; isSingleStream: boolean }>;
      sweep: { sweeping: boolean; done: number; total: number };
    }>(`/api/iptv/channels?adult=${adult}&hideDead=${hideDead}`),

  iptvHidden: (adult: boolean) => req<{ channels: ChannelItem[] }>(`/api/iptv/hidden?adult=${adult}`),
  iptvRestore: (url?: string) => req<{ ok: boolean }>('/api/iptv/restore', { method: 'POST', body: JSON.stringify({ url }) }),
  iptvPlayed: (url: string) => req<{ ok: boolean }>('/api/iptv/played', { method: 'POST', body: JSON.stringify({ url }) }),
  iptvSweep: (force = false) =>
    req<{ sweeping: boolean; done: number; total: number }>('/api/iptv/sweep', {
      method: 'POST',
      body: JSON.stringify({ force })
    }),
  iptvAddPlaylist: (url: string, name: string) =>
    req<{ ok: boolean; count: number }>('/api/iptv/playlist', { method: 'POST', body: JSON.stringify({ url, name }) }),
  iptvAddXtream: (server: string, username: string, password: string, name: string) =>
    req<{ ok: boolean; count: number }>('/api/iptv/xtream', {
      method: 'POST',
      body: JSON.stringify({ server, username, password, name })
    }),
  iptvAddStalker: (portal: string, mac: string, name: string) =>
    req<{ ok: boolean; count: number }>('/api/iptv/stalker', {
      method: 'POST',
      body: JSON.stringify({ portal, mac, name })
    }),
  iptvRemovePlaylist: (url: string) =>
    req<{ ok: boolean }>('/api/iptv/playlist', { method: 'DELETE', body: JSON.stringify({ url }) }),
  iptvResolve: (url: string, ua = '', ref = '') =>
    req<{ directUrl: string; proxiedUrl: string; sid: string; isHls: boolean }>('/api/iptv/resolve', {
      method: 'POST',
      body: JSON.stringify({ url, ua, ref })
    }),

  searchSubtitles: (imdb: string, season: number, episode: number, lang: string, addonUrl = '', subdlKey = '') =>
    req<{
      results: Array<{
        url: string;
        lang: string;
        release: string;
        encoding: string;
        source: string;
        downloads: number;
        hearingImpaired: boolean;
        ai: boolean;
      }>;
    }>(
      `/api/subtitles/search?imdb=${encodeURIComponent(imdb)}&season=${season}&episode=${episode}&lang=${encodeURIComponent(lang)}&addonUrl=${encodeURIComponent(addonUrl)}&subdlKey=${encodeURIComponent(subdlKey)}`
    ),

  startExtraction: (payload: {
    url: string;
    siteName: string;
    query?: string;
    season?: number;
    episode?: number;
    audio?: string;
    lightPages?: boolean;
    adBlock?: boolean;
  }) =>
    req<ExtractionState>('/api/extract/start', {
      method: 'POST',
      body: JSON.stringify(payload)
    }),
  pollExtraction: (id: string) => req<ExtractionState>(`/api/extract/${id}`),
  clickExtraction: (id: string, kind: string, key: string) =>
    req<{ ok: boolean }>(`/api/extract/${id}/click`, { method: 'POST', body: JSON.stringify({ kind, key }) }),
  closeExtraction: (id: string) => req<{ ok: boolean }>(`/api/extract/${id}`, { method: 'DELETE' }),

  createProxySession: (url: string, headers: Record<string, string> = {}) =>
    req<{ sid: string; proxiedUrl: string; isHls: boolean }>('/api/proxy/session', {
      method: 'POST',
      body: JSON.stringify({ url, headers })
    }),

  getWebProxyUrl: (url: string, referer?: string) =>
    req<{ proxyUrl: string }>('/api/web-proxy/url', {
      method: 'POST',
      body: JSON.stringify({ url, referer })
    }),

  simklNewCode: () => req<{ user_code: string; device_code: string; verification_uri: string; interval: number }>('/api/trackers/simkl/code', { method: 'POST' }),
  simklCheck: (deviceCode: string) => req<{ status: number; data: { access_token?: string; error?: string } }>('/api/trackers/simkl/check', { method: 'POST', body: JSON.stringify({ deviceCode }) }),
  simklScrobble: (payload: unknown) => req('/api/trackers/simkl/scrobble', { method: 'POST', body: JSON.stringify(payload) }),

  punchPlayNewCode: () => req<{ user_code: string; device_code: string; verification_uri: string }>('/api/trackers/punchplay/code', { method: 'POST' }),
  punchPlayCheck: (deviceCode: string) => req<{ status: number; data: { access_token?: string; error?: string } }>('/api/trackers/punchplay/check', { method: 'POST', body: JSON.stringify({ deviceCode }) }),
  punchPlayScrobble: (payload: unknown) => req('/api/trackers/punchplay/scrobble', { method: 'POST', body: JSON.stringify(payload) }),

  malProgress: (token: string, malId: number, episode: number) =>
    req('/api/trackers/mal/progress', { method: 'POST', body: JSON.stringify({ token, malId, episode }) }),
  anilistProgress: (token: string, anilistId: number, episode: number) =>
    req('/api/trackers/anilist/progress', { method: 'POST', body: JSON.stringify({ token, anilistId, episode }) })
};

export interface SourceItem {
  id: string;
  name: string;
  description: string;
  type: string;
  url: string;
  languages: string;
  index: string;
  adult: boolean;
  default: boolean;
}

export interface UpstreamStatus {
  orsoVersion: string;
  trackedVersion: string;
  trackedTag: string;
  trackedCommit: string;
  latestUpstreamTag: string;
  latestUpstreamVersion: string;
  latestUpstreamCommit: string;
  hasNewUpstreamRelease: boolean;
  hasNewUpstreamCommit: boolean;
  releaseNotes: string;
  lastCheckedAt: string;
  scriptsLastSyncedAt: string;
  scriptsReady: boolean;
}

export interface ExtractionState {
  id: string;
  targetUrl?: string;
  siteName?: string;
  status: 'starting' | 'loading' | 'searching' | 'playing' | 'found' | 'cloudflare_blocked' | 'manual_required' | 'failed';
  stepMessage: string;
  playwrightAvailable: boolean;
  streams?: Array<{ url: string; proxiedUrl: string; sid: string; dash: boolean; master: boolean }>;
  bestStream: { url: string; proxiedUrl: string; sid: string; dash: boolean; master: boolean } | null;
  subtitles?: Array<{ url: string; label: string }>;
  servers?: Array<{ label: string; key: string; active?: boolean }>;
  qualities?: Array<{ label: string; key: string; active?: boolean }>;
  audios?: Array<{ label: string; key: string; active?: boolean }>;
  error?: string;
}
