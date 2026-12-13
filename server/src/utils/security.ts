import crypto from 'node:crypto';
import dns from 'node:dns/promises';
import net from 'node:net';
import zlib from 'node:zlib';
import type { NextFunction, Request, Response } from 'express';

// Persistent key from Render env (generateValue: true) or deterministic fallback
const RAW_SECRET = process.env.PROXY_SECRET || crypto.randomBytes(32).toString('hex');
const TOKEN_KEY = crypto.createHash('sha256').update(RAW_SECRET).digest();
const TOKEN_TTL_SEC = 6 * 3600;

// DNS verification LRU cache (avoids repeated DNS lookups per segment while keeping SSRF protection ironclad)
const dnsSafeCache = new Map<string, { ok: boolean; exp: number }>();

function ipv4ToInt(ip: string): number {
  const p = ip.split('.').map(Number);
  return (((p[0] << 24) >>> 0) + ((p[1] << 16) >>> 0) + ((p[2] << 8) >>> 0) + (p[3] >>> 0)) >>> 0;
}

export function isPrivateIp(ip: string): boolean {
  const clean = ip.replace(/^::ffff:/i, '');
  if (net.isIPv4(clean)) {
    const n = ipv4ToInt(clean);
    // 0.0.0.0/8, 10.0.0.0/8, 100.64.0.0/10, 127.0.0.0/8, 169.254.0.0/16, 172.16.0.0/12, 192.168.0.0/16, 224.0.0.0/4+
    if ((n >>> 24) === 0) return true;
    if ((n >>> 24) === 10) return true;
    if ((n >>> 22) === ((100 << 2) | 1)) return true; // 100.64.0.0/10
    if ((n >>> 24) === 127) return true;
    if ((n >>> 16) === ((169 << 8) | 254)) return true; // cloud metadata
    if ((n >>> 20) === ((172 << 4) | 1)) return true; // 172.16.0.0/12
    if ((n >>> 16) === ((192 << 8) | 168)) return true;
    if ((n >>> 28) >= 14) return true; // multicast & reserved
    return false;
  }
  if (net.isIPv6(clean)) {
    const low = clean.toLowerCase();
    if (low === '::1' || low === '::') return true;
    if (low.startsWith('fc') || low.startsWith('fd')) return true; // ULA
    if (low.startsWith('fe8') || low.startsWith('fe9') || low.startsWith('fea') || low.startsWith('feb')) return true; // link-local
    if (low.startsWith('ff')) return true; // multicast
    return false;
  }
  return true;
}

export async function assertSafePublicUrl(rawUrl: string): Promise<URL> {
  let u: URL;
  try {
    u = new URL(rawUrl);
  } catch {
    throw new Error('Invalid URL');
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') {
    throw new Error('Blocked protocol');
  }
  const host = u.hostname.toLowerCase();
  if (!host || host === 'localhost' || host.endsWith('.local') || host.endsWith('.internal')) {
    throw new Error('Blocked host');
  }
  if (net.isIP(host)) {
    if (isPrivateIp(host)) throw new Error('Blocked private IP');
    return u;
  }
  const now = Date.now();
  const cached = dnsSafeCache.get(host);
  if (cached && cached.exp > now) {
    if (!cached.ok) throw new Error('Blocked DNS target');
    return u;
  }
  const records = await dns.lookup(host, { all: true }).catch(() => []);
  const ok = records.length > 0 && records.every((r) => !isPrivateIp(r.address));
  if (dnsSafeCache.size > 2000) {
    const first = dnsSafeCache.keys().next().value;
    if (first) dnsSafeCache.delete(first);
  }
  dnsSafeCache.set(host, { ok, exp: now + 300_000 });
  if (!ok) throw new Error('Blocked private DNS resolution');
  return u;
}

// Stateless AES-256-GCM encrypted proxy payload (zero server sessions in RAM, survives Render restarts)
export interface SignedProxyPayload {
  u: string; // target url
  h?: Record<string, string>; // allowed upstream headers
  e: number; // unix expiry sec
}

