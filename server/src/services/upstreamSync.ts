import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DATA_DIR, SCRIPTS_DIR } from '../utils/cache.js';
import { fetchText } from '../utils/http.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const UPSTREAM_MANIFEST_PATH = path.resolve(__dirname, '../../../upstream-state.json');
const RUNTIME_UPSTREAM_PATH = path.join(DATA_DIR, 'upstream-runtime.json');

const RELEASES_API = 'https://api.github.com/repos/AnantPlay/android/releases?per_page=10';
const COMMITS_API = 'https://api.github.com/repos/AnantPlay/android/commits/main';
const DEFAULT_SCRIPTS_BASE = 'https://raw.githubusercontent.com/AnantPlay/scripts/main/';
const SCRIPT_NAMES = ['frame.js', 'roles.js', 'spatnav.js', 'autosearch.js'] as const;

export interface UpstreamStatus {
  orsoVersion: string;
  trackedVersion: string;
  trackedTag: string;
  trackedCommit: string;
  latestUpstreamTag: string;
  latestUpstreamVersion: string;
  latestUpstreamCommit: string;
  hasNewUpstreamRelease: boolean;
  hasNewUpstreamCommit: boolean;
  releaseNotes: string;
  lastCheckedAt: string;
  scriptsLastSyncedAt: string;
  scriptsReady: boolean;
}

let cachedStatus: UpstreamStatus = {
  orsoVersion: '1.0.0',
  trackedVersion: '2.32.0',
  trackedTag: 'v2.32.0',
  trackedCommit: '',
  latestUpstreamTag: 'v2.32.0',
  latestUpstreamVersion: '2.32.0',
  latestUpstreamCommit: '',
  hasNewUpstreamRelease: false,
  hasNewUpstreamCommit: false,
  releaseNotes: '',
  lastCheckedAt: '',
  scriptsLastSyncedAt: '',
  scriptsReady: false
};

const scriptCache = new Map<string, string>();

function compareSemver(a: string, b: string): number {
  const pa = a.replace(/^v/i, '').split('.').map((n) => parseInt(n, 10) || 0);
  const pb = b.replace(/^v/i, '').split('.').map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < 3; i++) {
    if ((pa[i] ?? 0) !== (pb[i] ?? 0)) return (pa[i] ?? 0) - (pb[i] ?? 0);
  }
  return 0;
}

export async function initUpstreamSync(): Promise<void> {
  try {
    const raw = await fs.readFile(UPSTREAM_MANIFEST_PATH, 'utf8');
    const parsed = JSON.parse(raw);
    cachedStatus.trackedTag = parsed.trackedTag || 'v2.32.0';
    cachedStatus.trackedVersion = parsed.trackedVersion || '2.32.0';
    cachedStatus.trackedCommit = parsed.trackedCommit || '';
    cachedStatus.latestUpstreamTag = cachedStatus.trackedTag;
    cachedStatus.latestUpstreamVersion = cachedStatus.trackedVersion;
  } catch {
    // defaults ok
  }

  try {
    const runtimeRaw = await fs.readFile(RUNTIME_UPSTREAM_PATH, 'utf8');
    const rt = JSON.parse(runtimeRaw);
    cachedStatus = { ...cachedStatus, ...rt, trackedVersion: cachedStatus.trackedVersion, trackedTag: cachedStatus.trackedTag, trackedCommit: cachedStatus.trackedCommit };
  } catch {
    // first run
  }

  // Load cached scripts from disk
  for (const name of SCRIPT_NAMES) {
    try {
      const txt = await fs.readFile(path.join(SCRIPTS_DIR, name), 'utf8');
      if (txt.trim()) scriptCache.set(name, txt);
    } catch {
      // not yet downloaded
    }
  }
  cachedStatus.scriptsReady = SCRIPT_NAMES.every((n) => scriptCache.has(n));

  // Initial sync in background (lazy TTL checks handle subsequent updates with zero idle timers on Render)
  void syncScripts();
  void checkUpstreamUpdates();
}

let lastCheckTs = 0;
let lastScriptSyncTs = 0;

