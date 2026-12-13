import fs from 'node:fs/promises';
import path from 'node:path';
import { DATA_DIR } from '../utils/cache.js';
import { fetchText } from '../utils/http.js';

// Mirrors AnantPlay/android AdBlock.java: HaGeZi Pro mini + popupads
const SOURCES = [
  'https://raw.githubusercontent.com/hagezi/dns-blocklists/main/wildcard/pro.mini-onlydomains.txt',
  'https://raw.githubusercontent.com/hagezi/dns-blocklists/main/wildcard/popupads-onlydomains.txt'
];
const WEEK_MS = 7 * 24 * 3600 * 1000;
const BLOCKLIST_FILE = path.join(DATA_DIR, 'blocklist.txt');

let blockedHosts = new Set<string>();
let refreshing = false;

export function adBlockStats(): { count: number; refreshing: boolean } {
  return { count: blockedHosts.size, refreshing };
}

export function isDomainBlocked(host: string | null | undefined): boolean {
  if (!host) return false;
  let h = host.toLowerCase().replace(/:\d+$/, '');
  while (h) {
    if (blockedHosts.has(h)) return true;
    const dot = h.indexOf('.');
    if (dot < 0) break;
    h = h.slice(dot + 1);
  }
  return false;
}

function parseList(text: string, target: Set<string>): void {
  const lines = text.split('\n');
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim().toLowerCase();
    if (!line || line.startsWith('#')) continue;
    target.add(line);
  }
}

export async function loadAdBlock(): Promise<void> {
  try {
    const stat = await fs.stat(BLOCKLIST_FILE);
    const content = await fs.readFile(BLOCKLIST_FILE, 'utf8');
    const next = new Set<string>();
    parseList(content, next);
    if (next.size > 0) blockedHosts = next;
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
    const next = new Set<string>();
    const chunks: string[] = [];
    for (const url of SOURCES) {
      const txt = await fetchText(url, { timeoutMs: 25000 });
      parseList(txt, next);
      chunks.push(txt);
    }
    if (next.size < 10000) return false;
    await fs.mkdir(DATA_DIR, { recursive: true });
    const tmp = `${BLOCKLIST_FILE}.tmp`;
    await fs.writeFile(tmp, chunks.join('\n'), 'utf8');
    await fs.rename(tmp, BLOCKLIST_FILE);
    blockedHosts = next;
    return true;
  } catch (err) {
    console.warn('[AdBlock] Refresh failed:', (err as Error).message);
    return false;
  } finally {
    refreshing = false;
  }
}
