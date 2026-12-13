import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import zlib from 'node:zlib';
import AdmZip from 'adm-zip';
import iconv from 'iconv-lite';
import { SUBS_DIR } from '../utils/cache.js';
import { fetchBuffer, fetchText } from '../utils/http.js';

const OS_LEGACY_BASE = 'https://rest.opensubtitles.org/search/';
const OS_STREMIO_BASE = 'https://opensubtitles-v3.strem.io/subtitles/';
const TSDB_BASE = 'https://api.thesubtitledb.org/v1/by-imdb/';
const SUBDL_BASE = 'https://api.subdl.com/api/v1/subtitles';

export interface SubtitleResult {
  url: string;
  lang: string;
  release: string;
  encoding: string;
  source: string;
  downloads: number;
  hearingImpaired: boolean;
  ai: boolean;
}

const ISO2_TO_3: Record<string, string> = {
  en: 'eng', it: 'ita', es: 'spa', fr: 'fre', de: 'ger', pt: 'por', ar: 'ara', hi: 'hin',
  id: 'ind', ja: 'jpn', ko: 'kor', zh: 'chi', ru: 'rus', tr: 'tur', nl: 'dut', pl: 'pol'
};

const ISO3_TO_2: Record<string, string> = {
  eng: 'en', ita: 'it', spa: 'es', fre: 'fr', ger: 'de', por: 'pt', pob: 'pt', ara: 'ar',
  hin: 'hi', ind: 'id', jpn: 'ja', kor: 'ko', chi: 'zh', rus: 'ru', tur: 'tr', dut: 'nl', pol: 'pl'
};

export function normalizeLangCode(code: string): string {
  const c = (code || '').trim().toLowerCase();
  if (c.length === 2) return ISO2_TO_3[c] ?? c;
  return c;
}

async function searchOpenSubtitlesLegacy(imdb: string, season: number, episode: number, lang: string): Promise<SubtitleResult[]> {
  const digits = imdb.replace(/^tt/i, '').padStart(7, '0');
  const ep = season > 0 || episode > 0;
  let url = OS_LEGACY_BASE;
  if (ep) url += `episode-${episode}/`;
  url += `imdbid-${digits}`;
  if (ep) url += `/season-${season}`;
  if (lang) url += `/sublanguageid-${lang}`;

  const body = await fetchText(url, {
    headers: { 'User-Agent': 'TemporaryUserAgent' },
    timeoutMs: 10000
  });
  if (!body.trim().startsWith('[')) return [];
  const arr = JSON.parse(body) as Array<Record<string, unknown>>;
  return arr
    .filter((o) => o.SubDownloadLink && o.SubBad !== '1')
    .map((o) => ({
      url: String(o.SubDownloadLink),
      lang: String(o.SubLanguageID || lang),
      release: String(o.SubFileName || o.MovieReleaseName || 'OpenSubtitles'),
      encoding: String(o.SubEncoding || ''),
      source: 'OpenSubtitles',
      downloads: Number(o.SubDownloadsCnt || 0),
      hearingImpaired: o.SubHearingImpaired === '1',
      ai: false
    }))
    .sort((a, b) => b.downloads - a.downloads)
    .slice(0, 40);
}

async function searchStremioSubtitles(base: string, imdb: string, season: number, episode: number, lang: string, sourceName: string): Promise<SubtitleResult[]> {
  const cleanBase = base.replace(/\/manifest\.json$/, '').replace(/\/+$/, '');
  const id = season > 0 && episode > 0 ? `${imdb}:${season}:${episode}` : imdb;
  const type = season > 0 ? 'series' : 'movie';
  const url = `${cleanBase}/subtitles/${type}/${id}.json`;
  const txt = await fetchText(url, { timeoutMs: 9000 });
  const subs = JSON.parse(txt).subtitles as Array<Record<string, unknown>> | undefined;
  if (!Array.isArray(subs)) return [];
  return subs
    .filter((s) => !lang || normalizeLangCode(String(s.lang ?? '')) === lang)
    .map((s) => ({
      url: String(s.url ?? ''),
      lang: normalizeLangCode(String(s.lang ?? lang)),
      release: String(s.title ?? s.id ?? sourceName),
      encoding: '',
      source: sourceName,
      downloads: 0,
      hearingImpaired: false,
      ai: false
    }))
    .filter((s) => s.url);
}

