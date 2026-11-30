/**
 * Which database the app talks to.
 * - NODE_ENV=production → DATABASE_URL (the live database).
 * - Anything else → DATABASE_URL_TEST_DB, a copy refreshed with `npm run db:clone-prod`.
 *   If it isn't set we fall back to DATABASE_URL with a loud warning.
 */
export function resolveDatabaseUrl(env: NodeJS.ProcessEnv = process.env): string | undefined {
  if (env.NODE_ENV === 'production') return env.DATABASE_URL;
  if (env.DATABASE_URL_TEST_DB) return env.DATABASE_URL_TEST_DB;
  console.warn(
    '[database] DATABASE_URL_TEST_DB is not set; development is using DATABASE_URL. Set it to keep development off production.',
  );
  return env.DATABASE_URL;
}
