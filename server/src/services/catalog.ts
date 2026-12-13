import { getMem, setMem } from '../utils/cache.js';
import { cachedFetch, fetchText } from '../utils/http.js';

const CINEMETA = 'https://v3-cinemeta.strem.io';
const KITSU = 'https://anime-kitsu.strem.fun';
const TMDB_ADDON = 'https://tmdb.elfhosted.com';
const PLATFORMS_ADDON = 'https://7a82163c306e-stremio-netflix-catalog-addon.baby-beamup.club';
const DEFAULT_AIO = 'https://aiometadata.elfhosted.com/stremio/c4de7c76-33cf-4043-bea0-aa539117a10d';
const SCRAPER_LANGS = 'https://raw.githubusercontent.com/AnantPlay/scraper/main/languages/';
const SCRAPER_BRANDS = 'https://raw.githubusercontent.com/AnantPlay/scraper/main/brands/';
const SCRAPER_COLLECTIONS = 'https://raw.githubusercontent.com/AnantPlay/scraper/main/collections.json';
const TTL_6H = 6 * 3600 * 1000;
const TTL_24H = 24 * 3600 * 1000;

export const GENRES = [
  'Action', 'Adventure', 'Animation', 'Biography', 'Comedy', 'Crime', 'Documentary', 'Drama', 'Family',
  'Fantasy', 'History', 'Horror', 'Mystery', 'Romance', 'Sci-Fi', 'Sport', 'Thriller', 'War', 'Western'
];

export const SERVICES = [
  { id: 'nfx', name: 'Netflix', color: '#E50914', rule: '' },
  { id: 'amp', name: 'Prime Video', color: '#1A98FF', rule: '' },
  { id: 'dnp', name: 'Disney+', color: '#4E8DFF', rule: '!IN' },
  { id: 'jhs', name: 'Hotstar+', color: '#E6399B', rule: 'IN' },
  { id: 'hbm', name: 'HBO Max', color: '#9B6BFF', rule: '' },
  { id: 'atp', name: 'Apple TV+', color: '#FFFFFF', rule: '' },
  { id: 'zee', name: 'Zee5', color: '#B36BFF', rule: 'IN' },
  { id: 'hlu', name: 'Hulu', color: '#1CE783', rule: 'US' },
  { id: 'pcp', name: 'Peacock', color: '#FFD21F', rule: 'US' },
  { id: 'pmp', name: 'Paramount+', color: '#3D8BFF', rule: '' },
  { id: 'cru', name: 'Crunchyroll', color: '#F47521', rule: '' }
];

const LOCAL_LANGS: Record<string, string[]> = {
  IN: ['Hindi', 'Tamil', 'Telugu', 'Malayalam', 'Kannada', 'Bengali', 'Marathi', 'Punjabi', 'Gujarati'],
  PK: ['Urdu', 'Punjabi'], BD: ['Bengali'], LK: ['Sinhalese', 'Tamil'], NP: ['Nepali', 'Hindi'],
  JP: ['Japanese'], KR: ['Korean'], CN: ['Mandarin'], TW: ['Mandarin'], HK: ['Mandarin'],
  SG: ['Mandarin', 'Malay', 'Tamil'], TH: ['Thai'], VN: ['Vietnamese'], ID: ['Indonesian'],
  MY: ['Malay', 'Mandarin', 'Tamil'], PH: ['Tagalog'], TR: ['Turkish'], IR: ['Persian'],
  IL: ['Hebrew'], SA: ['Arabic'], AE: ['Arabic'], EG: ['Arabic'], MA: ['Arabic', 'French'],
  DZ: ['Arabic', 'French'], TN: ['Arabic', 'French'], IQ: ['Arabic', 'Kurdish'],
  RU: ['Russian'], UA: ['Ukrainian'], PL: ['Polish'], CZ: ['Czech'], HU: ['Hungarian'],
  RO: ['Romanian'], GR: ['Greek'], DE: ['German'], AT: ['German'], CH: ['German', 'French', 'Italian'],
  FR: ['French'], BE: ['French', 'Dutch'], NL: ['Dutch'], IT: ['Italian'],
  ES: ['Spanish', 'Catalan'], MX: ['Spanish'], AR: ['Spanish'], CO: ['Spanish'], CL: ['Spanish'],
  PT: ['Portuguese'], BR: ['Portuguese'], SE: ['Swedish'], NO: ['Norwegian'], DK: ['Danish'],
  FI: ['Finnish'], GB: ['English'], US: ['English'], CA: ['English', 'French'], AU: ['English'],
  NZ: ['English'], IE: ['English', 'Irish']
};

