import { execFileSync } from 'node:child_process';
import { appendFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

// Only audited presentation, packaging and documentation paths are exempt. Shared
// packages, auth, dependencies, fixtures and newly introduced files run the gate.
// Additions to this list require checking the protected-mail fixture imports.
const presentation = new Set([
  'web/src/components/DocPage.tsx',
  'web/src/components/component-renderers/AuthoredPageComponent.tsx',
  'web/src/hooks/useOpenWorkspaceRecord.ts',
  'web/src/lib/pageScrollRestoration.ts',
  'web/src/lib/pageScrollRestoration.test.ts',
  'web/src/lib/workspace-record-navigation.test.ts',
  'web/src/lib/authored-page-records.test.ts',
]);
// The harness launches the pinned SpacetimeDB image itself. It never
// reads Compose configuration, builds product images or loads web styles.
const packaging = new Set([
  '.dockerignore', 'docker-compose.yml', 'web/.dockerignore',
  'web/Dockerfile', 'worker/Dockerfile', 'web/app/globals.css',
  'web/public/narration/reader-highlight.css',
]);
const sha = /^[0-9a-f]{40}$/;
const documentation = path => /^(?:docs\/.*|[^/]+)\.md$/.test(path) ||
  /^(?:docs|web\/public)\/.+\.(?:png|jpe?g|webp|svg)$/.test(path);
const ordinaryFile = change => [change.oldMode, change.newMode].every(mode => ['000000', '100644', '100755'].includes(mode));
export const isPresentationChange = change => ordinaryFile(change) && (documentation(change.path) || presentation.has(change.path));

function isUnrelatedPearChange(root, change) {
  if (change.path === '.env.example') {
    // Only non-mail comments and blank lines may change. Preserve every
    // active setting and every mail-related line, including commented keys.
    if (change.oldMode !== '100644' || change.newMode !== '100644') return false;
    const settings = revision => git(root, ['cat-file', 'blob', revision]).split('\n')
      .filter(line => !/^\s*(?:#|$)/.test(line) || /mail|imap|smtp|sentinel|protected/i.test(line));
    return JSON.stringify(settings(change.oldSha)) === JSON.stringify(settings(change.newSha));
  }
  if (ordinaryFile(change) && packaging.has(change.path)) return true;
  if (!isPresentationChange(change)) return false;
  if (documentation(change.path)) return true;
  // An audited file can later acquire mail functionality. Its previous and
  // new contents must both remain unrelated to the protected-mail surface.
  for (const [mode, revision] of [[change.oldMode, change.oldSha], [change.newMode, change.newSha]]) {
    if (mode !== '000000' && /protected.?mail|sentinel/i.test(git(root, ['cat-file', 'blob', revision]))) return false;
  }
  return true;
}

function git(root, args) {
  return execFileSync('git', ['-C', root, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 120000, maxBuffer: 16 * 1024 * 1024 });
}
function ensureCommit(root, revision, fetchMissing) {
  if (!sha.test(revision)) throw Error('Invalid revision');
  try { git(root, ['cat-file', '-e', `${revision}^{commit}`]); }
  catch {
    if (!fetchMissing) throw Error('Missing revision');
    git(root, ['fetch', '--no-tags', '--depth=1', 'origin', revision]);
    git(root, ['cat-file', '-e', `${revision}^{commit}`]);
  }
}
export function changes(root, base, head) {
  const fields = git(root, ['diff', '--raw', '--no-abbrev', '--no-renames', '-z', base, head, '--']).split('\0');
  fields.pop();
  if (fields.length % 2) throw Error('Invalid diff');
  const result = [];
  for (let i = 0; i < fields.length; i += 2) {
    const match = /^:(\d{6}) (\d{6}) ([0-9a-f]{40}) ([0-9a-f]{40}) ([AMDT])$/.exec(fields[i]);
    if (!match) throw Error('Unrecognized change');
    result.push({ oldMode: match[1], newMode: match[2], oldSha: match[3], newSha: match[4], path: fields[i + 1] });
  }
  return result;
}

export function assessScope({ root = process.cwd(), base, head, fetchMissing = true, event, ref } = {}) {
  if (event !== undefined && event !== 'push') return { run: true, reason: 'Full conformance for non-push events' };
  try {
    if (!sha.test(base ?? '') || !sha.test(head ?? '')) throw Error('Missing PR revisions');
    // A synthetic merge or an unexpected checkout cannot prove scope.
    if (git(root, ['rev-parse', 'HEAD']).trim() !== head) throw Error('Checkout differs from PR head');
    // A branch creation has a zero before-SHA. Only use a known main
    // ancestor for a new topic branch. Unknown history still requires the gate.
    if (base === '0'.repeat(40) && event === 'push' && ref?.startsWith('refs/heads/') && ref !== 'refs/heads/main') {
      base = git(root, ['rev-parse', '--verify', 'refs/remotes/origin/main^{commit}']).trim();
      git(root, ['merge-base', '--is-ancestor', base, head]);
      if (base === head) throw Error('No branch diff');
    }
    ensureCommit(root, base, fetchMissing);
    ensureCommit(root, head, fetchMissing);
    const diff = changes(root, base, head);
    if (diff.length === 0 || !diff.every(change => isUnrelatedPearChange(root, change))) {
      return { run: true, reason: 'Empty diff or changes outside audited paths' };
    }
    return { run: false, reason: 'Only audited presentation, packaging or documentation files changed' };
  } catch {
    // Missing history, failed fetches, unusual modes and unknown event shapes
    // must never silently remove compatibility coverage.
    return { run: true, reason: 'Could not verify an unrelated change' };
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const result = assessScope({
    base: process.env.PR_BASE_SHA, head: process.env.PR_HEAD_SHA,
    event: process.env.GITHUB_EVENT_NAME, ref: process.env.GITHUB_REF,
  });
  console.log(`protected-mail: ${result.run ? 'RUN' : 'SKIP'} — ${result.reason}`);
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `run=${result.run}\n`);
}
