import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { DATA_DIR, SOURCES_DIR } from '../utils/cache.js';
import { ANDROID_UA, fetchText } from '../utils/http.js';
import { assertSafePublicUrl } from '../utils/security.js';
import { getAddedSources, readSourceData, readSourceLangData } from './sources.js';

const IPTV_MINE_FILE = path.join(DATA_DIR, 'iptv-mine.json');
const IPTV_HEALTH_FILE = path.join(DATA_DIR, 'iptv-health.json');
const STALKER_UA = 'Mozilla/5.0 (QtEmbedded; U; Linux; C) AppleWebKit/533.3 (KHTML, like Gecko) MAG200 stbapp ver: 2 rev: 250 Safari/533.3';

const ALIVE_TTL = 7 * 24 * 3600 * 1000;
const DEAD_TTL = 2 * 24 * 3600 * 1000;

export interface ChannelItem {
  name: string;
  logo: string;
  url: string;
  ua: string;
  ref: string;
  country: string;
  group: string;
  source: string;
  playlist: string;
  cats: string[];
  langs: string[];
  adult: boolean;
}

export interface CustomPlaylist {
  url: string;
  name: string;
  isSingleStream: boolean;
}

let customPlaylists: CustomPlaylist[] = [];
let channelCache: ChannelItem[] | null = null;
const healthMap = new Map<string, number>(); // positive = alive ts, negative = -dead ts
const goodMap = new Map<string, number>();
const stalkerSessions = new Map<string, { api: string; token: string }>();

let sweeping = false;
let sweepDone = 0;
let sweepTotal = 0;

function mineFile(url: string): string {
  const hash = crypto.createHash('sha1').update(url).digest('hex').slice(0, 16);
  return path.join(SOURCES_DIR, `mine-${hash}.m3u`);
}

export async function initIptv(): Promise<void> {
  try {
    const raw = await fs.readFile(IPTV_MINE_FILE, 'utf8');
    customPlaylists = JSON.parse(raw);
  } catch {
    customPlaylists = [];
  }
  try {
    const hRaw = await fs.readFile(IPTV_HEALTH_FILE, 'utf8');
    const parsed = JSON.parse(hRaw);
    if (parsed.health) {
      for (const [k, v] of Object.entries(parsed.health)) healthMap.set(k, Number(v));
    }
    if (parsed.good) {
      for (const [k, v] of Object.entries(parsed.good)) goodMap.set(k, Number(v));
    }
  } catch {
    // fresh
  }
}

async function saveCustomPlaylists(): Promise<void> {
  await fs.mkdir(DATA_DIR, { recursive: true });
  await fs.writeFile(IPTV_MINE_FILE, JSON.stringify(customPlaylists, null, 2), 'utf8');
}

async function saveHealth(): Promise<void> {
  await fs.mkdir(DATA_DIR, { recursive: true });
  await fs.writeFile(
    IPTV_HEALTH_FILE,
    JSON.stringify({
      health: Object.fromEntries(healthMap),
      good: Object.fromEntries(goodMap)
    }),
    'utf8'
  );
}

export function invalidateIptvCache(): void {
  channelCache = null;
}

function parseLanguagesM3u(m3u: string): Map<string, string[]> {
  const map = new Map<string, string[]>();
  let group: string | null = null;
  for (const rawLine of m3u.split('\n')) {
    const line = rawLine.trim();
    if (line.startsWith('#EXTINF')) {
      const m = /group-title="([^"]*)"/.exec(line);
      group = m ? m[1] : null;
    } else if (line && !line.startsWith('#') && group) {
      const arr = map.get(line) ?? [];
      for (const g of group.split(';')) {
        if (g && g !== 'Undefined' && !arr.includes(g)) arr.push(g);
      }
      map.set(line, arr);
      group = null;
    }
  }
  return map;
}

const CAM_RE = /mycamtv\W*#?\d+|\bradio\b|short film|\d+ ?kbit/i;
const OLERO_RE = /\bolero\b/i;

function mapCategory(groupTitle: string): string[] {
  const g = groupTitle.trim();
  if (!g) return ['Other'];
  return g.split(';').map((s) => s.trim()).filter(Boolean);
}

