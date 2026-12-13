import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { DATA_DIR, SOURCES_DIR } from '../utils/cache.js';
import { fetchText } from '../utils/http.js';
import { syncScripts } from './upstreamSync.js';

export const DEFAULT_INDEX_URL = 'https://raw.githubusercontent.com/AnantPlay/index/main/index.json';
const CONFIG_FILE = path.join(DATA_DIR, 'sources-config.json');
const REFRESH_MS = 12 * 3600 * 1000;
const EVENTS_REFRESH_MS = 15 * 60 * 1000;
const LINKS_REFRESH_MS = 3600 * 1000;

export interface SourceItem {
  id: string;
  name: string;
  description: string;
  type: 'sites' | 'playlist' | 'deeplinks' | 'events' | string;
  url: string;
  languages: string;
  index: string;
  adult: boolean;
  default: boolean;
}

export interface SiteEntry {
  name: string;
  url: string;
  mirrors: string[];
  tagList: string[];
  tags: string;
  group: string;
  pick: boolean;
  index: boolean;
  adult: boolean;
  key: string;
}

export interface SportsEvent {
  title: string;
  league: string;
  sport: string;
  start: number;
  end: number;
  score: number;
  logos: string[];
  links: Array<{ name: string; url: string }>;
}

interface SourcesConfig {
  indexes: string[];
  sources: SourceItem[];
}

let config: SourcesConfig = { indexes: [], sources: [] };
let sitesCache: { rows: Record<string, SiteEntry[]>; languages: Record<string, SiteEntry[]> } | null = null;
let deeplinksCache: Record<string, Record<string, unknown>> | null = null;

const CAT_ORDER = ['Movies', 'TV', 'Sports', 'Anime', 'Live TV', 'More', 'Adult'] as const;
const CAT_KEYS = ['movies', 'tv', 'sports', 'anime', 'live', 'more', 'adult'] as const;

function hashUrl(url: string): string {
  return crypto.createHash('sha1').update(url).digest('hex').slice(0, 16);
}

function sourceFile(url: string, ext: string): string {
  return path.join(SOURCES_DIR, `src-${hashUrl(url)}${ext}`);
}

export function hostOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./i, '');
  } catch {
    return '';
  }
}

export function siteKeyName(host: string): string {
  return host.replace(/\.[^.]+$/, '');
}

async function readFileText(file: string): Promise<string> {
  try {
    return await fs.readFile(file, 'utf8');
  } catch {
    return '';
  }
}

async function saveConfig(): Promise<void> {
  await fs.mkdir(DATA_DIR, { recursive: true });
  await fs.writeFile(CONFIG_FILE, JSON.stringify(config, null, 2), 'utf8');
}

export function parseIndexText(text: string, indexUrl: string): SourceItem[] {
  const out: SourceItem[] = [];
  const t = text.trim();
  const seen = new Set<string>();
  if (t.startsWith('{')) {
    try {
      const parsed = JSON.parse(t);
      const arr = Array.isArray(parsed.sources) ? parsed.sources : [];
      for (const o of arr) {
        if (!o || typeof o !== 'object') continue;
        const url = String(o.url ?? '').trim();
        if (!/^https?:\/\/.+/i.test(url) || seen.has(url)) continue;
        seen.add(url);
        out.push({
          id: String(o.id || url),
          name: String(o.name || ''),
          description: String(o.description || ''),
          type: String(o.type || ''),
          url,
          languages: String(o.languages || '').trim(),
          index: indexUrl,
          adult: Boolean(o.adult),
          default: Boolean(o.default)
        });
      }
    } catch {
      // ignore invalid JSON
    }
    return out;
  }

  for (const rawLine of t.split('\n')) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const f = line.split('|', 3);
    if (f.length < 2) continue;
    const url = f[1].trim();
    if (!/^https?:\/\/.+/i.test(url) || seen.has(url)) continue;
    seen.add(url);
    const label = f[0].trim();
    if (label === '@deeplinks') {
      out.push({
        id: url,
        name: 'Title links',
        description: '',
        type: 'deeplinks',
        url,
        languages: '',
        index: indexUrl,
        adult: false,
        default: true
      });
    } else if (!label.startsWith('@')) {
      out.push({
        id: url,
        name: label,
        description: '',
        type: 'playlist',
        url,
        languages: '',
        index: indexUrl,
        adult: f[2]?.trim() === '18',
        default: true
      });
    }
  }
  return out;
}