async function searchTheSubtitleDb(imdb: string, season: number, episode: number, lang: string): Promise<SubtitleResult[]> {
  const iso2 = ISO3_TO_2[lang] ?? (lang.length === 2 ? lang : '');
  if (!/^tt\d{1,10}$/.test(imdb) || !iso2) return [];
  const ep = season > 0 && episode > 0 ? `/season/${season}/episode/${episode}` : '';
  const url = `${TSDB_BASE}${imdb}${ep}?lang=${iso2}&limit=50`;
  const txt = await fetchText(url, { timeoutMs: 9000 });
  const items = JSON.parse(txt)?.subtitles?.items as Array<Record<string, unknown>> | undefined;
  if (!Array.isArray(items)) return [];
  return items
    .filter((o) => {
      const u = String(o.download_url ?? '');
      const fmt = String(o.format ?? '').toLowerCase();
      return u.startsWith('https://') && (!fmt || /^(srt|ass|ssa|vtt)$/.test(fmt));
    })
    .map((o) => ({
      url: String(o.download_url),
      lang,
      release: String(o.release_name ?? 'TheSubtitleDB'),
      encoding: String(o.encoding ?? ''),
      source: 'TheSubtitleDB',
      downloads: 0,
      hearingImpaired: Boolean(o.hearing_impaired),
      ai: Boolean(o.ai_transcribed || o.ai)
    }))
    .sort((a, b) => Number(a.ai) - Number(b.ai));
}

async function searchSubDl(apiKey: string, imdb: string, season: number, episode: number, lang: string): Promise<SubtitleResult[]> {
  if (!apiKey) return [];
  const params = new URLSearchParams({
    api_key: apiKey,
    imdb_id: imdb,
    subs_per_page: '30'
  });
  if (season > 0) params.set('season_number', String(season));
  if (episode > 0) params.set('episode_number', String(episode));
  if (lang) params.set('languages', lang.slice(0, 2).toUpperCase());
  const txt = await fetchText(`${SUBDL_BASE}?${params.toString()}`, { timeoutMs: 9000 });
  const subs = JSON.parse(txt).subtitles as Array<Record<string, unknown>> | undefined;
  if (!Array.isArray(subs)) return [];
  return subs.map((o) => ({
    url: `https://dl.subdl.com${String(o.url ?? '')}`,
    lang: normalizeLangCode(String(o.lang ?? lang)),
    release: String(o.release_name ?? o.name ?? 'SubDL'),
    encoding: '',
    source: 'SubDL',
    downloads: 0,
    hearingImpaired: Boolean(o.hi),
    ai: false
  }));
}

export async function searchAllSubtitles(opts: {
  imdb: string;
  season?: number;
  episode?: number;
  lang?: string;
  addonUrl?: string;
  subdlKey?: string;
}): Promise<SubtitleResult[]> {
  const season = opts.season ?? 0;
  const episode = opts.episode ?? 0;
  const lang = normalizeLangCode(opts.lang ?? 'eng');

  const tasks: Array<Promise<SubtitleResult[]>> = [
    searchOpenSubtitlesLegacy(opts.imdb, season, episode, lang).catch(() => []),
    searchTheSubtitleDb(opts.imdb, season, episode, lang).catch(() => []),
    searchStremioSubtitles(OS_STREMIO_BASE, opts.imdb, season, episode, lang, 'OpenSubtitles v3').catch(() => [])
  ];
  if (opts.addonUrl) {
    tasks.unshift(searchStremioSubtitles(opts.addonUrl, opts.imdb, season, episode, lang, 'Custom Addon').catch(() => []));
  }
  if (opts.subdlKey) {
    tasks.push(searchSubDl(opts.subdlKey, opts.imdb, season, episode, lang).catch(() => []));
  }

  const results = await Promise.all(tasks);
  const out: SubtitleResult[] = [];
  const seen = new Set<string>();
  const queues = results.map((r) => [...r]);
  let any = true;
  while (any) {
    any = false;
    for (const q of queues) {
      const item = q.shift();
      if (!item) continue;
      any = true;
      const key = item.release.toLowerCase().replace(/\.(srt|ass|ssa|vtt|zip)$/, '');
      if (key && seen.has(key)) continue;
      if (key) seen.add(key);
      out.push(item);
    }
  }
  return out.sort((a, b) => Number(a.ai) - Number(b.ai));
}