export function parseM3u(m3u: string, adult: boolean): ChannelItem[] {
  const out: ChannelItem[] = [];
  let name = '';
  let logo = '';
  let group = '';
  let country = '';
  let ua = '';
  let ref = '';

  for (const rawLine of m3u.split('\n')) {
    const line = rawLine.trim();
    if (!line) continue;
    if (line.startsWith('#EXTINF')) {
      const logoM = /tvg-logo="([^"]*)"/.exec(line);
      const grpM = /group-title="([^"]*)"/.exec(line);
      const ctryM = /tvg-country="([^"]*)"/.exec(line);
      const comma = line.lastIndexOf(',');
      name = comma >= 0 ? line.slice(comma + 1).trim() : '';
      logo = logoM ? logoM[1] : '';
      group = grpM ? grpM[1] : '';
      country = ctryM ? ctryM[1] : '';
      ua = '';
      ref = '';
    } else if (line.startsWith('#EXTVLCOPT:')) {
      const opt = line.slice(11);
      if (opt.startsWith('http-user-agent=')) ua = opt.slice(16);
      else if (opt.startsWith('http-referrer=')) ref = opt.slice(14);
    } else if (!line.startsWith('#')) {
      if (name && /^https?:\/\/|^stalker:/i.test(line) && !OLERO_RE.test(name)) {
        if (!adult || !CAM_RE.test(name)) {
          out.push({
            name,
            logo,
            url: line,
            ua,
            ref,
            country: country.toUpperCase(),
            group,
            source: '',
            playlist: '',
            cats: mapCategory(group),
            langs: [],
            adult
          });
        }
      }
      name = '';
      logo = '';
      group = '';
      country = '';
      ua = '';
      ref = '';
    }
  }
  return out;
}

export async function getAllChannels(includeAdult = false, hideDead = true): Promise<ChannelItem[]> {
  if (!channelCache) {
    const out: ChannelItem[] = [];
    const adultList: ChannelItem[] = [];

    for (const src of getAddedSources('playlist')) {
      const [m3u, langM3u] = await Promise.all([readSourceData(src), readSourceLangData(src)]);
      const langs = langM3u ? parseLanguagesM3u(langM3u) : new Map<string, string[]>();
      for (const ch of parseM3u(m3u, src.adult)) {
        ch.source = src.name;
        const l = langs.get(ch.url);
        if (l) ch.langs = l;
        if (ch.adult) adultList.push(ch);
        else out.push(ch);
      }
    }

    for (const pl of customPlaylists) {
      if (pl.isSingleStream) {
        out.push({
          name: pl.name,
          logo: '',
          url: pl.url,
          ua: '',
          ref: '',
          country: '',
          group: 'My streams',
          source: 'My streams',
          playlist: pl.url,
          cats: ['My streams'],
          langs: [],
          adult: false
        });
      } else {
        try {
          const txt = await fs.readFile(mineFile(pl.url), 'utf8');
          for (const ch of parseM3u(txt, false)) {
            ch.cats = [pl.name || 'My playlists'];
            ch.playlist = pl.url;
            ch.source = pl.name || 'My playlists';
            out.push(ch);
          }
        } catch {
          // skip missing file
        }
      }
    }

    const seenAdult = new Set<string>();
    for (const c of adultList) {
      const key = c.name.toLowerCase().replace(/[^a-z0-9]/g, '').replace(/(hd|fhd|sd)$/, '');
      if (seenAdult.add(key)) out.push(c);
    }

    out.sort((a, b) => a.name.localeCompare(b.name));
    channelCache = out;
  }

  return channelCache.filter((c) => (includeAdult || !c.adult) && !(hideDead && isChannelDead(c.url)));
}

export function isChannelDead(url: string): boolean {
  const h = healthMap.get(url);
  if (!h || h > 0) return false;
  return Date.now() - Math.abs(h) < DEAD_TTL;
}

export function getHiddenChannels(includeAdult = false): ChannelItem[] {
  if (!channelCache) return [];
  return channelCache.filter((c) => (includeAdult || !c.adult) && isChannelDead(c.url));
}

export async function restoreChannel(url?: string): Promise<void> {
  if (url) {
    healthMap.delete(url);
  } else {
    for (const [k, v] of healthMap.entries()) {
      if (v < 0) healthMap.delete(k);
    }
  }
  await saveHealth();
}

export async function markChannelPlayed(url: string): Promise<void> {
  const now = Date.now();
  healthMap.set(url, now);
  goodMap.set(url, now);
  await saveHealth();
}

export async function checkChannelSweep(force = false): Promise<{ sweeping: boolean; done: number; total: number }> {
  if (sweeping) return { sweeping, done: sweepDone, total: sweepTotal };
  const channels = await getAllChannels(false, false);
  const toCheck = channels.filter((c) => {
    if (c.url.startsWith('stalker:')) return false;
    if (force) return true;
    const h = healthMap.get(c.url);
    if (!h) return true;
    const age = Date.now() - Math.abs(h);
    return h > 0 ? age > ALIVE_TTL : age > DEAD_TTL;
  });

  if (toCheck.length === 0) return { sweeping: false, done: 0, total: 0 };
  sweeping = true;
  sweepDone = 0;
  sweepTotal = toCheck.length;

  void (async () => {
    const batchSize = 12;
    for (let i = 0; i < toCheck.length; i += batchSize) {
      const slice = toCheck.slice(i, i + batchSize);
      await Promise.all(
        slice.map(async (ch) => {
          let ok = false;
          try {
            await assertSafePublicUrl(ch.url);
            const res = await fetch(ch.url, {
              method: 'GET',
              headers: { 'User-Agent': ch.ua || ANDROID_UA, ...(ch.ref ? { Referer: ch.ref } : {}) },
              signal: AbortSignal.timeout(4500)
            });
            ok = res.ok || res.status === 206 || res.status === 302;
            await res.body?.cancel().catch(() => undefined);
          } catch {
            ok = false;
          }
          healthMap.set(ch.url, ok ? Date.now() : -Date.now());
          sweepDone++;
        })
      );
    }
    await saveHealth();
    sweeping = false;
  })();

  return { sweeping: true, done: 0, total: toCheck.length };
}