export async function initSources(): Promise<void> {
  await fs.mkdir(SOURCES_DIR, { recursive: true });
  try {
    const raw = await fs.readFile(CONFIG_FILE, 'utf8');
    const parsed = JSON.parse(raw);
    config = {
      indexes: Array.isArray(parsed.indexes) ? parsed.indexes : [],
      sources: Array.isArray(parsed.sources) ? parsed.sources : []
    };
  } catch {
    config = { indexes: [], sources: [] };
  }

  // Auto-seed official AnantPlay index on fresh start or Render ephemeral disk reset
  if (config.indexes.length === 0) {
    try {
      await addIndex(DEFAULT_INDEX_URL, true);
    } catch {
      // retry lazily on first API call if network was temporarily unavailable
    }
  }

  // Zero idle intervals on Render: lazy TTL refresh runs on demand via maybeRefreshSources()
}

let lastEventsRefresh = 0;
let lastLinksRefresh = 0;
let lastFullRefresh = 0;

export function maybeRefreshSources(): void {
  if (config.sources.length === 0) return;
  const now = Date.now();
  if (now - lastFullRefresh > REFRESH_MS) {
    lastFullRefresh = now;
    void refreshAllSources();
    return;
  }
  if (now - lastLinksRefresh > LINKS_REFRESH_MS) {
    lastLinksRefresh = now;
    void refreshAllSources('deeplinks');
  }
  if (now - lastEventsRefresh > EVENTS_REFRESH_MS) {
    lastEventsRefresh = now;
    void refreshAllSources('events');
  }
}

async function fetchSourceFile(url: string, filePath: string, kind: string): Promise<boolean> {
  try {
    const text = await fetchText(url, { timeoutMs: 25000 });
    const t = text.trim();
    const ok =
      kind === 'playlist'
        ? t.startsWith('#EXTM3U') || t.startsWith('#EXTINF')
        : kind === 'index'
          ? t.startsWith('{') || t.includes('|http')
          : t.startsWith('{');
    if (!ok) return false;
    const prev = await readFileText(filePath);
    if (prev === text) {
      const now = new Date();
      await fs.utimes(filePath, now, now).catch(() => undefined);
      return false;
    }
    const tmp = `${filePath}.tmp`;
    await fs.writeFile(tmp, text, 'utf8');
    await fs.rename(tmp, filePath);
    return true;
  } catch {
    return false;
  }
}

export async function fetchIndex(indexUrl: string): Promise<SourceItem[]> {
  const file = sourceFile(indexUrl, '.index');
  await fetchSourceFile(indexUrl, file, 'index');
  const txt = await readFileText(file);
  if (indexUrl === DEFAULT_INDEX_URL && txt.trim().startsWith('{')) {
    try {
      const parsed = JSON.parse(txt);
      if (typeof parsed.scripts === 'string' && parsed.scripts.startsWith('https://')) {
        void syncScripts(parsed.scripts);
      }
    } catch {
      // ignore
    }
  }
  const listed = parseIndexText(txt, indexUrl);
  // Follow moved/renamed sources from this index
  let changed = false;
  if (listed.length > 0 && config.indexes.includes(indexUrl)) {
    const nextSources: SourceItem[] = [];
    for (const s of config.sources) {
      if (s.index !== indexUrl) {
        nextSources.push(s);
        continue;
      }
      const match = listed.find((x) => x.id === s.id);
      if (!match) {
        changed = true;
        continue;
      }
      if (match.url !== s.url || match.name !== s.name) changed = true;
      nextSources.push(match);
    }
    if (changed) {
      config.sources = nextSources;
      await saveConfig();
      invalidateParsedCaches();
    }
  }
  return listed;
}

