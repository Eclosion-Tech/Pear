import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { databaseLabel, defaultMaxAgeMinutes, removeStaleDatabases, staleDatabases } from './protected-mail-stale-databases.mjs';

const now = Date.parse('2026-01-01T12:00:00Z');
// Docker prints nine fractional digits.
const minutesAgo = minutes => new Date(now - minutes * 60_000).toISOString().replace('Z', '123456Z');

function fakeDocker(created, { failRemove = [] } = {}) {
  const calls = [];
  const docker = args => {
    calls.push(args);
    const id = args.at(-1);
    if (args[0] === 'ps') return Object.keys(created).join('\n') + '\n';
    if (args[0] === 'inspect') {
      if (!(id in created) || created[id] === null) throw Error('No such object');
      return args.includes('{{.Created}}') ? `${created[id]}\n` : `${id}\n`;
    }
    if (args[0] === 'rm') {
      if (failRemove.includes(id)) throw Error('removal refused');
      delete created[id];
      return '';
    }
    throw Error(`unexpected docker ${args[0]}`);
  };
  return { docker, calls, removed: () => calls.filter(args => args[0] === 'rm').map(args => args.at(-1)) };
}

test('only databases older than the limit are stale', () => {
  const containers = [
    { id: 'old', created: minutesAgo(61) },
    { id: 'edge', created: minutesAgo(60) },
    { id: 'live', created: minutesAgo(5) },
  ];
  assert.deepEqual(staleDatabases(containers, now, 60 * 60_000), ['old']);
});

test('an unreadable creation time fails instead of guessing', () => {
  assert.throws(() => staleDatabases([{ id: 'odd', created: 'yesterday' }], now, 60_000), /Unreadable/);
  assert.throws(() => staleDatabases([{ id: '', created: minutesAgo(90) }], now, 60_000), /Unreadable/);
});

test('removes a leftover database and leaves a live run alone', () => {
  const fake = fakeDocker({ leftover: minutesAgo(28 * 60), live: minutesAgo(12) });
  assert.deepEqual(removeStaleDatabases({ docker: fake.docker, now }), ['leftover']);
  assert.deepEqual(fake.calls[0], ['ps', '--all', '--quiet', '--no-trunc', '--filter', `label=${databaseLabel}`]);
  assert.deepEqual(fake.calls.find(args => args[0] === 'rm'), ['rm', '--force', '--volumes', 'leftover']);
  assert.deepEqual(fake.removed(), ['leftover']);
});

test('nothing labelled means nothing is inspected or removed', () => {
  const fake = fakeDocker({});
  assert.deepEqual(removeStaleDatabases({ docker: fake.docker, now }), []);
  assert.equal(fake.calls.length, 1);
});

test('a database that disappears during the sweep is skipped', () => {
  const fake = fakeDocker({ gone: null, leftover: minutesAgo(90) });
  assert.deepEqual(removeStaleDatabases({ docker: fake.docker, now }), ['leftover']);
});

test('a leftover database that cannot be removed fails the sweep', () => {
  const fake = fakeDocker({ stuck: minutesAgo(90) }, { failRemove: ['stuck'] });
  assert.throws(() => removeStaleDatabases({ docker: fake.docker, now }), /removal refused/);
});

test('the limit must be positive and stays above the CI job timeout', () => {
  assert.throws(() => removeStaleDatabases({ docker: fakeDocker({}).docker, now, maxAgeMinutes: 0 }), /positive/);
  assert.throws(() => removeStaleDatabases({ docker: fakeDocker({}).docker, now, maxAgeMinutes: Number.NaN }), /positive/);
  const workflow = readFileSync(new URL('../../.forgejo/workflows/pear-ci.yml', import.meta.url), 'utf8');
  const timeout = Number(/protected-mail:[\s\S]*?timeout-minutes: (\d+)/.exec(workflow)[1]);
  assert.ok(defaultMaxAgeMinutes > timeout);
});

test('the conformance script labels its database and sweeps before building', () => {
  const script = readFileSync(new URL('./test-protected-mail.sh', import.meta.url), 'utf8');
  assert.match(script, /docker run --detach --label "\$protected_mail_database_label" /);
  assert.match(script, /protected_mail_database_label=\$\(node scripts\/ci\/protected-mail-stale-databases\.mjs --label\)/);
  const sweep = script.indexOf('node scripts/ci/protected-mail-stale-databases.mjs\n');
  assert.ok(sweep > 0 && sweep < script.indexOf('build_fixture_dependencies'));
});