const ADDON_NAMES: Record<string, string> = {
  Sinhalese: 'Sinhala',
  Mandarin: 'Chinese',
  Dutch: 'Dutch; Flemish',
  Catalan: 'Catalan; Valencian',
  Gujarati: ''
};

export interface EpisodeItem {
  season: number;
  number: number;
  title: string;
  overview: string;
  thumb: string;
}

export interface PersonItem {
  name: string;
  role: string;
  photo: string;
}

export interface TitleItem {
  id: string;
  tmdb: string;
  type: 'movie' | 'series';
  name: string;
  year: string;
  rating: string;
  poster: string;
  background: string;
  overview: string;
  runtime: string;
  genres: string;
  cast: string;
  director: string;
  writer: string;
  country: string;
  awards: string;
  status: string;
  trailer: string;
  logo: string;
  age: string;
  rt: string;
  people: PersonItem[];
  released: string;
  anime: boolean;
  tags: string;
  pop: number;
  votes: number;
  episodes: EpisodeItem[];
}

export function languagesForRegion(country: string): string[] {
  return LOCAL_LANGS[country.toUpperCase()] ?? [];
}

export function servicesForRegion(region: string) {
  const reg = region.toUpperCase();
  return SERVICES.filter((s) => {
    if (!s.rule) return true;
    if (s.rule.startsWith('!')) return s.rule.slice(1) !== reg;
    return s.rule === reg;
  });
}

function startYear(releaseInfo: string): number {
  const m = /\d{4}/.exec(releaseInfo || '');
  return m ? parseInt(m[0], 10) : 0;
}

function isUpcoming(t: { released: string; year: string }): boolean {
  const today = new Date().toISOString().slice(0, 10);
  if (t.released && t.released.length >= 10) {
    return t.released.slice(0, 10) > today;
  }
  return startYear(t.year) > new Date().getUTCFullYear();
}

function filterReleased<T extends { released: string; year: string }>(list: T[]): T[] {
  const year = new Date().getUTCFullYear();
  let dated = 0;
  for (const t of list) if (t.released && t.released.length >= 10) dated++;
  const days = dated * 5 >= list.length * 4;
  return list.filter((t) => !(isUpcoming(t) || (days && t.released.length < 10 && startYear(t.year) === year)));
}

function joined(arr: unknown, max: number): string {
  if (!Array.isArray(arr)) return '';
  return arr.map((x) => String(x || '').trim()).filter(Boolean).slice(0, max).join(', ');
}

function parseMeta(o: Record<string, unknown>, type: 'movie' | 'series'): TitleItem {
  const rawGenres = Array.isArray(o.genres) ? o.genres : Array.isArray(o.genre) ? o.genre : [];
  const genreNames = [...new Set(rawGenres.map((x) => String(x)).filter(Boolean))];
  const trailers = Array.isArray(o.trailers) ? o.trailers : [];
  const trailer = trailers[0] && typeof trailers[0] === 'object' ? String((trailers[0] as Record<string, unknown>).source ?? '') : '';
  const videos = Array.isArray(o.videos) ? o.videos : [];
  const episodes: EpisodeItem[] = [];
  for (const v of videos) {
    if (!v || typeof v !== 'object') continue;
    const vo = v as Record<string, unknown>;
    const hasImdb = vo.imdbSeason != null && vo.imdbEpisode != null;
    const season = Number(hasImdb ? vo.imdbSeason : vo.season ?? 0);
    const number = Number(hasImdb ? vo.imdbEpisode : vo.episode ?? vo.number ?? 0);
    if (season < 1 || number < 1) continue;
    episodes.push({
      season,
      number,
      title: String(vo.name ?? vo.title ?? ''),
      overview: String(vo.overview ?? vo.description ?? ''),
      thumb: String(vo.thumbnail ?? '')
    });
  }
  const moviedbId = Number(o.moviedb_id ?? 0);
  const rawId = String(o.id ?? '');
  const tmdb = moviedbId > 0 ? String(moviedbId) : rawId.startsWith('tmdb:') ? rawId.slice(5) : '';
  const people: PersonItem[] = [];
  if (Array.isArray(o.app_extras?.valueOf()) || Array.isArray((o as Record<string, unknown>).cast)) {
    const appExtras = o.app_extras as Record<string, unknown> | undefined;
    if (appExtras && Array.isArray(appExtras.cast)) {
      for (const p of appExtras.cast.slice(0, 15)) {
        if (p && typeof p === 'object') {
          const po = p as Record<string, unknown>;
          if (po.name) {
            people.push({
              name: String(po.name),
              role: String(po.character ?? po.role ?? ''),
              photo: String(po.photo ?? '')
            });
          }
        }
      }
    }
  }
  return {
    id: rawId,
    tmdb,
    type,
    name: String(o.name ?? ''),
    year: String(o.releaseInfo ?? o.year ?? ''),
    rating: String(o.imdbRating ?? ''),
    poster: String(o.poster ?? '').replace('/poster/small/', '/poster/medium/'),
    background: String(o.background ?? ''),
    overview: String(o.description ?? ''),
    runtime: String(o.runtime ?? ''),
    genres: genreNames.join(' · '),
    cast: joined(o.cast, 6),
    director: joined(o.director, 3),
    writer: joined(o.writer, 3),
    country: String(o.country ?? ''),
    awards: String(o.awards ?? ''),
    status: String(o.status ?? ''),
    trailer,
    logo: String(o.logo ?? ''),
    age: '',
    rt: '',
    people,
    released: String(o.released ?? ''),
    anime: false,
    tags: '',
    pop: 0,
    votes: 0,
    episodes
  };
}