export async function addIndex(indexUrl: string, addDefaults = false): Promise<{ listed: SourceItem[]; addedCount: number }> {
  const cleanUrl = indexUrl.trim();
  const listed = await fetchIndex(cleanUrl);
  if (listed.length === 0) {
    throw new Error('Could not load index or index is empty');
  }
  if (!config.indexes.includes(cleanUrl)) {
    config.indexes.push(cleanUrl);
  }
  let addedCount = 0;
  if (addDefaults) {
    for (const item of listed) {
      if (item.default && !item.adult && ['sites', 'playlist', 'deeplinks', 'events'].includes(item.type)) {
        if (!config.sources.some((s) => s.url === item.url)) {
          config.sources.push(item);
          addedCount++;
        }
      }
    }
  }
  await saveConfig();
  if (addedCount > 0) {
    await refreshAllSources();
  }
  return { listed, addedCount };
}

export async function removeIndex(indexUrl: string): Promise<void> {
  config.indexes = config.indexes.filter((i) => i !== indexUrl);
  config.sources = config.sources.filter((s) => s.index !== indexUrl);
  await fs.unlink(sourceFile(indexUrl, '.index')).catch(() => undefined);
  await saveConfig();
  invalidateParsedCaches();
}

export async function addSource(item: SourceItem): Promise<void> {
  if (!config.sources.some((s) => s.url === item.url)) {
    config.sources.push(item);
    await saveConfig();
    await fetchSingleSource(item);
    invalidateParsedCaches();
  }
}

export async function removeSource(url: string): Promise<void> {
  config.sources = config.sources.filter((s) => s.url !== url);
  await saveConfig();
  invalidateParsedCaches();
}

export async function toggleMatureSources(indexUrl: string, enable: boolean): Promise<void> {
  const listed = await getIndexListed(indexUrl);
  const adultItems = listed.filter((s) => s.adult && ['sites', 'playlist', 'deeplinks', 'events'].includes(s.type));
  if (enable) {
    for (const item of adultItems) {
      if (!config.sources.some((s) => s.url === item.url)) {
        config.sources.push(item);
        await fetchSingleSource(item);
      }
    }
  } else {
    const adultUrls = new Set(adultItems.map((s) => s.url));
    config.sources = config.sources.filter((s) => !adultUrls.has(s.url));
  }
  await saveConfig();
  invalidateParsedCaches();
}

export async function fetchSingleSource(s: SourceItem): Promise<boolean> {
  const ext = s.type === 'playlist' ? '.m3u' : '.json';
  let changed = await fetchSourceFile(s.url, sourceFile(s.url, ext), s.type);
  if (s.languages) {
    const langChanged = await fetchSourceFile(s.languages, sourceFile(s.languages, '.m3u'), 'playlist');
    changed = changed || langChanged;
  }
  return changed;
}

export async function refreshAllSources(onlyType?: string): Promise<boolean> {
  let changed = false;
  if (!onlyType) {
    for (const idx of config.indexes) {
      await fetchIndex(idx);
    }
  }
  const list = onlyType ? config.sources.filter((s) => s.type === onlyType) : config.sources;
  await Promise.all(
    list.map(async (s) => {
      const c = await fetchSingleSource(s);
      if (c) changed = true;
    })
  );
  if (changed) invalidateParsedCaches();
  return changed;
}

export function invalidateParsedCaches(): void {
  sitesCache = null;
  deeplinksCache = null;
}

export function getAddedSources(type?: string): SourceItem[] {
  return type ? config.sources.filter((s) => s.type === type) : [...config.sources];
}

export function getIndexes(): string[] {
  return [...config.indexes];
}

