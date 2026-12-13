import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const DATA_DIR = path.resolve(__dirname, '../../data');
export const CACHE_DIR = path.join(DATA_DIR, 'cache');
export const SCRIPTS_DIR = path.join(DATA_DIR, 'scripts');
export const SOURCES_DIR = path.join(DATA_DIR, 'sources');
export const SUBS_DIR = path.join(DATA_DIR, 'subs');

// Strict memory-budgeted LRU cache (max 16 MB or 400 entries) to keep Render 512MB RAM rock-solid
const MAX_MEM_BYTES = 16 * 1024 * 1024;
const MAX_MEM_ENTRIES = 400;

interface MemEntry {
  ts: number;
  bytes: number;
  data: unknown;
}

const memCache = new Map<string, MemEntry>();
let totalMemBytes = 0;

function estimateBytes(v: unknown): number {
  if (typeof v === 'string') return v.length * 2;
  try {
    return JSON.stringify(v).length * 2;
  } catch {
    return 4096;
  }
}

export async function ensureDirs(): Promise<void> {
  await Promise.all([
    fs.mkdir(DATA_DIR, { recursive: true }),
    fs.mkdir(CACHE_DIR, { recursive: true }),
    fs.mkdir(SCRIPTS_DIR, { recursive: true }),
    fs.mkdir(SOURCES_DIR, { recursive: true }),
    fs.mkdir(SUBS_DIR, { recursive: true })
  ]);
}

export function sha1(input: string): string {
  return crypto.createHash('sha1').update(input).digest('hex');
}

export function getMem<T>(key: string, ttlMs: number): T | null {
  const hit = memCache.get(key);
  if (!hit) return null;
  if (Date.now() - hit.ts > ttlMs) {
    totalMemBytes -= hit.bytes;
    memCache.delete(key);
    return null;
  }
  // LRU promote
  memCache.delete(key);
  memCache.set(key, hit);
  return hit.data as T;
}

export function setMem(key: string, data: unknown): void {
  const prev = memCache.get(key);
  if (prev) {
    totalMemBytes -= prev.bytes;
    memCache.delete(key);
  }
  const bytes = estimateBytes(data);
  if (bytes > MAX_MEM_BYTES / 4) return; // skip huge objects
  while ((totalMemBytes + bytes > MAX_MEM_BYTES || memCache.size >= MAX_MEM_ENTRIES) && memCache.size > 0) {
    const oldestKey = memCache.keys().next().value;
    if (!oldestKey) break;
    const old = memCache.get(oldestKey);
    if (old) totalMemBytes -= old.bytes;
    memCache.delete(oldestKey);
  }
  memCache.set(key, { ts: Date.now(), bytes, data });
  totalMemBytes += bytes;
}

export function memCacheStats(): { entries: number; bytes: number } {
  return { entries: memCache.size, bytes: totalMemBytes };
}

export function clearMemCache(): void {
  memCache.clear();
  totalMemBytes = 0;
}

export async function readDiskCache(key: string, maxAgeMs: number): Promise<string | null> {
  const file = path.join(CACHE_DIR, sha1(key));
  try {
    const stat = await fs.stat(file);
    if (Date.now() - stat.mtimeMs > maxAgeMs) return null;
    return await fs.readFile(file, 'utf8');
  } catch {
    return null;
  }
}

export async function readDiskCacheStale(key: string): Promise<string | null> {
  const file = path.join(CACHE_DIR, sha1(key));
  try {
    return await fs.readFile(file, 'utf8');
  } catch {
    return null;
  }
}

export async function writeDiskCache(key: string, content: string): Promise<void> {
  await fs.mkdir(CACHE_DIR, { recursive: true });
  const file = path.join(CACHE_DIR, sha1(key));
  const tmp = `${file}.tmp.${process.pid}.${Date.now()}`;
  await fs.writeFile(tmp, content, 'utf8');
  await fs.rename(tmp, file);
}
