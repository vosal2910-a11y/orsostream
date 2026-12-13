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

const memCache = new Map<string, { ts: number; data: unknown }>();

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
    memCache.delete(key);
    return null;
  }
  return hit.data as T;
}

export function setMem(key: string, data: unknown): void {
  if (memCache.size > 600) {
    const oldest = memCache.keys().next().value;
    if (oldest) memCache.delete(oldest);
  }
  memCache.set(key, { ts: Date.now(), data });
}

export function clearMemCache(): void {
  memCache.clear();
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

export async function expireAllCatalogCache(): Promise<void> {
  memCache.clear();
  try {
    const files = await fs.readdir(CACHE_DIR);
    const oldTime = new Date(1000);
    await Promise.all(
      files.map((f) => fs.utimes(path.join(CACHE_DIR, f), oldTime, oldTime).catch(() => undefined))
    );
  } catch {
    // ignore
  }
}
