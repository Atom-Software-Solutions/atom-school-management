/**
 * Replaces the test database (DATABASE_URL_TEST_DB) with a fresh copy of production (DATABASE_URL).
 *   npm run db:clone-prod            (asks you to type "clone" to confirm)
 *   npm run db:clone-prod -- --yes   (no prompt)
 *
 * Production is only read (pg_dump). Everything in the test database is dropped and replaced.
 * Needs the PostgreSQL client tools (pg_dump, pg_restore, psql), version >= the server's.
 */
import 'dotenv/config';
import { spawnSync } from 'child_process';
import { existsSync, mkdtempSync, readdirSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import * as readline from 'readline';

const prodUrl = process.env.DATABASE_URL;
const testUrl = process.env.DATABASE_URL_TEST_DB;

function fail(msg: string): never {
  console.error(`\n✖ ${msg}`);
  process.exit(1);
}

/** Neon "-pooler" hosts go through PgBouncer, which pg_restore doesn't like; use the direct host. */
const direct = (url: string) => url.replace(/-pooler(\.[^/@]*neon\.tech)/, '$1');
const target = (url: string) => {
  const u = new URL(url);
  return `${u.hostname.replace('-pooler', '')}${u.pathname}`;
};

/** pg_dump etc. from PATH, or from the newest C:\Program Files\PostgreSQL\<n>\bin. */
function pgTool(name: string): string {
  const onPath = spawnSync(name, ['--version'], { shell: false });
  if (onPath.status === 0) return name;
  const base = 'C:\\Program Files\\PostgreSQL';
  if (existsSync(base)) {
    const versions = readdirSync(base).filter((v) => /^\d+$/.test(v)).sort((a, b) => +b - +a);
    for (const v of versions) {
      const exe = join(base, v, 'bin', `${name}.exe`);
      if (existsSync(exe)) return exe;
    }
  }
  fail(`${name} not found. Install the PostgreSQL client tools or add them to PATH.`);
}

function run(exe: string, args: string[]) {
  const res = spawnSync(exe, args, { stdio: 'inherit' });
  if (res.status !== 0) fail(`${exe} exited with code ${res.status}`);
}

async function confirm(): Promise<boolean> {
  if (process.argv.includes('--yes')) return true;
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  const answer = await new Promise<string>((r) => rl.question('Type "clone" to continue: ', r));
  rl.close();
  return answer.trim() === 'clone';
}

async function main() {
  if (process.env.NODE_ENV === 'production') fail('Refusing to run with NODE_ENV=production.');
  if (!prodUrl) fail('DATABASE_URL is not set.');
  if (!testUrl) fail('DATABASE_URL_TEST_DB is not set.');
  if (target(prodUrl) === target(testUrl)) fail('DATABASE_URL and DATABASE_URL_TEST_DB point at the same database.');

  console.log(`Copy FROM (read only): ${target(prodUrl)}`);
  console.log(`Replace   (wiped):     ${target(testUrl)}`);
  if (!(await confirm())) fail('Cancelled.');

  const pgDump = pgTool('pg_dump');
  const pgRestore = pgTool('pg_restore');
  const psql = pgTool('psql');
  const dir = mkdtempSync(join(tmpdir(), 'atom-clone-'));
  const dumpFile = join(dir, 'prod.dump');

  try {
    console.log('\n1/3 Dumping production…');
    run(pgDump, ['--format=custom', '--no-owner', '--no-privileges', `--file=${dumpFile}`, direct(prodUrl)]);

    console.log('\n2/3 Wiping the test database…');
    const dropAll = `
      DO $$ DECLARE s text; BEGIN
        FOR s IN SELECT nspname FROM pg_namespace
                 WHERE nspname NOT LIKE 'pg\\_%' AND nspname <> 'information_schema'
                   AND nspowner = (SELECT oid FROM pg_roles WHERE rolname = current_user)
        LOOP EXECUTE format('DROP SCHEMA %I CASCADE', s); END LOOP;
      END $$;
      CREATE SCHEMA IF NOT EXISTS public;`;
    run(psql, ['--quiet', '-v', 'ON_ERROR_STOP=1', '-c', dropAll, direct(testUrl)]);

    console.log('\n3/3 Restoring into the test database…');
    run(pgRestore, ['--no-owner', '--no-privileges', '--exit-on-error', `--dbname=${direct(testUrl)}`, dumpFile]);

    console.log('\n✔ Test database now matches production.');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

main();