function parseBrandTitle(x: Record<string, unknown>): TitleItem | null {
  const id = String(x.id ?? '');
  const name = String(x.name ?? '');
  const released = String(x.date ?? '');
  const year = String(x.year ?? '');
  if (!id.startsWith('tt') || !name || isUpcoming({ released, year })) return null;
  const genres = Array.isArray(x.genres) ? x.genres.map(String).join(' · ') : '';
  const tags = Array.isArray(x.tags) ? x.tags.map(String).join(' ') : '';
  return {
    id,
    tmdb: String(x.tmdb ?? ''),
    type: x.type === 'series' ? 'series' : 'movie',
    name,
    year,
    rating: String(x.rating ?? ''),
    poster: String(x.poster ?? ''),
    background: '',
    overview: '',
    runtime: '',
    genres,
    cast: '',
    director: '',
    writer: '',
    country: '',
    awards: '',
    status: '',
    trailer: '',
    logo: '',
    age: '',
    rt: '',
    people: [],
    released,
    anime: false,
    tags,
    pop: Number(x.pop ?? 0),
    votes: Number(x.votes ?? 0),
    episodes: []
  };
}

function parseList(json: string, type: 'movie' | 'series'): TitleItem[] {
  const out: TitleItem[] = [];
  try {
    const metas = JSON.parse(json).metas;
    if (Array.isArray(metas)) {
      for (const m of metas) {
        const t = parseMeta(m, type);
        if (t.id && t.name) out.push(t);
      }
    }
  } catch {
    // ignore
  }
  return filterReleased(out);
}

function parseTmdb(json: string, type: 'movie' | 'series'): TitleItem[] {
  const out: TitleItem[] = [];
  try {
    const metas = JSON.parse(json).metas;
    if (Array.isArray(metas)) {
      for (const o of metas) {
        const links = Array.isArray(o.links) ? o.links : [];
        let imdb = '';
        for (const l of links) {
          const m = /imdb\.com\/title\/(tt\d+)/.exec(String(l?.url ?? ''));
          if (m) {
            imdb = m[1];
            break;
          }
        }
        if (!imdb || !o.name) continue;
        const t = parseMeta(o, type);
        t.tmdb = String(o.id ?? '').replace(/^tmdb:/, '');
        t.id = imdb;
        t.poster = t.poster.replace('/t/p/w342/', '/t/p/w500/');
        out.push(t);
      }
    }
  } catch {
    // ignore
  }
  return filterReleased(out);
}

function isNewTitle(t: TitleItem, todayMs: number): boolean {
  if (!t.released || t.released.length < 10) return false;
  const ts = Date.parse(t.released.slice(0, 10));
  if (Number.isNaN(ts)) return false;
  const ageDays = (todayMs - ts) / 86400000;
  return ageDays >= 0 && ageDays <= 200;
}

export async function getFreshCatalog(type: 'movie' | 'series'): Promise<TitleItem[]> {
  const now = new Date();
  const todayMs = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  const minYear = new Date(todayMs - 200 * 86400000).getUTCFullYear();
  const found = new Map<string, TitleItem>();
  for (let year = now.getUTCFullYear(); year >= minYear; year--) {
    for (let skip = 0; skip < 100; skip += 50) {
      const path = `${CINEMETA}/catalog/${type}/year/genre=${year}${skip === 0 ? '' : `&skip=${skip}`}.json`;
      const text = await cachedFetch(path, TTL_6H);
      if (!text) continue;
      for (const t of parseList(text, type)) {
        if (isNewTitle(t, todayMs) && !found.has(t.id)) found.set(t.id, t);
      }
    }
  }
  return [...found.values()].sort((a, b) => b.released.localeCompare(a.released));
}

