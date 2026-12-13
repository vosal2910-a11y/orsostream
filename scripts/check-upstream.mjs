import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const STATE_PATH = path.join(ROOT, 'upstream-state.json');

const REPO = 'AnantPlay/android';
const RELEASES_URL = `https://api.github.com/repos/${REPO}/releases/latest`;
const COMMIT_URL = `https://api.github.com/repos/${REPO}/commits/main`;
const CHANGELOG_URL = `https://raw.githubusercontent.com/${REPO}/main/CHANGELOG.md`;

async function main() {
  const current = JSON.parse(await fs.readFile(STATE_PATH, 'utf8'));

  const headers = {
    Accept: 'application/vnd.github+json',
    'User-Agent': 'OrsoStream-Upstream-Watcher'
  };

  const [relRes, comRes, clRes] = await Promise.all([
    fetch(RELEASES_URL, { headers }),
    fetch(COMMIT_URL, { headers }),
    fetch(CHANGELOG_URL, { headers })
  ]);

  if (!relRes.ok) {
    throw new Error(`GitHub releases API failed: ${relRes.status}`);
  }
  const rel = await relRes.json();
  const com = comRes.ok ? await comRes.json() : {};
  const changelog = clRes.ok ? await clRes.text() : '';

  const latestTag = rel.tag_name || current.trackedTag;
  const latestVersion = latestTag.replace(/^v/i, '');
  const latestCommit = com.sha || current.trackedCommit;

  const hasReleaseUpdate = latestTag !== current.trackedTag;
  const hasCommitUpdate = Boolean(latestCommit && latestCommit !== current.trackedCommit);

  const next = {
    ...current,
    latestTag,
    latestVersion,
    latestCommit,
    lastCheckedAt: new Date().toISOString()
  };

  if (process.argv.includes('--apply')) {
    next.trackedTag = latestTag;
    next.trackedVersion = latestVersion;
    next.trackedCommit = latestCommit;
    await fs.writeFile(STATE_PATH, JSON.stringify(next, null, 2) + '\n', 'utf8');
    if (changelog) {
      await fs.writeFile(path.join(ROOT, 'UPSTREAM_CHANGELOG.md'), changelog, 'utf8');
    }
  }

  console.log(
    JSON.stringify(
      {
        trackedTag: current.trackedTag,
        latestTag,
        trackedCommit: current.trackedCommit,
        latestCommit,
        hasReleaseUpdate,
        hasCommitUpdate
      },
      null,
      2
    )
  );

  if (process.env.GITHUB_OUTPUT) {
    await fs.appendFile(
      process.env.GITHUB_OUTPUT,
      `has_update=${hasReleaseUpdate || hasCommitUpdate}\nlatest_tag=${latestTag}\nlatest_commit=${latestCommit}\n`
    );
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