export async function getIndexListed(indexUrl: string): Promise<SourceItem[]> {
  let txt = await readFileText(sourceFile(indexUrl, '.index'));
  if (!txt) {
    return await fetchIndex(indexUrl);
  }
  return parseIndexText(txt, indexUrl);
}

export async function readSourceData(s: SourceItem): Promise<string> {
  const ext = s.type === 'playlist' ? '.m3u' : '.json';
  const file = sourceFile(s.url, ext);
  let txt = await readFileText(file);
  if (!txt) {
    await fetchSingleSource(s);
    txt = await readFileText(file);
  }
  return txt;
}

export async function readSourceLangData(s: SourceItem): Promise<string> {
  if (!s.languages) return '';
  const file = sourceFile(s.languages, '.m3u');
  let txt = await readFileText(file);
  if (!txt) {
    await fetchSingleSource(s);
    txt = await readFileText(file);
  }
  return txt;
}

export async function getSitesData(): Promise<{ rows: Record<string, SiteEntry[]>; languages: Record<string, SiteEntry[]> }> {
  if (config.indexes.length === 0) {
    await addIndex(DEFAULT_INDEX_URL, true).catch(() => undefined);
  }
  if (sitesCache) return sitesCache;
  const rows: Record<string, SiteEntry[]> = {};
  for (const cat of CAT_ORDER) rows[cat] = [];
  const languages: Record<string, SiteEntry[]> = {};

  const mergeArr = (arr: unknown[], into: SiteEntry[], adult: boolean) => {
    const existing = new Set(into.map((x) => x.url));
    for (const raw of arr) {
      if (!raw || typeof raw !== 'object') continue;
      const o = raw as Record<string, unknown>;
      const name = String(o.name ?? '').trim();
      const url = String(o.url ?? '').trim();
      if (!name || !/^https?:\/\/.+/i.test(url) || existing.has(url)) continue;
      existing.add(url);
      const mirrors = Array.isArray(o.mirrors)
        ? o.mirrors.map(String).filter((m) => /^https?:\/\/.+/i.test(m))
        : [];
      const tagList = Array.isArray(o.tags) ? o.tags.map(String).filter(Boolean) : [];
      into.push({
        name,
        url,
        mirrors,
        tagList,
        tags: tagList.join(' · '),
        group: String(o.group ?? ''),
        pick: Boolean(o.pick),
        index: Boolean(o.index),
        adult: adult || Boolean(o.adult),
        key: siteKeyName(hostOf(url))
      });
    }
  };

  for (const src of getAddedSources('sites')) {
    const raw = await readSourceData(src);
    if (!raw) continue;
    try {
      const json = JSON.parse(raw);
      const r = json.rows;
      if (r && typeof r === 'object') {
        for (let i = 0; i < CAT_ORDER.length; i++) {
          const arr = r[CAT_KEYS[i]];
          if (Array.isArray(arr)) {
            mergeArr(arr, rows[CAT_ORDER[i]], src.adult || CAT_ORDER[i] === 'Adult');
          }
        }
      }
      const l = json.languages;
      if (l && typeof l === 'object') {
        for (const [lang, arr] of Object.entries(l)) {
          if (!Array.isArray(arr)) continue;
          if (!languages[lang]) languages[lang] = [];
          mergeArr(arr, languages[lang], false);
        }
      }
    } catch {
      // ignore invalid site json
    }
  }

  for (const k of Object.keys(rows)) {
    if (rows[k].length === 0) delete rows[k];
  }
  for (const k of Object.keys(languages)) {
    if (languages[k].length === 0) delete languages[k];
  }

  sitesCache = { rows, languages };
  return sitesCache;
}