export async function getKitsuCatalog(catalog: string, skips: number[], fromYear = 0): Promise<TitleItem[]> {
  const out = new Map<string, TitleItem>();
  await Promise.all(
    skips.map(async (skip) => {
      const url = `${KITSU}/catalog/anime/${catalog}${skip === 0 ? '' : `/skip=${skip}`}.json`;
      const text = await cachedFetch(url, TTL_6H);
      if (!text) return;
      try {
        const metas = JSON.parse(text).metas;
        if (!Array.isArray(metas)) return;
        for (const o of metas) {
          const imdb = String(o.imdb_id ?? '');
          if (!imdb.startsWith('tt') || startYear(String(o.releaseInfo ?? '')) < fromYear) continue;
          const t = parseMeta(o, o.type === 'movie' ? 'movie' : 'series');
          t.id = imdb;
          t.anime = true;
          if (!out.has(t.id)) out.set(t.id, t);
        }
      } catch {
        // ignore
      }
    })
  );
  return filterReleased([...out.values()]);
}

export async function getRank(type: 'movie' | 'series', spec: string): Promise<TitleItem[]> {
  const [part, lang] = spec.split(':', 2);
  if (!lang) return [];
  const url = `${SCRAPER_LANGS}${encodeURIComponent(lang)}.json`;
  const text = await cachedFetch(url, TTL_6H);
  if (!text) return [];
  try {
    const arr = JSON.parse(text)?.[type]?.[part];
    if (!Array.isArray(arr)) return [];
    const out: TitleItem[] = [];
    for (const o of arr) {
      const t = parseBrandTitle(o);
      if (t) out.push(t);
    }
    return out;
  } catch {
    return [];
  }
}

export async function getLanguageCatalog(type: 'movie' | 'series', rest: string): Promise<TitleItem[]> {
  const [lang, skipStr] = rest.split('&', 2);
  const skip = skipStr && /^skip=\d+$/.test(skipStr) ? parseInt(skipStr.slice(5), 10) : 0;
  const addonName = ADDON_NAMES[lang] ?? lang;
  if (!addonName) {
    const all = await getRank(type, `all:${lang}`);
    return all.slice(skip, skip + 20);
  }
  const url = `${TMDB_ADDON}/catalog/${type}/tmdb.language/genre=${encodeURIComponent(addonName)}${skip ? `&skip=${skip}` : ''}.json`;
  const text = await cachedFetch(url, TTL_6H);
  if (!text) return [];
  return parseTmdb(text, type);
}

export async function getLocalRow(type: 'movie' | 'series', country: string): Promise<TitleItem[]> {
  const langs = languagesForRegion(country).slice(0, 5);
  if (langs.length === 0) return [];
  const lists = await Promise.all(langs.map((l) => getRank(type, `new:${l}`)));
  const out = new Map<string, TitleItem>();
  for (let i = 0; i < 20 && out.size < 30; i++) {
    for (const l of lists) {
      if (l[i] && !out.has(l[i].id)) out.set(l[i].id, l[i]);
    }
  }
  return [...out.values()];
}