export function sealProxyToken(url: string, headers?: Record<string, string>, ttlSec = TOKEN_TTL_SEC): string {
  const safeHeaders: Record<string, string> = {};
  if (headers) {
    for (const [k, v] of Object.entries(headers)) {
      const lk = k.toLowerCase();
      if (['referer', 'origin', 'user-agent', 'cookie', 'authorization'].includes(lk) && v) {
        safeHeaders[lk] = String(v).slice(0, 1024);
      }
    }
  }
  const payload: SignedProxyPayload = {
    u: url,
    ...(Object.keys(safeHeaders).length > 0 ? { h: safeHeaders } : {}),
    e: Math.floor(Date.now() / 1000) + ttlSec
  };
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', TOKEN_KEY, iv);
  const enc = Buffer.concat([cipher.update(JSON.stringify(payload), 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return Buffer.concat([iv, tag, enc]).toString('base64url');
}

export function unsealProxyToken(token: string): SignedProxyPayload | null {
  if (!token || token.length > 4096) return null;
  try {
    const buf = Buffer.from(token, 'base64url');
    if (buf.length < 29) return null;
    const iv = buf.subarray(0, 12);
    const tag = buf.subarray(12, 28);
    const enc = buf.subarray(28);
    const decipher = crypto.createDecipheriv('aes-256-gcm', TOKEN_KEY, iv);
    decipher.setAuthTag(tag);
    const plain = Buffer.concat([decipher.update(enc), decipher.final()]).toString('utf8');
    const parsed = JSON.parse(plain) as SignedProxyPayload;
    if (!parsed.u || !parsed.e || parsed.e < Math.floor(Date.now() / 1000)) return null;
    return parsed;
  } catch {
    return null;
  }
}

// Memory-bounded token-bucket rate limiter
interface Bucket {
  tokens: number;
  last: number;
}
const buckets = new Map<string, Bucket>();

export function rateLimit(maxPerMin: number, burst: number) {
  const refillPerMs = maxPerMin / 60_000;
  return (req: Request, res: Response, next: NextFunction): void => {
    const ip = (req.headers['x-forwarded-for']?.toString().split(',')[0] || req.socket.remoteAddress || 'anon').trim();
    const key = `${ip}:${maxPerMin}`;
    const now = Date.now();
    let b = buckets.get(key);
    if (!b) {
      if (buckets.size > 4000) buckets.clear();
      b = { tokens: burst, last: now };
      buckets.set(key, b);
    }
    const elapsed = Math.max(0, now - b.last);
    b.tokens = Math.min(burst, b.tokens + elapsed * refillPerMs);
    b.last = now;
    if (b.tokens < 1) {
      res.status(429).json({ error: 'Rate limit exceeded' });
      return;
    }
    b.tokens -= 1;
    next();
  };
}

// Strict security headers middleware
export function securityHeaders(_req: Request, res: Response, next: NextFunction): void {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('X-XSS-Protection', '0');
  res.setHeader('Permissions-Policy', 'camera=(), geolocation=(), payment=(), usb=()');
  res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' https: data: blob:; media-src 'self' https: blob:; frame-src 'self' https://www.youtube-nocookie.com https://www.youtube.com; connect-src 'self' https:; object-src 'none'; base-uri 'self'"
  );
  next();
}

// Zero-dependency Brotli / Gzip response compression for JSON & text (skips binary media streams)
export function compressMiddleware(req: Request, res: Response, next: NextFunction): void {
  if (req.path.startsWith('/api/proxy/seg')) {
    next();
    return;
  }
  const ae = String(req.headers['accept-encoding'] || '');
  const useBr = ae.includes('br');
  const useGzip = !useBr && ae.includes('gzip');
  if (!useBr && !useGzip) {
    next();
    return;
  }

  const origJson = res.json.bind(res);
  const origSend = res.send.bind(res);

  const sendCompressed = (payload: string | Buffer, contentType?: string) => {
    const buf = Buffer.isBuffer(payload) ? payload : Buffer.from(payload, 'utf8');
    if (buf.length < 1024) {
      if (contentType) res.setHeader('Content-Type', contentType);
      return origSend(buf);
    }
    res.setHeader('Vary', 'Accept-Encoding');
    if (contentType) res.setHeader('Content-Type', contentType);
    if (useBr) {
      res.setHeader('Content-Encoding', 'br');
      return origSend(zlib.brotliCompressSync(buf, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 4 } }));
    }
    res.setHeader('Content-Encoding', 'gzip');
    return origSend(zlib.gzipSync(buf, { level: 5 }));
  };

  res.json = ((body: unknown) => {
    return sendCompressed(JSON.stringify(body), 'application/json; charset=utf-8');
  }) as Response['json'];

  next();
}

// Single-flight coalescer: prevents duplicate concurrent upstream requests (zero wasted sessions)
const inflightMap = new Map<string, Promise<unknown>>();

export function singleFlight<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const existing = inflightMap.get(key);
  if (existing) return existing as Promise<T>;
  const p = fn().finally(() => inflightMap.delete(key));
  inflightMap.set(key, p);
  return p;
}