function decodeBuffer(buf: Buffer, encodingHint: string, lang: string): string {
  if (buf[0] === 0xff && buf[1] === 0xfe) return iconv.decode(buf.subarray(2), 'utf16le');
  if (buf[0] === 0xfe && buf[1] === 0xff) return iconv.decode(buf.subarray(2), 'utf16be');
  if (buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf) return buf.subarray(3).toString('utf8');

  const utf8Str = buf.toString('utf8');
  if (!utf8Str.includes('\ufffd')) return utf8Str;

  if (encodingHint && iconv.encodingExists(encodingHint)) {
    return iconv.decode(buf, encodingHint);
  }
  const langMap: Record<string, string> = {
    ara: 'win1256', per: 'win1256', urd: 'win1256',
    rus: 'win1251', bul: 'win1251', ukr: 'win1251', scc: 'win1251',
    ell: 'win1253', tur: 'win1254', heb: 'win1255',
    pol: 'win1250', cze: 'win1250', hun: 'win1250', rum: 'win1250', hrv: 'win1250',
    vie: 'win1258', tha: 'tis620'
  };
  const cp = langMap[lang] ?? 'win1252';
  return iconv.decode(buf, cp);
}

export function srtToVtt(text: string): string {
  const clean = text.replace(/\r\n/g, '\n').replace(/\r/g, '\n').trim();
  if (clean.startsWith('WEBVTT')) return clean;
  // Convert SRT timestamp commas (00:01:23,456 --> 00:01:25,789) to VTT dots
  const body = clean
    .replace(/(\d{2}:\d{2}:\d{2}),(\d{3})/g, '$1.$2')
    .replace(/^\d+\n(?=\d{2}:\d{2}:\d{2}\.\d{3})/gm, '');
  return `WEBVTT\n\n${body}\n`;
}

export async function fetchAndConvertSubtitle(opts: {
  url: string;
  encoding?: string;
  lang?: string;
  season?: number;
  episode?: number;
}): Promise<string> {
  const key = crypto
    .createHash('sha1')
    .update(`${opts.url}#${opts.season ?? 0}x${opts.episode ?? 0}`)
    .digest('hex');
  const cachedFile = path.join(SUBS_DIR, `${key}.vtt`);
  try {
    return await fs.readFile(cachedFile, 'utf8');
  } catch {
    // download
  }

  const { buf } = await fetchBuffer(opts.url, {
    headers: { 'User-Agent': 'TemporaryUserAgent' },
    timeoutMs: 15000
  });

  let rawBytes = buf;
  const MAX_SUB_BYTES = 5 * 1024 * 1024;
  if (rawBytes[0] === 0x1f && rawBytes[1] === 0x8b) {
    rawBytes = zlib.gunzipSync(rawBytes, { maxOutputLength: MAX_SUB_BYTES });
  } else if (rawBytes[0] === 0x50 && rawBytes[1] === 0x4b && rawBytes[2] === 0x03 && rawBytes[3] === 0x04) {
    const zip = new AdmZip(rawBytes);
    const entries = zip.getEntries().filter((e) => !e.isDirectory && /\.(srt|ass|ssa|vtt)$/i.test(e.entryName));
    if (entries.length === 0) throw new Error('No subtitle in zip');
    let picked = entries[0];
    if (opts.episode && opts.episode > 0) {
      const s = opts.season ?? 1;
      const e = opts.episode;
      const re = new RegExp(`s0*${s}[ ._-]*e0*${e}(?!\\d)|(?<!\\d)${s}x0*${e}(?!\\d)|e(?:p(?:isode)?)?[ ._-]*0*${e}(?!\\d)`, 'i');
      picked = entries.find((ent) => re.test(ent.entryName)) ?? entries[0];
    }
    rawBytes = picked.getData();
    if (rawBytes.byteLength > MAX_SUB_BYTES) throw new Error('Subtitle exceeds 5MB cap');
  }

  const decoded = decodeBuffer(rawBytes, opts.encoding ?? '', normalizeLangCode(opts.lang ?? 'eng'));
  if (!decoded.includes('-->') && !decoded.includes('[Script Info]')) {
    throw new Error('Downloaded file is not a valid subtitle');
  }
  const vtt = srtToVtt(decoded);
  await fs.mkdir(SUBS_DIR, { recursive: true });
  await fs.writeFile(cachedFile, vtt, 'utf8');
  return vtt;
}