export async function getCatalogList(type: 'movie' | 'series', extra: string, region = 'US', aioUrl = ''): Promise<TitleItem[]> {
  const cacheKey = `cat:${type}|${extra}|${region}|${aioUrl ? 'custom' : 'def'}`;
  const mem = getMem<TitleItem[]>(cacheKey, 10 * 60_000);
  if (mem) return mem;

  let res: TitleItem[] = [];
  if (extra.startsWith('aio=')) {
    const base = aioUrl || DEFAULT_AIO;
    const p = extra.slice(4);
    const url = `${base}/catalog/${p}.json`;
    const txt = await cachedFetch(url, TTL_6H);
    if (txt) res = parseAioMetas(txt, type);
  } else if (extra.startsWith('brand=')) {
    const [slug, skipStr] = extra.slice(6).split('&skip=', 2);
    const skip = skipStr ? parseInt(skipStr, 10) : 0;
    const url = `${SCRAPER_BRANDS}${slug}-${Math.floor(skip / 100) + 1}.json`;
    const txt = await cachedFetch(url, TTL_6H);
    if (txt) {
      try {
        const arr = JSON.parse(txt).titles;
        if (Array.isArray(arr)) res = arr.map(parseBrandTitle).filter(Boolean) as TitleItem[];
      } catch {
        // ignore
      }
    }
  } else if (extra.startsWith('local=')) {
    res = await getLocalRow(type, extra.slice(6));
  } else if (extra === 'kids=new') {
    const fresh = await getFreshCatalog(type);
    res = fresh.filter((t) => t.genres.toLowerCase().includes('family'));
  } else if (extra.startsWith('rank=')) {
    res = await getRank(type, extra.slice(5));
  } else if (extra.startsWith('genre=lang:')) {
    res = await getLanguageCatalog(type, extra.slice(11));
  } else if (extra === 'anime=new') {
    const minYear = new Date(Date.now() - 120 * 86400000).getUTCFullYear();
    res = await getKitsuCatalog('kitsu-anime-airing', [0, 40, 60, 80, 100], minYear);
  } else if (extra === 'anime=trending') {
    res = await getKitsuCatalog('kitsu-anime-trending', [0]);
  } else if (extra === 'anime=top') {
    res = await getKitsuCatalog('kitsu-anime-rating', [0, 40, 60]);
  } else if (extra === 'anime=classic') {
    const all = await getKitsuCatalog('kitsu-anime-popular', [0, 40, 60, 80, 100, 120, 140, 160, 180, 200]);
    res = all.filter((t) => {
      const y = startYear(t.year);
      return y > 0 && y < 2000;
    });
  } else if (extra.startsWith('genre=anime-popular')) {
    const m = /skip=(\d+)/.exec(extra);
    const skip = m ? parseInt(m[1], 10) : 0;
    res = await getKitsuCatalog('kitsu-anime-popular', [skip === 0 ? 0 : skip + 20]);
  } else if (extra.startsWith('genre=New')) {
    res = extra.includes('skip=') ? [] : await getFreshCatalog(type);
  } else if (extra.startsWith('genre=platform:')) {
    if (!extra.includes('skip=')) {
      const plat = extra.slice(15).split(':')[0];
      const cfg = Buffer.from(`${plat}::US:0:0:0:`).toString('base64');
      const url = `${PLATFORMS_ADDON}/${encodeURIComponent(cfg)}/catalog/${type}/${plat}.json`;
      const txt = await cachedFetch(url, TTL_6H);
      if (txt) res = parseList(txt, type);
    }
  } else {
    if (extra.startsWith('search=')) {
      const aioRes = await searchAio(type, extra.slice(7), aioUrl);
      if (aioRes && aioRes.length > 0) res = aioRes;
    }
    if (res.length === 0) {
      const url = `${CINEMETA}/catalog/${type}/top${extra ? `/${extra}` : ''}.json`;
      const txt = await (extra.startsWith('search=') ? fetchText(url, { timeoutMs: 10000 }).catch(() => null) : cachedFetch(url, TTL_6H));
      if (txt) res = parseList(txt, type);
    }
  }

  if (res.length > 0) setMem(cacheKey, res);
  return res;
}

function parseAioMetas(json: string, fallbackType: 'movie' | 'series'): TitleItem[] {
  const out: TitleItem[] = [];
  try {
    const metas = JSON.parse(json).metas;
    if (!Array.isArray(metas)) return out;
    for (const o of metas) {
      const id = String(o.imdb_id ?? o.id ?? '');
      if (!id.startsWith('tt')) continue;
      const t = parseMeta(o, o.type === 'series' ? 'series' : o.type === 'movie' ? 'movie' : fallbackType);
      t.id = id;
      if (o.tmdb_id) t.tmdb = String(o.tmdb_id);
      if (t.name) out.push(t);
    }
  } catch {
    // ignore
  }
  return filterReleased(out);
}

async function searchAio(type: 'movie' | 'series', query: string, customBase = ''): Promise<TitleItem[] | null> {
  const base = customBase || DEFAULT_AIO;
  try {
    const mRaw = await cachedFetch(`${base}/manifest.json`, TTL_6H);
    if (!mRaw) return null;
    const cats = JSON.parse(mRaw).catalogs as Array<{ type?: string; id?: string }> | undefined;
    const cat = cats?.find((c) => c.type === type && String(c.id).startsWith('search.'));
    if (!cat?.id) return null;
    const txt = await fetchText(`${base}/catalog/${type}/${cat.id}/search=${encodeURIComponent(query)}.json`, { timeoutMs: 8000 });
    return parseAioMetas(txt, type);
  } catch {
    return null;
  }
}

