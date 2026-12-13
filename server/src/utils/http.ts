import { readDiskCache, readDiskCacheStale, writeDiskCache } from './cache.js';
import { assertSafePublicUrl, singleFlight } from './security.js';

export const DEFAULT_UA =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Mobile/15E148 Safari/604.1';

export const ANDROID_UA =
  'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130 Mobile Safari/537.36';

export interface FetchOptions {
  timeoutMs?: number;
  headers?: Record<string, string>;
  method?: string;
  body?: string;
  maxBytes?: number;
  skipSsrfCheck?: boolean;
}

const DEFAULT_MAX_BYTES = 10 * 1024 * 1024; // 10 MB cap to prevent OOM on Render

async function readCappedBuffer(res: Response, maxBytes: number): Promise<Buffer> {
  const cl = Number(res.headers.get('content-length') || 0);
  if (cl > maxBytes) {
    await res.body?.cancel().catch(() => undefined);
    throw new Error('Upstream response exceeds size cap');
  }
  if (!res.body) return Buffer.alloc(0);
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel().catch(() => undefined);
      throw new Error('Upstream stream exceeds size cap');
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks, total);
}

export async function fetchBuffer(
  url: string,
  opts: FetchOptions = {}
): Promise<{ buf: Buffer; headers: Headers; status: number; finalUrl: string }> {
  if (!opts.skipSsrfCheck) {
    await assertSafePublicUrl(url);
  }
  const res = await fetch(url, {
    method: opts.method ?? 'GET',
    body: opts.body,
    headers: {
      'User-Agent': DEFAULT_UA,
      'Accept-Encoding': 'gzip, deflate, br',
      ...opts.headers
    },
    redirect: 'follow',
    signal: AbortSignal.timeout(opts.timeoutMs ?? 15000)
  });
  if (res.url && res.url !== url && !opts.skipSsrfCheck) {
    await assertSafePublicUrl(res.url);
  }
  if (!res.ok) {
    await res.body?.cancel().catch(() => undefined);
    throw new Error(`HTTP ${res.status} for ${url}`);
  }
  const buf = await readCappedBuffer(res, opts.maxBytes ?? DEFAULT_MAX_BYTES);
  return { buf, headers: res.headers, status: res.status, finalUrl: res.url || url };
}

export async function fetchText(url: string, opts: FetchOptions = {}): Promise<string> {
  const { buf } = await fetchBuffer(url, opts);
  return buf.toString('utf8');
}

// Single-flight + Stale-While-Revalidate disk-cached fetcher (zero duplicate upstream requests!)
export async function cachedFetch(
  url: string,
  ttlMs: number,
  opts: FetchOptions = {}
): Promise<string | null> {
  const fresh = await readDiskCache(url, ttlMs);
  if (fresh !== null) return fresh;

  const stale = await readDiskCacheStale(url);
  const revalidate = () =>
    singleFlight(`cf:${url}`, async () => {
      const text = await fetchText(url, opts);
      await writeDiskCache(url, text);
      return text;
    });

  if (stale !== null) {
    // Serve stale immediately & refresh in background (zero latency + zero wasted sessions)
    void revalidate().catch(() => undefined);
    return stale;
  }

  try {
    return await revalidate();
  } catch {
    return null;
  }
}