export function maybeTriggerLazyUpstreamSync(): void {
  const now = Date.now();
  if (now - lastCheckTs > 3600_000) {
    lastCheckTs = now;
    void checkUpstreamUpdates();
  }
  if (now - lastScriptSyncTs > 6 * 3600_000) {
    lastScriptSyncTs = now;
    void syncScripts();
  }
}

export async function syncScripts(baseUrl = DEFAULT_SCRIPTS_BASE): Promise<boolean> {
  const base = baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`;
  await fs.mkdir(SCRIPTS_DIR, { recursive: true });
  let updated = false;
  for (const name of SCRIPT_NAMES) {
    try {
      const txt = await fetchText(`${base}${name}`, { timeoutMs: 12000 });
      if (!txt.trim() || txt.trim().startsWith('<')) continue;
      if (scriptCache.get(name) !== txt) {
        const target = path.join(SCRIPTS_DIR, name);
        const tmp = `${target}.tmp`;
        await fs.writeFile(tmp, txt, 'utf8');
        await fs.rename(tmp, target);
        scriptCache.set(name, txt);
        updated = true;
      }
    } catch {
      // keep existing copy on error
    }
  }
  cachedStatus.scriptsLastSyncedAt = new Date().toISOString();
  cachedStatus.scriptsReady = SCRIPT_NAMES.every((n) => scriptCache.has(n));
  await saveRuntimeStatus();
  return updated || cachedStatus.scriptsReady;
}

export function getScript(name: string): string {
  return scriptCache.get(name) ?? '';
}

export async function checkUpstreamUpdates(): Promise<UpstreamStatus> {
  try {
    const [relRaw, commitRaw] = await Promise.all([
      fetchText(RELEASES_API, {
        headers: { Accept: 'application/vnd.github+json' },
        timeoutMs: 12000
      }),
      fetchText(COMMITS_API, {
        headers: { Accept: 'application/vnd.github+json' },
        timeoutMs: 12000
      }).catch(() => '')
    ]);

    const releases = JSON.parse(relRaw) as Array<{
      tag_name: string;
      draft?: boolean;
      prerelease?: boolean;
      body?: string;
    }>;

    let latestTag = cachedStatus.trackedTag;
    let latestVer = cachedStatus.trackedVersion;
    const notes: string[] = [];

    for (const r of releases) {
      if (r.draft || r.prerelease) continue;
      const v = r.tag_name.replace(/^v/i, '');
      if (notes.length === 0) {
        latestTag = r.tag_name;
        latestVer = v;
      }
      if (compareSemver(v, cachedStatus.trackedVersion) > 0) {
        notes.push(`${r.tag_name}\n${(r.body ?? '').trim()}`);
      } else if (notes.length === 0 && r.body) {
        notes.push(`${r.tag_name}\n${r.body.trim()}`);
        break;
      }
    }

    let latestCommit = cachedStatus.trackedCommit;
    if (commitRaw) {
      try {
        const c = JSON.parse(commitRaw);
        if (c.sha) latestCommit = c.sha;
      } catch {
        // ignore
      }
    }

    cachedStatus = {
      ...cachedStatus,
      latestUpstreamTag: latestTag,
      latestUpstreamVersion: latestVer,
      latestUpstreamCommit: latestCommit,
      hasNewUpstreamRelease: compareSemver(latestVer, cachedStatus.trackedVersion) > 0,
      hasNewUpstreamCommit: Boolean(latestCommit && cachedStatus.trackedCommit && latestCommit !== cachedStatus.trackedCommit),
      releaseNotes: notes.join('\n\n'),
      lastCheckedAt: new Date().toISOString()
    };
    await saveRuntimeStatus();
  } catch (err) {
    console.warn('[UpstreamSync] Release check failed:', (err as Error).message);
  }
  return cachedStatus;
}

export function getUpstreamStatus(): UpstreamStatus {
  return cachedStatus;
}

async function saveRuntimeStatus(): Promise<void> {
  try {
    await fs.mkdir(DATA_DIR, { recursive: true });
    await fs.writeFile(RUNTIME_UPSTREAM_PATH, JSON.stringify(cachedStatus, null, 2), 'utf8');
  } catch {
    // ignore
  }
}