export async function getAioHomeRows(customBase: string): Promise<Array<{ type: string; id: string; name: string }>> {
  if (!customBase) return [];
  const OWN = new Set(['tmdb.top', 'tmdb.trending', 'tmdb.year', 'tmdb.language', 'mal.airing', 'mal.season_top', 'mal.most_popular', 'mal.top_anime']);
  try {
    const raw = await cachedFetch(`${customBase}/manifest.json`, TTL_6H);
    if (!raw) return [];
    const cats = JSON.parse(raw).catalogs as Array<{ type?: string; id?: string; name?: string; showInHome?: boolean; extra?: Array<{ isRequired?: boolean }> }> | undefined;
    if (!Array.isArray(cats)) return [];
    return cats
      .filter((c) => c.showInHome !== false && c.id && !OWN.has(c.id) && !c.id.startsWith('streaming.') && !(c.extra ?? []).some((e) => e.isRequired))
      .map((c) => ({
        type: String(c.type || 'movie'),
        id: String(c.id),
        name: String(c.name || c.id).replace(/^(TMDB|TVDB|MAL|MyAnimeList|AniList|Trakt|MDBList|Simkl|Letterboxd|IMDb|Kitsu|AIOMetadata|AIOM)\b\s*[:\-–·|]?\s*/i, '').trim()
      }));
  } catch {
    return [];
  }
}

export async function getBrands(platform: string) {
  const txt = await cachedFetch(SCRAPER_COLLECTIONS, TTL_6H);
  if (!txt) return [];
  try {
    const root = JSON.parse(txt);
    const key = platform === 'jhs' ? 'dnp' : platform;
    const brands = root.platforms?.[key]?.brands;
    if (!Array.isArray(brands)) return [];
    return brands
      .map((b: Record<string, unknown>) => ({
        id: String(b.id ?? ''),
        name: String(b.name ?? ''),
        color: String(b.color ?? '#FFFFFF'),
        groups: Array.isArray(b.groups)
          ? b.groups.map((g: { id?: string; name?: string }) => ({ id: String(g.id ?? ''), name: String(g.name ?? '') }))
          : [],
        titles: Array.isArray(b.titles) ? b.titles.map(parseBrandTitle).filter(Boolean) : []
      }))
      .filter((b: { id: string; name: string; titles: unknown[] }) => b.id && b.name && b.titles.length > 0);
  } catch {
    return [];
  }
}

export async function isAnimeImdb(imdb: string): Promise<boolean> {
  if (!imdb.startsWith('tt')) return false;
  const txt = await cachedFetch(`https://arm.haglund.dev/api/v2/imdb?id=${imdb}`, TTL_24H);
  return Boolean(txt && txt.trim().startsWith('[{'));
}

export async function getAnimeEntryIds(imdb: string, season: number, episode: number, episodes: EpisodeItem[] = []): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  if (!imdb.startsWith('tt')) return out;
  const txt = await cachedFetch(`https://arm.haglund.dev/api/v2/imdb?id=${imdb}`, TTL_24H);
  if (!txt) return out;
  try {
    const all = JSON.parse(txt) as Array<Record<string, unknown>>;
    const tv = all.filter((x) => x.media !== 'OVA' && x.media !== 'SPECIAL');
    let pick = tv.find((x) => Number(x['thetvdb-season'] ?? -1) === season);
    const whole = !pick && tv.length === 1;
    if (whole) pick = tv[0];
    if (!pick) return out;
    if (pick.anilist) out.anilist = String(pick.anilist);
    if (pick.myanimelist) out.mal = String(pick.myanimelist);
    if (pick.kitsu) out.kitsu = String(pick.kitsu);
    if (pick.anidb) out.anidb = String(pick.anidb);
    let n = 0;
    if (whole && episodes.length > 0) {
      for (const e of episodes) {
        if (e.season < season || (e.season === season && e.number <= episode)) n++;
      }
    }
    out.episode = String(n > 0 ? n : episode);
  } catch {
    // ignore
  }
  return out;
}

const WIKIDATA_BOARDS: Array<[string, string]> = [
  ['US', 'P1657'], ['GB', 'P2629'], ['DE', 'P1981'], ['AT', 'P1981'], ['IN', 'P6452'], ['JP', 'P2756'], ['KR', 'P3818'],
  ['AU', 'P3156'], ['FR', 'P2758'], ['ES', 'P3306'], ['NL', 'P2684'], ['IE', 'P7573'], ['IT', 'P3216']
];

