import { readDiskCache, readDiskCacheStale, writeDiskCache } from './cache.js';

export const DEFAULT_UA =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Mobile/15E148 Safari/604.1';

export const ANDROID_UA =
  'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130 Mobile Safari/537.36';

export interface FetchOptions {
  timeoutMs?: number;
  headers?: Record<string, string>;
  method?: string;
  body?: string;
}

export async function fetchText(url: string, opts: FetchOptions = {}): Promise<string> {
  const res = await fetch(url, {
    method: opts.method ?? 'GET',
    body: opts.body,
    headers: {
      'User-Agent': DEFAULT_UA,
      ...opts.headers
    },
    redirect: 'follow',
    signal: AbortSignal.timeout(opts.timeoutMs ?? 15000)
  });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} for ${url}`);
  }
  return await res.text();
}

export async function fetchBuffer(url: string, opts: FetchOptions = {}): Promise<{ buf: Buffer; headers: Headers; status: number }> {
  const res = await fetch(url, {
    method: opts.method ?? 'GET',
    body: opts.body,
    headers: {
      'User-Agent': DEFAULT_UA,
      ...opts.headers
    },
    redirect: 'follow',
    signal: AbortSignal.timeout(opts.timeoutMs ?? 20000)
  });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} for ${url}`);
  }
  const ab = await res.arrayBuffer();
  return { buf: Buffer.from(ab), headers: res.headers, status: res.status };
}

export async function cachedFetch(
  url: string,
  ttlMs: number,
  opts: FetchOptions = {}
): Promise<string | null> {
  const fresh = await readDiskCache(url, ttlMs);
  if (fresh !== null) return fresh;
  try {
    const text = await fetchText(url, opts);
    await writeDiskCache(url, text);
    return text;
  } catch {
    return await readDiskCacheStale(url);
  }
}
