import type { Request, Response } from 'express';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { DEFAULT_UA } from '../utils/http.js';
import { assertSafePublicUrl, sealProxyToken, unsealProxyToken } from '../utils/security.js';

export function buildProxiedUrl(url: string, headers: Record<string, string> = {}): { proxiedUrl: string; isHls: boolean } {
  const isHls = /\.m3u8(\?|$)/i.test(url) || url.includes('m3u8');
  const token = sealProxyToken(url, headers);
  const endpoint = isHls ? '/api/proxy/m3u8' : '/api/proxy/seg';
  return { proxiedUrl: `${endpoint}?t=${encodeURIComponent(token)}`, isHls };
}

function buildUpstreamHeaders(req: Request, saved: Record<string, string> | undefined, includeRange: boolean): Record<string, string> {
  const out: Record<string, string> = {
    'User-Agent': saved?.['user-agent'] || DEFAULT_UA
  };
  if (saved) {
    for (const [k, v] of Object.entries(saved)) {
      if (['referer', 'origin', 'cookie', 'authorization'].includes(k) && v) {
        out[k] = v;
      }
    }
  }
  if (includeRange && typeof req.headers.range === 'string') {
    out.Range = req.headers.range;
  }
  return out;
}

function resolveRelative(base: string, rel: string): string {
  try {
    return new URL(rel, base).toString();
  } catch {
    return rel;
  }
}

export function rewriteM3u8Stateless(content: string, baseUrl: string, savedHeaders?: Record<string, string>): string {
  const lines = content.split(/\r?\n/);
  const out: string[] = new Array(lines.length);

  const seal = (rawUrl: string, isManifest: boolean) => {
    const abs = resolveRelative(baseUrl, rawUrl);
    const manifest = isManifest || /\.m3u8(\?|$)/i.test(abs);
    const token = sealProxyToken(abs, savedHeaders);
    return `${manifest ? '/api/proxy/m3u8' : '/api/proxy/seg'}?t=${encodeURIComponent(token)}`;
  };

  let expectVariant = false;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const trimmed = line.trim();
    if (!trimmed) {
      out[i] = line;
      continue;
    }
    if (trimmed.charCodeAt(0) === 35) {
      if (trimmed.startsWith('#EXT-X-STREAM-INF')) expectVariant = true;
      out[i] = line.includes('URI="')
        ? line.replace(/URI="([^"]+)"/g, (_, uri: string) =>
            `URI="${seal(uri, trimmed.startsWith('#EXT-X-MEDIA') || trimmed.startsWith('#EXT-X-I-FRAME-STREAM-INF'))}"`
          )
        : line;
    } else {
      out[i] = seal(trimmed, expectVariant);
      expectVariant = false;
    }
  }
  return out.join('\n');
}

export async function handleProxyM3u8(req: Request, res: Response): Promise<void> {
  const token = String(req.query.t ?? '');
  const payload = unsealProxyToken(token);
  if (!payload) {
    res.status(403).send('Invalid or expired stream token');
    return;
  }

  const ac = new AbortController();
  const timeout = setTimeout(() => ac.abort(), 18_000);
  res.on('close', () => ac.abort());

  try {
    await assertSafePublicUrl(payload.u);
    const upstream = await fetch(payload.u, {
      headers: buildUpstreamHeaders(req, payload.h, false),
      redirect: 'follow',
      signal: ac.signal
    });
    if (upstream.url && upstream.url !== payload.u) {
      await assertSafePublicUrl(upstream.url);
    }
    if (!upstream.ok) {
      await upstream.body?.cancel().catch(() => undefined);
      res.status(upstream.status).send(`Upstream HTTP ${upstream.status}`);
      return;
    }
    const text = await upstream.text();
    if (text.length > 4 * 1024 * 1024) {
      res.status(502).send('Manifest too large');
      return;
    }
    res.setHeader('Content-Type', 'application/vnd.apple.mpegurl; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.send(text.trim().startsWith('#EXTM3U') ? rewriteM3u8Stateless(text, upstream.url || payload.u, payload.h) : text);
  } catch (err) {
    if (!res.headersSent) res.status(502).send(`Proxy error: ${(err as Error).message}`);
  } finally {
    clearTimeout(timeout);
  }
}

export async function handleProxySegment(req: Request, res: Response): Promise<void> {
  const token = String(req.query.t ?? '');
  const payload = unsealProxyToken(token);
  if (!payload) {
    res.status(403).send('Invalid or expired stream token');
    return;
  }
  const downloadName = typeof req.query.download === 'string' ? req.query.download : '';

  const ac = new AbortController();
  const timeout = setTimeout(() => ac.abort(), 30_000);
  res.on('close', () => ac.abort());

  try {
    await assertSafePublicUrl(payload.u);
    const upstream = await fetch(payload.u, {
      headers: buildUpstreamHeaders(req, payload.h, true),
      redirect: 'follow',
      signal: ac.signal
    });
    if (upstream.url && upstream.url !== payload.u) {
      await assertSafePublicUrl(upstream.url);
    }

    res.status(upstream.status);
    for (const h of ['content-type', 'content-length', 'content-range', 'accept-ranges']) {
      const val = upstream.headers.get(h);
      if (val) res.setHeader(h, val);
    }
    if (!upstream.headers.get('accept-ranges')) {
      res.setHeader('Accept-Ranges', 'bytes');
    }
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Cache-Control', 'private, max-age=120');
    if (downloadName) {
      res.setHeader('Content-Disposition', `attachment; filename="${downloadName.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 120)}"`);
    }

    if (!upstream.body) {
      res.end();
      return;
    }

    const nodeStream = Readable.fromWeb(upstream.body as Parameters<typeof Readable.fromWeb>[0]);
    await pipeline(nodeStream, res).catch(() => undefined);
  } catch (err) {
    if (!res.headersSent) res.status(502).send(`Segment proxy error: ${(err as Error).message}`);
  } finally {
    clearTimeout(timeout);
  }
}