export function getSweepProgress() {
  return { sweeping, done: sweepDone, total: sweepTotal };
}

export function getCustomPlaylists(): CustomPlaylist[] {
  return [...customPlaylists];
}

export async function addCustomPlaylistOrStream(url: string, name: string): Promise<{ count: number; isSingleStream: boolean }> {
  const clean = url.trim();
  const isSingle = /\.(m3u8|mp4|ts|mpd)(\?|$)/i.test(clean) && !clean.includes('type=m3u');
  if (isSingle) {
    if (!customPlaylists.some((p) => p.url === clean)) {
      customPlaylists.push({ url: clean, name: name.trim() || 'Stream', isSingleStream: true });
      await saveCustomPlaylists();
      invalidateIptvCache();
    }
    return { count: 1, isSingleStream: true };
  }

  let content = '';
  if (/\/c\/\?mac=/i.test(clean)) {
    content = (await stalkerPlaylist(clean)) ?? '';
  } else {
    content = await fetchText(clean, { headers: { 'User-Agent': ANDROID_UA }, timeoutMs: 25000 });
  }
  const channels = parseM3u(content, false);
  if (channels.length === 0) {
    throw new Error('No channels found in playlist');
  }
  await fs.mkdir(SOURCES_DIR, { recursive: true });
  await fs.writeFile(mineFile(clean), content, 'utf8');
  if (!customPlaylists.some((p) => p.url === clean)) {
    customPlaylists.push({ url: clean, name: name.trim() || 'Playlist', isSingleStream: false });
    await saveCustomPlaylists();
  }
  invalidateIptvCache();
  return { count: channels.length, isSingleStream: false };
}

export async function addXtreamPlaylist(server: string, user: string, pass: string, name: string): Promise<{ count: number }> {
  const base = server.trim().replace(/\/+$/, '');
  const m3uUrl = `${base}/get.php?username=${encodeURIComponent(user)}&password=${encodeURIComponent(pass)}&type=m3u_plus&output=ts`;
  const res = await addCustomPlaylistOrStream(m3uUrl, name || 'Xtream');
  return { count: res.count };
}

export async function removeCustomPlaylist(url: string): Promise<void> {
  customPlaylists = customPlaylists.filter((p) => p.url !== url);
  await fs.unlink(mineFile(url)).catch(() => undefined);
  await saveCustomPlaylists();
  invalidateIptvCache();
}

// ---- Stalker / Ministra Portals ----