export async function getRatings(imdb: string, country: string): Promise<{ rt: string; age: string }> {
  if (!/^tt\d{1,10}$/.test(imdb)) return { rt: '', age: '' };
  const boards = WIKIDATA_BOARDS.map(([c, p]) => `(wdt:${p} "${c}")`).join('');
  const q = `SELECT ?k ?v ?w WHERE { ?f wdt:P345 "${imdb}". { ?f p:P444 ?s. ?s ps:P444 ?v; pq:P447 wd:Q105584. BIND("rt" AS ?k) OPTIONAL { ?s pq:P585 ?w } } UNION { VALUES (?p ?k) {${boards}} ?f ?p ?c. ?c rdfs:label ?v. FILTER(lang(?v) = "en") } }`;
  const url = `https://query.wikidata.org/sparql?format=json&query=${encodeURIComponent(q)}`;
  const txt = await cachedFetch(url, TTL_24H, {
    headers: {
      'User-Agent': 'OrsoStream/1.0 (https://github.com/AnantPlay/android)',
      Accept: 'application/sparql-results+json'
    },
    timeoutMs: 10000
  });
  if (!txt) return { rt: '', age: '' };
  try {
    const rows = JSON.parse(txt).results?.bindings ?? [];
    let rt = '';
    let when = '';
    let mine = '';
    let us = '';
    let gb = '';
    const board = country.toUpperCase();
    for (const r of rows) {
      const k = r.k?.value ?? '';
      let v = r.v?.value ?? '';
      if (k === 'rt') {
        const w = r.w?.value ?? '';
        if (v.endsWith('%') && (!rt || w > when)) {
          rt = v;
          when = w;
        }
      } else {
        v = v.replace(/\s*(certificate|rating)$/i, '').trim();
        if (k === board) mine = v;
        if (k === 'US') us = v;
        if (k === 'GB') gb = v;
      }
    }
    return { rt, age: mine || us || gb };
  } catch {
    return { rt: '', age: '' };
  }
}

export async function getTitleDetail(type: 'movie' | 'series', id: string, country = 'US', aioUrl = ''): Promise<TitleItem | null> {
  const aioBase = aioUrl || DEFAULT_AIO;
  const [cmRaw, aioRaw, ratings] = await Promise.all([
    cachedFetch(`${CINEMETA}/meta/${type}/${id}.json`, TTL_6H),
    cachedFetch(`${aioBase}/meta/${type}/${id}.json`, TTL_6H, { timeoutMs: 7000 }),
    getRatings(id, country)
  ]);

  let full: TitleItem | null = null;
  if (cmRaw) {
    try {
      const meta = JSON.parse(cmRaw).meta;
      if (meta) full = parseMeta(meta, type);
    } catch {
      // ignore
    }
  }
  let extra: TitleItem | null = null;
  if (aioRaw) {
    try {
      const meta = JSON.parse(aioRaw).meta;
      if (meta) extra = parseMeta(meta, type);
    } catch {
      // ignore
    }
  }

  if (!full && !extra) return null;
  if (!full) full = extra!;
  else if (extra) {
    if (extra.background) full.background = extra.background;
    if (extra.overview) full.overview = extra.overview;
    if (!full.poster) full.poster = extra.poster;
    if (extra.logo) full.logo = extra.logo;
    if (extra.people.length > 0) full.people = extra.people;
    if (!full.tmdb) full.tmdb = extra.tmdb;
    if (!full.trailer) full.trailer = extra.trailer;
    if (extra.episodes.length > full.episodes.length) {
      const byKey = new Map(full.episodes.map((e) => [`${e.season}:${e.number}`, e]));
      full.episodes = extra.episodes.map((e) => {
        const prev = byKey.get(`${e.season}:${e.number}`);
        return {
          ...e,
          thumb: e.thumb || prev?.thumb || '',
          overview: e.overview || prev?.overview || '',
          title: e.title || prev?.title || ''
        };
      });
    }
  }

  full.rt = ratings.rt;
  full.age = ratings.age;
  if (!full.anime && full.genres.includes('Animation')) {
    full.anime = await isAnimeImdb(full.id);
  }
  return full;
}

export interface SkipPart {
  kind: 'intro' | 'recap' | 'credits' | 'preview';
  startMs: number;
  endMs: number;
}

