import crypto from 'node:crypto';
import { isDomainBlocked } from './adblock.js';
import { createStreamSession } from './streamProxy.js';
import { getScript } from './upstreamSync.js';
import { DEFAULT_UA } from '../utils/http.js';

interface PwRequest {
  url(): string;
  resourceType(): string;
  headers(): Record<string, string>;
}

interface PwResponse {
  url(): string;
  headers(): Record<string, string>;
  request(): PwRequest;
}

interface PwRoute {
  request(): PwRequest;
  abort(): Promise<void>;
  continue(): Promise<void>;
}

interface PwPage {
  route(pattern: string, handler: (route: PwRoute) => Promise<void> | void): Promise<void>;
  on(event: 'popup', cb: (popup: { close(): Promise<void> }) => void): void;
  on(event: 'request', cb: (req: PwRequest) => void): void;
  on(event: 'response', cb: (res: PwResponse) => void): void;
  addInitScript<Arg>(fn: (arg: Arg) => void, arg: Arg): Promise<void>;
  exposeFunction(name: string, fn: (...args: string[]) => void): Promise<void>;
  goto(url: string, opts: { waitUntil: string; timeout: number }): Promise<void>;
  title(): Promise<string>;
  evaluate<Arg = undefined>(fn: string | ((arg: Arg) => void), arg?: Arg): Promise<void>;
  waitForTimeout(ms: number): Promise<void>;
  close(): Promise<void>;
}

interface PwBrowser {
  newContext(opts: Record<string, unknown>): Promise<{ newPage(): Promise<PwPage> }>;
  close(): Promise<void>;
}

interface PwModule {
  chromium: {
    launch(opts: Record<string, unknown>): Promise<PwBrowser>;
  };
}

export interface ExtractionButton {
  label: string;
  key: string;
  active?: boolean;
}

export interface SniffedStream {
  url: string;
  proxiedUrl: string;
  sid: string;
  dash: boolean;
  master: boolean;
  headers: Record<string, string>;
}

export interface SniffedSub {
  url: string;
  label: string;
}

export interface ExtractionSession {
  id: string;
  targetUrl: string;
  siteName: string;
  status: 'starting' | 'loading' | 'searching' | 'playing' | 'found' | 'cloudflare_blocked' | 'manual_required' | 'failed';
  stepMessage: string;
  playwrightAvailable: boolean;
  streams: SniffedStream[];
  bestStream: SniffedStream | null;
  subtitles: SniffedSub[];
  servers: ExtractionButton[];
  qualities: ExtractionButton[];
  audios: ExtractionButton[];
  error?: string;
  createdAt: number;
  close: () => Promise<void>;
  clickControl: (kind: 'server' | 'quality' | 'audio' | 'episode', key: string) => Promise<void>;
}

const activeSessions = new Map<string, ExtractionSession>();
const PROMO_RE = /\/(promo|promos|preroll|pre-roll|bumper|bumpers)\//i;

function cleanPath(rawUrl: string): string {
  try {
    return new URL(rawUrl).pathname.toLowerCase();
  } catch {
    return '';
  }
}

async function loadPlaywright(): Promise<PwModule | null> {
  try {
    const modName = 'playwright';
    return (await import(modName)) as PwModule;
  } catch {
    return null;
  }
}

export async function isPlaywrightAvailable(): Promise<boolean> {
  return (await loadPlaywright()) !== null;
}

export function getExtractionSession(id: string): ExtractionSession | undefined {
  return activeSessions.get(id);
}

export async function closeExtractionSession(id: string): Promise<void> {
  const s = activeSessions.get(id);
  if (s) {
    await s.close().catch(() => undefined);
    activeSessions.delete(id);
  }
}

