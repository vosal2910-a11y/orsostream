import crypto from 'node:crypto';
import type { Request, Response } from 'express';
import { Readable } from 'node:stream';
import { DEFAULT_UA } from '../utils/http.js';

export interface StreamSession {
  id: string;
  headers: Record<string, string>;
  createdAt: number;
}

const sessions = new Map<string, StreamSession>();

// Cleanup old proxy sessions after 12h
setInterval(() => {
  const cutoff = Date.now() - 12 * 3600 * 1000;
  for (const [id, s] of sessions.entries()) {
    if (s.createdAt < cutoff) sessions.delete(id);
  }
}, 3600_000);

export function createStreamSession(headers: Record<string, string> = {}): string {
  const id = crypto.randomBytes(8).toString('hex');
  sessions.set(id, { id, headers, createdAt: Date.now() });
  return id;
}

export function getStreamSession(id?: string): Record<string, string> {
  if (!id) return {};
  return sessions.get(id)?.headers ?? {};
}

function buildUpstreamHeaders(req: Request, sessionHeaders: Record<string, string>, includeRange = true): Record<string, string> {
  const out: Record<string, string> = {
    'User-Agent': sessionHeaders['user-agent'] || sessionHeaders['User-Agent'] || DEFAULT_UA
  };
  for (const [k, v] of Object.entries(sessionHeaders)) {
    const lk = k.toLowerCase();
    if (['referer', 'origin', 'cookie', 'authorization', 'x-requested-with'].includes(lk)) {
      out[k] = v;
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

export function rewriteM3u8(content: string, baseUrl: string, sid: string): string {
  const lines = content.split(/\r?\n/);
  const out: string[] = [];

  const toProxy = (rawUrl: string, isManifest: boolean) => {
    const abs = resolveRelative(baseUrl, rawUrl);
    const endpoint = isManifest || /\.m3u8(\?|$)/i.test(abs) ? '/api/proxy/m3u8' : '/api/proxy/seg';
    return `${endpoint}?sid=${encodeURIComponent(sid)}&url=${encodeURIComponent(abs)}`;
  };

  let expectVariantUrl = false;
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) {
      out.push(line);
      continue;
    }
    if (trimmed.startsWith('#')) {
      if (trimmed.startsWith('#EXT-X-STREAM-INF')) {
        expectVariantUrl = true;
      }
      // Rewrite URI="..." attributes inside #EXT-X-KEY, #EXT-X-MAP, #EXT-X-MEDIA, #EXT-X-I-FRAME-STREAM-INF
      const rewritten = line.replace(/URI="([^"]+)"/g, (_, uri: string) => {
        const isManifest = trimmed.startsWith('#EXT-X-MEDIA') || trimmed.startsWith('#EXT-X-I-FRAME-STREAM-INF');
        return `URI="${toProxy(uri, isManifest)}"`;
      });
      out.push(rewritten);
    } else {
      out.push(toProxy(trimmed, expectVariantUrl));
      expectVariantUrl = false;
    }
  }
  return out.join('\n');
}

export async function handleProxyM3u8(req: Request, res: Response): Promise<void> {
  const url = String(req.query.url ?? '');
  const sid = String(req.query.sid ?? '');
  if (!/^https?:\/\//i.test(url)) {
    res.status(400).send('Invalid URL');
    return;
  }
  try {
    const headers = buildUpstreamHeaders(req, getStreamSession(sid), false);
    const upstream = await fetch(url, {
      headers,
      redirect: 'follow',
      signal: AbortSignal.timeout(20000)
    });
    if (!upstream.ok) {
      res.status(upstream.status).send(`Upstream HTTP ${upstream.status}`);
      return;
    }
    const finalUrl = upstream.url || url;
    const text = await upstream.text();
    res.setHeader('Content-Type', 'application/vnd.apple.mpegurl; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Access-Control-Allow-Origin', '*');
    if (text.trim().startsWith('#EXTM3U')) {
      res.send(rewriteM3u8(text, finalUrl, sid));
    } else {
      res.send(text);
    }
  } catch (err) {
    res.status(502).send(`Proxy error: ${(err as Error).message}`);
  }
}

export async function handleProxySegment(req: Request, res: Response): Promise<void> {
  const url = String(req.query.url ?? '');
  const sid = String(req.query.sid ?? '');
  const downloadName = typeof req.query.download === 'string' ? req.query.download : '';
  if (!/^https?:\/\//i.test(url)) {
    res.status(400).send('Invalid URL');
    return;
  }
  try {
    const headers = buildUpstreamHeaders(req, getStreamSession(sid), true);
    const upstream = await fetch(url, {
      headers,
      redirect: 'follow',
      signal: AbortSignal.timeout(30000)
    });

    res.status(upstream.status);
    const copyHeaders = ['content-type', 'content-length', 'content-range', 'accept-ranges'];
    for (const h of copyHeaders) {
      const val = upstream.headers.get(h);
      if (val) res.setHeader(h, val);
    }
    if (!upstream.headers.get('accept-ranges')) {
      res.setHeader('Accept-Ranges', 'bytes');
    }
    res.setHeader('Access-Control-Allow-Origin', '*');
    if (downloadName) {
      res.setHeader('Content-Disposition', `attachment; filename="${downloadName.replace(/[^a-zA-Z0-9._-]/g, '_')}"`);
    }

    if (!upstream.body) {
      res.end();
      return;
    }
    const nodeStream = Readable.fromWeb(upstream.body as Parameters<typeof Readable.fromWeb>[0]);
    nodeStream.on('error', () => {
      if (!res.headersSent) res.status(502);
      res.end();
    });
    nodeStream.pipe(res);
  } catch (err) {
    if (!res.headersSent) res.status(502).send(`Segment proxy error: ${(err as Error).message}`);
  }
}