export async function getSkipTimes(tmdb: string, imdb: string, anime: boolean, season: number, episode: number): Promise<SkipPart[]> {
  const out: SkipPart[] = [];
  if (tmdb) {
    const url = `https://api.theintrodb.org/v2/media?tmdb_id=${tmdb}${episode > 0 ? `&season=${Math.max(1, season)}&episode=${episode}` : ''}`;
    const txt = await cachedFetch(url, TTL_6H, { timeoutMs: 6000 });
    if (txt) {
      try {
        const o = JSON.parse(txt);
        for (const kind of ['recap', 'intro', 'credits', 'preview'] as const) {
          const arr = o[kind];
          if (!Array.isArray(arr)) continue;
          for (const p of arr) {
            const startMs = p.start_ms == null ? 0 : Number(p.start_ms);
            const endMs = p.end_ms == null ? -1 : Number(p.end_ms);
            if (endMs < 0 || endMs > startMs) out.push({ kind, startMs, endMs });
          }
        }
      } catch {
        // ignore
      }
    }
  }
  if (out.length === 0 && anime && episode > 0 && imdb.startsWith('tt')) {
    const ids = await getAnimeEntryIds(imdb, season, episode);
    if (ids.mal) {
      const url = `https://api.aniskip.com/v2/skip-times/${ids.mal}/${ids.episode}?types=op&types=ed&types=mixed-op&types=mixed-ed&types=recap&episodeLength=0`;
      const txt = await cachedFetch(url, TTL_6H, { timeoutMs: 6000 });
      if (txt) {
        try {
          const results = JSON.parse(txt).results ?? [];
          for (const r of results) {
            const st = String(r.skipType ?? '');
            const kind = st.endsWith('op') ? 'intro' : st.endsWith('ed') ? 'credits' : st === 'recap' ? 'recap' : null;
            if (kind && r.interval) {
              out.push({
                kind,
                startMs: Math.round(Number(r.interval.startTime) * 1000),
                endMs: Math.round(Number(r.interval.endTime) * 1000)
              });
            }
          }
        } catch {
          // ignore
        }
      }
    }
  }
  return out;
}

export async function getRecommendations(imdb: string, type: 'movie' | 'series'): Promise<TitleItem[]> {
  if (!imdb.startsWith('tt')) return [];
  const anime = await isAnimeImdb(imdb);
  if (anime) {
    const arm = await cachedFetch(`https://arm.haglund.dev/api/v2/imdb?id=${imdb}`, TTL_24H);
    if (arm) {
      try {
        const entries = JSON.parse(arm) as Array<{ anilist?: number }>;
        const anilist = entries.find((e) => e.anilist)?.anilist;
        if (anilist) {
          const q = `{Media(id:${anilist}){recommendations(sort:RATING_DESC,perPage:24){nodes{mediaRecommendation{id format title{english romaji} coverImage{large} startDate{year}}}}}}`;
          const gqlRaw = await fetchText('https://graphql.anilist.co', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
            body: JSON.stringify({ query: q })
          });
          const nodes = JSON.parse(gqlRaw)?.data?.Media?.recommendations?.nodes ?? [];
          const media = nodes.map((n: { mediaRecommendation?: unknown }) => n.mediaRecommendation).filter(Boolean);
          if (media.length > 0) {
            const idsRaw = await fetchText('https://arm.haglund.dev/api/v2/ids', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify(media.map((m: { id: number }) => ({ anilist: m.id })))
            });
            const ids = JSON.parse(idsRaw) as Array<{ imdb?: string } | null>;
            const seen = new Set<string>();
            const out: TitleItem[] = [];
            for (let i = 0; i < media.length && i < ids.length; i++) {
              const tt = ids[i]?.imdb ?? '';
              if (!tt.startsWith('tt') || tt === imdb || seen.has(tt)) continue;
              seen.add(tt);
              const m = media[i];
              out.push({
                id: tt,
                tmdb: '',
                type: m.format === 'MOVIE' ? 'movie' : 'series',
                name: m.title?.english || m.title?.romaji || '',
                year: m.startDate?.year ? String(m.startDate.year) : '',
                rating: '',
                poster: m.coverImage?.large || '',
                background: '',
                overview: '',
                runtime: '',
                genres: '',
                cast: '',
                director: '',
                writer: '',
                country: '',
                awards: '',
                status: '',
                trailer: '',
                logo: '',
                age: '',
                rt: '',
                people: [],
                released: '',
                anime: true,
                tags: '',
                pop: 0,
                votes: 0,
                episodes: []
              });
            }
            if (out.length > 0) return out;
          }
        }
      } catch {
        // fallback below
      }
    }
  }

  const detail = await getTitleDetail(type, imdb);
  if (!detail) return [];
  const genres = detail.genres
    .split(' · ')
    .map((g) => g.trim())
    .filter((g) => GENRES.some((k) => k.toLowerCase() === g.toLowerCase()))
    .slice(0, 3);
  const lists = await Promise.all(genres.map((g) => getCatalogList(type, `genre=${g}`)));
  const score = new Map<string, number>();
  const byId = new Map<string, TitleItem>();
  for (const list of lists) {
    list.forEach((t, idx) => {
      if (!t.id.startsWith('tt') || t.id === imdb) return;
      score.set(t.id, (score.get(t.id) ?? 0) + (1.5 / Math.max(1, genres.length)) * (1 - (0.5 * idx) / list.length));
      if (!byId.has(t.id)) byId.set(t.id, t);
    });
  }
  return [...score.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 30)
    .map(([id]) => byId.get(id)!);
}
