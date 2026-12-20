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
    const versions = readdirSync(base)
      .filter((v) => /^\d+$/.test(v))
      .sort((a, b) => +b - +a);
    for (const v of versions) {
      const exe = join(base, v, 'bin', `${name}.exe`);
      if (existsSync(exe)) return exe;
    }
  }
  fail(`${name} not found. Install the PostgreSQL client tools or add them to PATH.`);
}

/** Runs a query with psql and returns its rows as text (tab-separated, no headers). */
function query(psql: string, url: string, sql: string): string {
  const res = spawnSync(psql, ['--quiet', '--no-align', '--tuples-only', '--field-separator=\t', '-v', 'ON_ERROR_STOP=1', '-c', sql, url], {
    encoding: 'utf8',
  });
  if (res.status !== 0) fail(`psql failed: ${res.stderr || res.stdout}`);
  return res.stdout.trim();
}

/** Schemas we own (what the dump contains), excluding Postgres' own. */
const USER_SCHEMAS = `nspname NOT LIKE 'pg\\_%' AND nspname <> 'information_schema'`;

/** "schema.table<TAB>rows" for every table, exact counts, sorted: used to compare the two databases. */
const COUNT_ROWS = `
  DO $$ BEGIN CREATE TEMP TABLE _counts(t text, n bigint); END $$;
  DO $$ DECLARE r record; c bigint; BEGIN
    FOR r IN SELECT schemaname, tablename FROM pg_tables WHERE schemaname NOT LIKE 'pg\\_%' AND schemaname <> 'information_schema'
    LOOP EXECUTE format('SELECT count(*) FROM %I.%I', r.schemaname, r.tablename) INTO c;
         INSERT INTO _counts VALUES (r.schemaname || '.' || r.tablename, c); END LOOP;
  END $$;
  SELECT t || E'\t' || n FROM _counts ORDER BY t;`;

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
    // Drop every schema we own, plus "public": on Neon it belongs to pg_database_owner, so an
    // owner filter alone leaves it (and Prisma's _prisma_migrations in it) behind.
    const dropAll = `
      SET client_min_messages = warning;
      DO $$ DECLARE s text; BEGIN
        FOR s IN SELECT nspname FROM pg_namespace
                 WHERE ${USER_SCHEMAS} AND nspname <> 'public'
                   AND nspowner = (SELECT oid FROM pg_roles WHERE rolname = current_user)
        LOOP EXECUTE format('DROP SCHEMA %I CASCADE', s); END LOOP;
      END $$;
      DROP SCHEMA IF EXISTS public CASCADE;
      CREATE SCHEMA public;`;
    run(psql, ['--quiet', '-v', 'ON_ERROR_STOP=1', '-c', dropAll, direct(testUrl)]);

    // Refuse to restore on top of leftovers in the schemas we're about to restore: that's what makes
    // pg_restore fail half way. Schemas production doesn't have (e.g. neon_auth, which Neon manages
    // when Neon Auth is on for the project) are left alone; they don't clash.
    const prodSchemas = query(psql, direct(prodUrl), `SELECT quote_literal(nspname) FROM pg_namespace WHERE ${USER_SCHEMAS}`)
      .split('\n')
      .filter(Boolean)
      .join(',');
    const left = query(psql, direct(testUrl), `SELECT schemaname || '.' || tablename FROM pg_tables WHERE schemaname IN (${prodSchemas})`);
    if (left) fail(`The test database still has tables after wiping (not owned by this login?):\n${left}`);

    console.log('\n3/3 Restoring into the test database…');
    run(pgRestore, ['--no-owner', '--no-privileges', '--exit-on-error', `--dbname=${direct(testUrl)}`, dumpFile]);

    console.log('\nChecking the copy…');
    const sql = `SELECT migration_name FROM public._prisma_migrations WHERE finished_at IS NOT NULL ORDER BY migration_name`;
    if (query(psql, direct(prodUrl), sql) !== query(psql, direct(testUrl), sql)) {
      fail('Migrations differ between production and the test database after restoring.');
    }
    // Production may change while we copy, so a table that grew there isn't an error; a missing
    // table, or fewer rows in production than in the copy, is.
    const counts = (url: string) =>
      new Map(
        query(psql, direct(url), COUNT_ROWS)
          .split('\n')
          .filter(Boolean)
          .map((l) => {
            const [t, n] = l.split('\t');
            return [t, Number(n)] as const;
          }),
      );
    const [prod, test] = [counts(prodUrl), counts(testUrl)];
    const problems = [...prod].filter(([t, n]) => !test.has(t) || test.get(t)! > n).map(([t, n]) => `${t}: production ${n}, test ${test.get(t) ?? 'missing'}`);
    if (problems.length) fail(`The copy doesn't match production:\n${problems.join('\n')}`);
    const grew = [...prod].filter(([t, n]) => test.get(t)! < n).length;

    console.log(`\n✔ Test database now matches production (${prod.size} tables${grew ? `; ${grew} gained rows in production during the copy` : ''}).`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

main();
