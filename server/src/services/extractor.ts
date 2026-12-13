import crypto from 'node:crypto';
import { getMem, setMem } from '../utils/cache.js';
import { DEFAULT_UA, fetchText } from '../utils/http.js';
import { assertSafePublicUrl, singleFlight } from '../utils/security.js';
import { isDomainBlocked } from './adblock.js';
import { buildProxiedUrl } from './streamProxy.js';

export interface ExtractionButton {
  label: string;
  key: string;
  active?: boolean;
}

export interface SniffedStream {
  url: string;
  proxiedUrl: string;
  dash: boolean;
  master: boolean;
}

export interface SniffedSub {
  url: string;
  label: string;
}

export interface ExtractionResult {
  id: string;
  targetUrl: string;
  siteName: string;
  status: 'found' | 'cloudflare_blocked' | 'manual_required' | 'failed';
  stepMessage: string;
  playwrightAvailable: boolean;
  streams: SniffedStream[];
  bestStream: SniffedStream | null;
  subtitles: SniffedSub[];
  servers: ExtractionButton[];
  qualities: ExtractionButton[];
  audios: ExtractionButton[];
  error?: string;
}

const PROMO_RE = /\/(promo|promos|preroll|pre-roll|bumper|bumpers)\//i;
const CF_RE = /just a moment|attention required|verify you are human|cf-turnstile|challenges\.cloudflare\.com/i;
const MEDIA_RE = /https?:\\?\/\\?\/[^"'`<>\s\\]+?\.(?:m3u8|mpd|mp4|vtt|srt)(?:\?[^"'`<>\s\\]*)?/gi;
const IFRAME_RE = /<iframe[^>]+src=["']([^"']+)["']/gi;
const PACKER_RE = /eval\(function\(p,a,c,k,e,[dr]\)\{[\s\S]*?\}\('([^']*)',(\d+),(\d+),'([^']*)'\.split\('\|'\)/g;

function cleanPath(rawUrl: string): string {
  try {
    return new URL(rawUrl).pathname.toLowerCase();
  } catch {
    return '';
  }
}

// 100% safe static Dean Edwards P.A.C.K.E.R unpacker (zero eval, zero Function execution)
function staticUnpack(html: string): string {
  let extra = '';
  let match: RegExpExecArray | null;
  PACKER_RE.lastIndex = 0;
  let guard = 0;
  while ((match = PACKER_RE.exec(html)) !== null && guard++ < 6) {
    const payload = match[1].replace(/\\'/g, "'").replace(/\\\\/g, '\\');
    const radix = Math.max(2, Math.min(62, Number(match[2]) || 36));
    const count = Math.min(4096, Number(match[3]) || 0);
    const dict = match[4].split('|');
    const toBase = (n: number): string => {
      const chars = '0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ';
      let r = '';
      let x = n;
      do {
        r = chars[x % radix] + r;
        x = Math.floor(x / radix);
      } while (x > 0);
      return r;
    };
    const lookup = new Map<string, string>();
    for (let i = 0; i < count && i < dict.length; i++) {
      if (dict[i]) lookup.set(toBase(i), dict[i]);
    }
    const unpacked = payload.replace(/\b[0-9a-zA-Z]+\b/g, (tok) => lookup.get(tok) ?? tok);
    extra += '\n' + unpacked;
  }
  return extra;
}

function decodeBase64Candidates(text: string): string {
  let extra = '';
  const b64Re = /["']([A-Za-z0-9+/=]{32,512})["']/g;
  let m: RegExpExecArray | null;
  let count = 0;
  while ((m = b64Re.exec(text)) !== null && count++ < 40) {
    try {
      const dec = Buffer.from(m[1], 'base64').toString('utf8');
      if (/https?:\/\/.+\.(m3u8|mp4|mpd)/i.test(dec)) extra += '\n' + dec;
    } catch {
      // ignore
    }
  }
  return extra;
}

async function crawlForStreams(
  url: string,
  referer: string,
  depth: number,
  visited: Set<string>,
  adBlock: boolean,
  foundStreams: SniffedStream[],
  foundSubs: SniffedSub[],
  servers: ExtractionButton[]
): Promise<'ok' | 'cf'> {
  if (depth > 3 || visited.size > 10 || visited.has(url)) return 'ok';
  visited.add(url);

  let parsed: URL;
  try {
    parsed = await assertSafePublicUrl(url);
  } catch {
    return 'ok';
  }
  if (adBlock && isDomainBlocked(parsed.hostname)) return 'ok';

  // Direct stream URL shortcut
  const directPath = cleanPath(url);
  if (directPath.endsWith('.m3u8') || directPath.endsWith('.mpd') || directPath.endsWith('.mp4')) {
    const headers: Record<string, string> = { 'user-agent': DEFAULT_UA };
    if (referer) headers.referer = referer;
    const { proxiedUrl } = buildProxiedUrl(url, headers);
    foundStreams.push({
      url,
      proxiedUrl,
      dash: directPath.endsWith('.mpd'),
      master: directPath.includes('master')
    });
    return 'ok';
  }

  let html = '';
  try {
    html = await fetchText(url, {
      timeoutMs: 9000,
      maxBytes: 2 * 1024 * 1024,
      headers: {
        'User-Agent': DEFAULT_UA,
        Accept: 'text/html,application/xhtml+xml,*/*;q=0.8',
        ...(referer ? { Referer: referer } : {})
      }
    });
  } catch {
    return 'ok';
  }

  if (CF_RE.test(html.slice(0, 6000))) {
    return 'cf';
  }

  const scanCorpus = html + staticUnpack(html) + decodeBase64Candidates(html);
  const origin = `${parsed.protocol}//${parsed.host}`;
  const reqHeaders = { 'user-agent': DEFAULT_UA, referer: url, origin };

  MEDIA_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = MEDIA_RE.exec(scanCorpus)) !== null) {
    const raw = m[0].replace(/\\\//g, '/').replace(/&amp;/g, '&');
    const p = cleanPath(raw);
    if (PROMO_RE.test(p)) continue;
    try {
      const u = new URL(raw);
      if (adBlock && isDomainBlocked(u.hostname)) continue;
    } catch {
      continue;
    }
    if (p.endsWith('.vtt') || p.endsWith('.srt')) {
      if (foundSubs.length < 12 && !foundSubs.some((s) => s.url === raw)) {
        foundSubs.push({ url: raw, label: '' });
      }
    } else if (foundStreams.length < 12 && !foundStreams.some((s) => s.url === raw)) {
      const { proxiedUrl } = buildProxiedUrl(raw, reqHeaders);
      const filePart = p.slice(p.lastIndexOf('/') + 1);
      foundStreams.push({
        url: raw,
        proxiedUrl,
        dash: p.endsWith('.mpd'),
        master: !p.endsWith('.mpd') && filePart.includes('master')
      });
    }
  }

  if (foundStreams.length > 0) return 'ok';

  // Collect candidate player iframes and crawl in parallel (max 4 per hop)
  const iframes: string[] = [];
  IFRAME_RE.lastIndex = 0;
  while ((m = IFRAME_RE.exec(html)) !== null && iframes.length < 6) {
    try {
      const abs = new URL(m[1].replace(/&amp;/g, '&'), url).toString();
      const host = new URL(abs).hostname;
      if (adBlock && isDomainBlocked(host)) continue;
      if (/youtube|vimeo|facebook|twitter|disqus|google/i.test(host)) continue;
      if (!iframes.includes(abs)) {
        iframes.push(abs);
        if (servers.length < 6) servers.push({ label: host.replace(/^www\./, ''), key: abs });
      }
    } catch {
      // ignore
    }
  }

  if (iframes.length > 0) {
    const results = await Promise.all(
      iframes.slice(0, 4).map((src) => crawlForStreams(src, url, depth + 1, visited, adBlock, foundStreams, foundSubs, servers))
    );
    if (foundStreams.length === 0 && results.every((r) => r === 'cf')) return 'cf';
  }

  return 'ok';
}

export async function runNativeExtraction(opts: {
  url: string;
  siteName: string;
  adBlock?: boolean;
}): Promise<ExtractionResult> {
  const cacheKey = `ext:${opts.url}`;
  const cached = getMem<ExtractionResult>(cacheKey, 10 * 60_000);
  if (cached) return cached;

  return singleFlight(cacheKey, async () => {
    const id = crypto.createHash('sha1').update(opts.url).digest('hex').slice(0, 12);
    const streams: SniffedStream[] = [];
    const subtitles: SniffedSub[] = [];
    const servers: ExtractionButton[] = [];
    const visited = new Set<string>();

    try {
      const outcome = await crawlForStreams(
        opts.url,
        '',
        0,
        visited,
        opts.adBlock !== false,
        streams,
        subtitles,
        servers
      );

      const hlsMaster = streams.find((s) => !s.dash && s.master);
      const firstHls = streams.find((s) => !s.dash);
      const bestStream = hlsMaster ?? firstHls ?? streams[0] ?? null;

      const result: ExtractionResult = {
        id,
        targetUrl: opts.url,
        siteName: opts.siteName,
        status: bestStream ? 'found' : outcome === 'cf' ? 'cloudflare_blocked' : 'manual_required',
        stepMessage: bestStream
          ? 'Stream estratto in modalità nativa zero-browser'
          : outcome === 'cf'
            ? 'Verifica Cloudflare richiesta: apri il sito su Safari'
            : 'Apri il sito direttamente o incolla il link dello stream',
        playwrightAvailable: false,
        streams,
        bestStream,
        subtitles,
        servers,
        qualities: [],
        audios: []
      };

      setMem(cacheKey, result);
      setMem(`ext_id:${id}`, result);
      return result;
    } catch (err) {
      return {
        id,
        targetUrl: opts.url,
        siteName: opts.siteName,
        status: 'failed',
        stepMessage: 'Impossibile estrarre automaticamente',
        playwrightAvailable: false,
        streams: [],
        bestStream: null,
        subtitles: [],
        servers: [],
        qualities: [],
        audios: [],
        error: (err as Error).message
      };
    }
  });
}

export function getExtractionResult(id: string): ExtractionResult | null {
  return getMem<ExtractionResult>(`ext_id:${id}`, 10 * 60_000);
}
