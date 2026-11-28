import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

// A cancelled CI job is killed without running test-protected-mail.sh's EXIT
// trap, so its database container keeps running and holds memory on the host
// until someone removes it. Every database that script starts carries this
// label, and the next run removes labelled databases no live run can own.
export const databaseLabel = 'pro.pear.ci=protected-mail-database';
// Longer than the Pear CI job timeout (35 minutes): a database this old belongs
// to a run that is gone, so a concurrent run's database is never taken.
export const defaultMaxAgeMinutes = 60;

const dockerCli = args => execFileSync('docker', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
const lines = text => text.split('\n').map(line => line.trim()).filter(Boolean);

export function staleDatabases(containers, now, maxAgeMs) {
  return containers.filter(({ id, created }) => {
    // Docker reports nanoseconds; Date.parse is only specified to milliseconds.
    const started = Date.parse(String(created).replace(/(\.\d{3})\d+/, '$1'));
    if (!id || Number.isNaN(started)) throw Error('Unreadable database container record');
    return now - started > maxAgeMs;
  }).map(({ id }) => id);
}

export function removeStaleDatabases({ docker = dockerCli, now = Date.now(), maxAgeMinutes = defaultMaxAgeMinutes } = {}) {
  if (!(maxAgeMinutes > 0)) throw Error('Expected a positive maximum database age');
  const exists = id => { try { docker(['inspect', '--format', '{{.Id}}', id]); return true; } catch { return false; } };
  const containers = [];
  for (const id of lines(docker(['ps', '--all', '--quiet', '--no-trunc', '--filter', `label=${databaseLabel}`]))) {
    // Another run may remove its own database between the listing and here.
    try { containers.push({ id, created: docker(['inspect', '--format', '{{.Created}}', id]).trim() }); }
    catch (error) { if (exists(id)) throw error; }
  }
  const stale = staleDatabases(containers, now, maxAgeMinutes * 60_000);
  for (const id of stale) {
    try { docker(['rm', '--force', '--volumes', id]); }
    catch (error) { if (exists(id)) throw error; }
  }
  return stale;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  if (process.argv[2] === '--label') console.log(databaseLabel);
  else {
    const maxAgeMinutes = Number(process.env.PEAR_PROTECTED_MAIL_STALE_DATABASE_MINUTES || defaultMaxAgeMinutes);
    // Identifiers only: container logs may hold fixture data and stay unread.
    console.log(`PASS protected_mail_stale_databases removed=${removeStaleDatabases({ maxAgeMinutes }).length}`);
  }
}