export function buildStalkerAccount(portal: string, macRaw: string): string | null {
  const mac = macRaw.trim().replace(/-/g, ':').toUpperCase();
  if (!/^([0-9A-F]{2}:){5}[0-9A-F]{2}$/.test(mac)) return null;
  let base = portal
    .trim()
    .replace(/[?#].*$/, '')
    .replace(/(\/c(\/[^/]*)?|\/portal\.php|\/server\/load\.php)?\/*$/i, '');
  if (!/^https?:\/\//i.test(base)) base = `http://${base}`;
  return `${base}/c/?mac=${mac}`;
}

async function stalkerCall(api: string, mac: string, token: string | null, query: string): Promise<unknown> {
  const url = `${api}?${query}&JsHttpRequest=1-xml`;
  await assertSafePublicUrl(url);
  const headers: Record<string, string> = {
    'User-Agent': STALKER_UA,
    'X-User-Agent': 'Model: MAG250; Link: WiFi',
    Referer: api.replace(/(server\/load|portal)\.php$/, 'c/'),
    Cookie: `mac=${mac}; stb_lang=en; timezone=UTC`
  };
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(url, { headers, signal: AbortSignal.timeout(15000) });
  if (!res.ok) return null;
  const txt = await res.text();
  try {
    return JSON.parse(txt).js ?? null;
  } catch {
    return null;
  }
}

async function stalkerLogin(account: string): Promise<{ api: string; token: string } | null> {
  const idx = account.indexOf('/c/?mac=');
  if (idx < 0) return null;
  const base = account.slice(0, idx);
  const mac = account.slice(idx + 8);
  for (const api of [`${base}/portal.php`, `${base}/server/load.php`, `${base}/stalker_portal/server/load.php`]) {
    try {
      const js = (await stalkerCall(api, mac, null, 'type=stb&action=handshake&token=&prehash=0')) as Record<string, unknown> | null;
      const token = String(js?.token ?? '');
      if (!token) continue;
      await stalkerCall(
        api,
        mac,
        token,
        'type=stb&action=get_profile&hd=1&stb_type=MAG250&image_version=218&num_banks=2&auth_second_step=1&not_valid_token=0'
      ).catch(() => null);
      const sess = { api, token };
      stalkerSessions.set(account, sess);
      return sess;
    } catch {
      // try next endpoint
    }
  }
  return null;
}

export async function stalkerPlaylist(account: string): Promise<string | null> {
  const sess = await stalkerLogin(account);
  if (!sess) return null;
  const mac = account.slice(account.indexOf('/c/?mac=') + 8);
  const genres = new Map<string, string>();
  const gJs = await stalkerCall(sess.api, mac, sess.token, 'type=itv&action=get_genres');
  if (Array.isArray(gJs)) {
    for (const o of gJs) {
      if (o?.id) genres.set(String(o.id), String(o.title ?? 'Live'));
    }
  }
  const chans = new Map<string, Record<string, unknown>>();
  const addItems = (js: unknown) => {
    const data = Array.isArray((js as { data?: unknown })?.data)
      ? ((js as { data: unknown[] }).data)
      : Array.isArray(js)
        ? js
        : [];
    for (const ch of data) {
      if (ch && typeof ch === 'object' && (ch as { cmd?: string }).cmd) {
        const cmd = String((ch as { cmd: string }).cmd).trim();
        if (cmd && !chans.has(cmd)) chans.set(cmd, ch as Record<string, unknown>);
      }
    }
  };
  addItems(await stalkerCall(sess.api, mac, sess.token, 'type=itv&action=get_all_channels'));
  if (chans.size === 0) {
    for (let p = 1; p <= 200; p++) {
      const before: number = chans.size;
      const js = await stalkerCall(
        sess.api,
        mac,
        sess.token,
        `type=itv&action=get_ordered_list&genre=*&force_ch_link_check=&fav=0&sortby=number&hd=0&p=${p}`
      );
      addItems(js);
      if (chans.size === before) break;
    }
  }
  if (chans.size === 0) return null;
  let m3u = '#EXTM3U\n';
  for (const [cmd, ch] of chans.entries()) {
    let logo = String(ch.logo ?? '').trim();
    if (logo && !logo.startsWith('http')) {
      logo = sess.api.replace(/(server\/load|portal)\.php$/, 'misc/logos/320/') + logo;
    }
    const grp = genres.get(String(ch.tv_genre_id ?? '')) ?? 'Live';
    const chName = String(ch.name ?? 'Channel').replace(/\n/g, ' ').trim();
    m3u += `#EXTINF:-1 tvg-logo="${logo.replace(/"/g, '')}" group-title="${grp.replace(/"/g, "'")}",${chName}\n`;
    m3u += `stalker:${account}#${encodeURIComponent(cmd)}\n`;
  }
  return m3u;
}

export async function resolveStalkerLink(channelUrl: string): Promise<string | null> {
  if (!channelUrl.startsWith('stalker:')) return channelUrl;
  const hash = channelUrl.indexOf('#');
  const account = channelUrl.slice(8, hash);
  const cmd = decodeURIComponent(channelUrl.slice(hash + 1));
  const mac = account.slice(account.indexOf('/c/?mac=') + 8);
  let sess = stalkerSessions.get(account) ?? null;
  let fresh = false;
  if (!sess) {
    sess = await stalkerLogin(account);
    fresh = true;
  }
  while (sess) {
    const js = await stalkerCall(
      sess.api,
      mac,
      sess.token,
      `type=itv&action=create_link&cmd=${encodeURIComponent(cmd)}&series=&forced_storage=undefined&disable_ad=0&download=0`
    );
    const obj = Array.isArray(js) ? js[0] : js;
    const rawCmd = String((obj as { cmd?: string })?.cmd ?? '').trim();
    const cleaned = rawCmd.replace(/^\S+\s+(?=[a-zA-Z][\w+.-]*:\/\/)/, '');
    if (/^https?:\/\//i.test(cleaned)) return cleaned;
    if (fresh) break;
    sess = await stalkerLogin(account);
    fresh = true;
  }
  const own = cmd.trim().replace(/^\S+\s+(?=[a-zA-Z][\w+.-]*:\/\/)/, '');
  return /^https?:\/\//i.test(own) && !/^https?:\/\/(localhost|127\.0\.0\.1)/i.test(own) ? own : null;
}