export async function getDeeplinks(): Promise<Record<string, Record<string, unknown>>> {
  if (deeplinksCache) return deeplinksCache;
  const merged: Record<string, Record<string, unknown>> = {};
  for (const src of getAddedSources('deeplinks')) {
    const raw = await readSourceData(src);
    if (!raw) continue;
    try {
      const o = JSON.parse(raw) as Record<string, Record<string, unknown>>;
      for (const [host, val] of Object.entries(o)) {
        if (!merged[host]) merged[host] = val;
        if (!host.startsWith('@')) {
          const tildeKey = `~${siteKeyName(host)}`;
          if (!merged[tildeKey]) merged[tildeKey] = val;
        }
      }
    } catch {
      // ignore
    }
  }
  deeplinksCache = merged;
  return merged;
}

export async function getSiteRules(siteUrl: string): Promise<Record<string, unknown> | null> {
  const all = await getDeeplinks();
  const host = hostOf(siteUrl);
  return all[host] ?? all[`~${siteKeyName(host)}`] ?? null;
}

export async function resolveDeeplink(
  siteUrl: string,
  key: 'movie' | 'tv' | 'episode' | 'anime',
  vars: Record<string, string>
): Promise<string | null> {
  const rules = await getSiteRules(siteUrl);
  if (!rules) return null;
  const tpl = typeof rules[key] === 'string' ? (rules[key] as string) : '';
  if (!tpl) return null;
  const audioMap = (rules.audio && typeof rules.audio === 'object' ? rules.audio : null) as Record<string, string> | null;
  let failed = false;
  const built = tpl.replace(/\{(\w+)\}/g, (_, k: string) => {
    let v = vars[k] ?? '';
    if (k === 'audio' && v && audioMap && audioMap[v]) {
      v = audioMap[v];
    }
    if (!v) {
      failed = true;
      return '';
    }
    return encodeURIComponent(v);
  });
  if (failed) return null;
  if (/^https?:\/\//i.test(built)) return built;
  try {
    const u = new URL(siteUrl);
    return `${u.protocol}//${u.host}${built.startsWith('/') ? built : `/${built}`}`;
  } catch {
    return null;
  }
}

export async function getSportsEvents(region: string): Promise<SportsEvent[]> {
  const nowSec = Math.floor(Date.now() / 1000);
  const reg = region.toUpperCase();
  const out: SportsEvent[] = [];
  for (const src of getAddedSources('events')) {
    const raw = await readSourceData(src);
    if (!raw) continue;
    try {
      const file = JSON.parse(raw);
      const list = Array.isArray(file.events) ? file.events : [];
      const mine: string[] = Array.isArray(file.favorites?.[reg]) ? file.favorites[reg] : [];
      for (const o of list) {
        const title = String(o.title ?? '').trim();
        const start = Number(o.start ?? 0);
        const end = Number(o.end ?? 0);
        const links = Array.isArray(o.links)
          ? o.links
              .filter((l: { url?: string }) => l && /^https?:\/\/.+/i.test(String(l.url ?? '')))
              .map((l: { name?: string; url: string }) => ({ name: String(l.name || l.url), url: String(l.url) }))
          : [];
        if (!title || start <= 0 || end <= nowSec || links.length === 0) continue;
        let score = 1 + Number(o.popularity ?? 0);
        const countries: string[] = Array.isArray(o.countries) ? o.countries : [];
        if (countries.some((c) => String(c).toUpperCase() === reg)) score *= 2;
        const sport = String(o.sport ?? '').trim();
        const favIdx = mine.indexOf(sport);
        if (favIdx >= 0) score += 1e9 * (10 - Math.min(favIdx, 9));
        const logos = Array.isArray(o.logos)
          ? o.logos.filter((u: unknown) => typeof u === 'string' && u.startsWith('http')).slice(0, 2)
          : [];
        out.push({
          title,
          league: String(o.league ?? '').trim(),
          sport,
          start,
          end,
          score,
          logos,
          links
        });
      }
    } catch {
      // ignore invalid events file
    }
  }
  out.sort((a, b) => (b.score !== a.score ? b.score - a.score : a.start - b.start));
  return out;
}