export async function startExtraction(opts: {
  url: string;
  siteName: string;
  query?: string;
  season?: number;
  episode?: number;
  audio?: string;
  lightPages?: boolean;
  adBlock?: boolean;
}): Promise<ExtractionSession> {
  const id = crypto.randomBytes(8).toString('hex');
  const pw = await loadPlaywright();

  const session: ExtractionSession = {
    id,
    targetUrl: opts.url,
    siteName: opts.siteName,
    status: pw ? 'starting' : 'manual_required',
    stepMessage: pw ? 'Loading the page…' : 'Open site directly or paste stream link',
    playwrightAvailable: Boolean(pw),
    streams: [],
    bestStream: null,
    subtitles: [],
    servers: [],
    qualities: [],
    audios: [],
    createdAt: Date.now(),
    close: async () => undefined,
    clickControl: async () => undefined
  };
  activeSessions.set(id, session);

  if (!pw) return session;

  void runPlaywrightExtraction(pw, session, opts);
  return session;
}

async function runPlaywrightExtraction(
  pw: PwModule,
  session: ExtractionSession,
  opts: {
    url: string;
    siteName: string;
    query?: string;
    season?: number;
    episode?: number;
    audio?: string;
    lightPages?: boolean;
    adBlock?: boolean;
  }
): Promise<void> {
  let browser: PwBrowser | null = null;
  let page: PwPage | null = null;
  let closed = false;

  session.close = async () => {
    closed = true;
    await page?.close().catch(() => undefined);
    await browser?.close().catch(() => undefined);
  };

  try {
    browser = await pw.chromium.launch({
      headless: true,
      args: ['--no-sandbox', '--disable-dev-shm-usage', '--mute-audio']
    });
    const context = await browser.newContext({
      userAgent: DEFAULT_UA,
      viewport: { width: 390, height: 844 },
      isMobile: true,
      hasTouch: true
    });

    page = await context.newPage();

    await page.route('**/*', async (route: PwRoute) => {
      const req = route.request();
      const reqUrl = req.url();
      let host = '';
      try {
        host = new URL(reqUrl).hostname;
      } catch {
        // ignore
      }
      if (opts.adBlock !== false && isDomainBlocked(host)) {
        await route.abort().catch(() => undefined);
        return;
      }
      if (opts.lightPages && req.resourceType() === 'image' && /\.gif(\?|$)/i.test(reqUrl)) {
        await route.abort().catch(() => undefined);
        return;
      }
      await route.continue().catch(() => undefined);
    });

    page.on('popup', (popup) => {
      void popup.close().catch(() => undefined);
    });

    const addStream = (rawUrl: string, dash: boolean, headers: Record<string, string>) => {
      if (PROMO_RE.test(cleanPath(rawUrl))) return;
      if (session.streams.some((s) => s.url === rawUrl)) return;
      const p = cleanPath(rawUrl);
      const filePart = p.slice(p.lastIndexOf('/') + 1);
      const master = !dash && filePart.includes('master');
      const sid = createStreamSession(headers);
      const isHls = !dash && (p.endsWith('.m3u8') || rawUrl.includes('m3u8'));
      const proxiedUrl = isHls
        ? `/api/proxy/m3u8?sid=${encodeURIComponent(sid)}&url=${encodeURIComponent(rawUrl)}`
        : `/api/proxy/seg?sid=${encodeURIComponent(sid)}&url=${encodeURIComponent(rawUrl)}`;
      const hit: SniffedStream = { url: rawUrl, proxiedUrl, sid, dash, master, headers };
      session.streams.push(hit);

      const hlsMaster = session.streams.find((s) => !s.dash && s.master);
      const firstHls = session.streams.find((s) => !s.dash);
      session.bestStream = hlsMaster ?? firstHls ?? session.streams[0];
      session.status = 'found';
      session.stepMessage = 'Got it! Starting the player…';
    };

    page.on('request', (req: PwRequest) => {
      const url = req.url();
      const p = cleanPath(url);
      const headers = req.headers();
      if (p.endsWith('.m3u8') || p.endsWith('.mpd') || p.endsWith('.flv')) {
        addStream(url, p.endsWith('.mpd'), headers);
      } else if ((p.endsWith('.vtt') || p.endsWith('.srt')) && session.subtitles.length < 12) {
        if (!session.subtitles.some((s) => s.url === url)) {
          session.subtitles.push({ url, label: '' });
        }
      }
    });

    page.on('response', async (res: PwResponse) => {
      const url = res.url();
      const ct = (res.headers()['content-type'] ?? '').toLowerCase();
      if (ct.includes('mpegurl') || ct.includes('x-mpegurl')) {
        addStream(url, false, res.request().headers());
      } else if (cleanPath(url).endsWith('.mp4')) {
        const len = Number(res.headers()['content-length'] ?? 0);
        if (len > 50_000_000) {
          addStream(url, false, res.request().headers());
        }
      }
    });

    await page.addInitScript(
      ({ light }: { light: boolean }) => {
        const w = window as unknown as {
          __apReportSub?: (u: string, l: string) => void;
          __apReportControls?: (k: string, j: string) => void;
          AnantPlay?: Record<string, unknown>;
        };
        w.AnantPlay = {
          lightPages: () => light,
          poster: () => undefined,
          openNative: () => undefined,
          subtitle: (url: string, label: string) => w.__apReportSub?.(url, label),
          servers: (json: string) => w.__apReportControls?.('servers', json),
          qualities: (json: string) => w.__apReportControls?.('qualities', json),
          audios: (json: string) => w.__apReportControls?.('audios', json)
        };
      },
      { light: Boolean(opts.lightPages) }
    );

    await page.exposeFunction('__apReportSub', (url: string, label: string) => {
      if (session.subtitles.length < 12 && !session.subtitles.some((s) => s.url === url)) {
        session.subtitles.push({ url, label });
      }
    });

    await page.exposeFunction('__apReportControls', (kind: string, json: string) => {
      try {
        const parsed = JSON.parse(json) as Array<{ label?: string; key?: string; active?: boolean }>;
        const mapped = parsed
          .filter((x) => x.label && x.key)
          .map((x) => ({ label: String(x.label), key: String(x.key), active: Boolean(x.active) }));
        if (kind === 'servers') session.servers = mapped;
        else if (kind === 'qualities') session.qualities = mapped;
        else if (kind === 'audios') session.audios = mapped;
      } catch {
        // ignore
      }
    });

    session.status = 'loading';
    await page.goto(opts.url, { waitUntil: 'domcontentloaded', timeout: 20000 });

    const title = await page.title().catch(() => '');
    if (/just a moment|attention required|verify you are human/i.test(title)) {
      session.status = 'cloudflare_blocked';
      session.stepMessage = 'Cloudflare verification required. Open site directly in Safari.';
      return;
    }

    const frameJs = getScript('frame.js');
    const rolesJs = getScript('roles.js');
    const autoJs = getScript('autosearch.js');

    if (frameJs) await page.evaluate(frameJs).catch(() => undefined);
    if (rolesJs) await page.evaluate(rolesJs).catch(() => undefined);

    if (opts.query && autoJs) {
      session.status = 'searching';
      session.stepMessage = 'Searching for the title…';
      await page.evaluate(autoJs).catch(() => undefined);
      await page
        .evaluate((q: string) => {
          const fn = (window as unknown as Record<string, (s: string) => void>).__apAutoSearch;
          if (typeof fn === 'function') fn(q);
        }, opts.query)
        .catch(() => undefined);
      await page.waitForTimeout(2500);
    }

    if (!session.bestStream && !closed) {
      session.status = 'playing';
      session.stepMessage = 'Starting the video…';
      await page
        .evaluate(() => {
          const fn = (window as unknown as Record<string, () => void>).__apPlay;
          if (typeof fn === 'function') fn();
        })
        .catch(() => undefined);
      for (let i = 0; i < 20 && !session.bestStream && !closed; i++) {
        await page.waitForTimeout(500);
      }
    }

    session.clickControl = async (_kind, key) => {
      if (!page || closed) return;
      await page
        .evaluate((k: string) => {
          const fn = (window as unknown as Record<string, (x: string) => void>).__apClick;
          if (typeof fn === 'function') fn(k);
        }, key)
        .catch(() => undefined);
    };

    if (!session.bestStream && !closed) {
      session.status = 'manual_required';
      session.stepMessage = 'Could not auto-extract stream. Open site directly or switch server.';
    }
  } catch (err) {
    if (!closed) {
      session.status = 'failed';
      session.error = (err as Error).message;
      session.stepMessage = 'Extraction failed. Open site directly.';
    }
  }
}
