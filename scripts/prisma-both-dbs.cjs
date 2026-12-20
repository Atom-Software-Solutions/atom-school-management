#!/usr/bin/env node
/**
 * Runs a Prisma CLI command against both databases: DATABASE_URL_TEST_DB first, then DATABASE_URL.
 * Production only runs if the test run succeeded.
 *   npm run prisma:both -- migrate deploy
 *
 * Commands that reset or rewrite a database (migrate dev/reset, db push, ...) or open a UI (studio)
 * run on the test database only; ship their result to production with `migrate deploy`.
 */
require('dotenv').config();
const { spawnSync } = require('child_process');

const testUrl = process.env.DATABASE_URL_TEST_DB;
const prodUrl = process.env.DATABASE_URL;
const args = process.argv.slice(2);

if (!args.length) {
  console.error('Usage: npm run prisma:both -- <prisma command> [...args]');
  process.exit(1);
}
if (!testUrl) {
  console.error('DATABASE_URL_TEST_DB is not set in .env.');
  process.exit(1);
}

const command = args
  .filter((a) => !a.startsWith('-'))
  .slice(0, 2)
  .join(' ');
const TEST_ONLY = ['migrate dev', 'migrate reset', 'db push', 'db seed', 'studio'];
const testOnly = TEST_ONLY.some((c) => command === c || command.startsWith(`${c} `) || command.split(' ')[0] === c);

function runOn(label, url) {
  console.log(`\n▶ prisma ${args.join(' ')}  [${label}]`);
  const res = spawnSync('npx', ['prisma', ...args], {
    stdio: 'inherit',
    shell: process.platform === 'win32',
    env: { ...process.env, DATABASE_URL: url },
  });
  if (res.status !== 0) {
    console.error(`\n✖ Failed on ${label}.${label === 'test' ? ' Production was not touched.' : ''}`);
    process.exit(res.status ?? 1);
  }
}

runOn('test', testUrl);

if (testOnly) {
  console.log(`\n(prisma ${command} runs on the test database only. Use "migrate deploy" to apply migrations to production.)`);
} else if (!prodUrl) {
  console.error('\nDATABASE_URL is not set; skipped production.');
  process.exit(1);
} else {
  runOn('production', prodUrl);
}
