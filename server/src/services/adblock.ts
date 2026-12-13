import fs from 'node:fs/promises';
import path from 'node:path';
import { DATA_DIR } from '../utils/cache.js';
import { fetchText } from '../utils/http.js';

const SOURCES = [
  'https://raw.githubusercontent.com/hagezi/dns-blocklists/main/wildcard/pro.mini-onlydomains.txt',
  'https://raw.githubusercontent.com/hagezi/dns-blocklists/main/wildcard/popupads-onlydomains.txt'
];
const WEEK_MS = 7 * 24 * 3600 * 1000;
const BLOCKLIST_BIN = path.join(DATA_DIR, 'blocklist.bin');

// 64-bit FNV-1a sorted TypedArray: ~160k domains in ~1.2 MB off-heap RAM (vs ~35 MB Set<string>)
const FNV_OFFSET = 0xcbf29ce484222325n;
const FNV_PRIME = 0x100000001b3n;
const MASK64 = 0xffffffffffffffffn;

let hashes: BigUint64Array<ArrayBufferLike> = new BigUint64Array(0);
let refreshing = false;

function fnv1a64(s: string): bigint {
  let h = FNV_OFFSET;
  for (let i = 0; i < s.length; i++) {
    h ^= BigInt(s.charCodeAt(i));
    h = (h * FNV_PRIME) & MASK64;
  }
  return h;
}

function bsearch(arr: BigUint64Array, target: bigint): boolean {
  let lo = 0;
  let hi = arr.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >>> 1;
    const v = arr[mid];
    if (v === target) return true;
    if (v < target) lo = mid + 1;
    else hi = mid - 1;
  }
  return false;
}

export function adBlockStats(): { count: number; bytes: number; refreshing: boolean } {
  return { count: hashes.length, bytes: hashes.byteLength, refreshing };
}

export function isDomainBlocked(host: string | null | undefined): boolean {
  if (!host || hashes.length === 0) return false;
  let h = host.toLowerCase().replace(/:\d+$/, '');
  while (h) {
    if (bsearch(hashes, fnv1a64(h))) return true;
    const dot = h.indexOf('.');
    if (dot < 0) break;
    h = h.slice(dot + 1);
  }
  return false;
}

function compileHashes(texts: string[]): BigUint64Array {
  const raw: bigint[] = [];
  for (const text of texts) {
    let start = 0;
    while (start < text.length) {
      let end = text.indexOf('\n', start);
      if (end < 0) end = text.length;
      const line = text.slice(start, end).trim().toLowerCase();
      start = end + 1;
      if (!line || line.charCodeAt(0) === 35) continue; // '#'
      raw.push(fnv1a64(line));
    }
  }
  const arr = new BigUint64Array(raw.length);
  for (let i = 0; i < raw.length; i++) arr[i] = raw[i];
  arr.sort();
  // Deduplicate in-place
  let w = 0;
  for (let i = 0; i < arr.length; i++) {
    if (i === 0 || arr[i] !== arr[i - 1]) arr[w++] = arr[i];
  }
  return arr.slice(0, w);
}

export async function loadAdBlock(): Promise<void> {
  try {
    const stat = await fs.stat(BLOCKLIST_BIN);
    const buf = await fs.readFile(BLOCKLIST_BIN);
    if (buf.byteLength >= 8 && buf.byteLength % 8 === 0) {
      hashes = new BigUint64Array(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength));
    }
    if (Date.now() - stat.mtimeMs > WEEK_MS) {
      void refreshAdBlock();
    }
  } catch {
    void refreshAdBlock();
  }
}

export async function refreshAdBlock(): Promise<boolean> {
  if (refreshing) return false;
  refreshing = true;
  try {
    const texts: string[] = [];
    for (const url of SOURCES) {
      texts.push(await fetchText(url, { timeoutMs: 25000, maxBytes: 12 * 1024 * 1024 }));
    }
    const compiled = compileHashes(texts);
    if (compiled.length < 10000) return false;
    await fs.mkdir(DATA_DIR, { recursive: true });
    const tmp = `${BLOCKLIST_BIN}.tmp`;
    await fs.writeFile(tmp, Buffer.from(compiled.buffer, compiled.byteOffset, compiled.byteLength));
    await fs.rename(tmp, BLOCKLIST_BIN);
    hashes = compiled;
    return true;
  } catch (err) {
    console.warn('[AdBlock] Refresh failed:', (err as Error).message);
    return false;
  } finally {
    refreshing = false;
  }
}
