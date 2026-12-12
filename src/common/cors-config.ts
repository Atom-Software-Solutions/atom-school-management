/**
 * Which websites may call the API from a browser (pure: no Nest).
 *
 * CORS_ORIGIN is a comma-separated list of origins, e.g.
 *   https://app.atomschools.com,https://atom-frontend-*-atom-team.vercel.app
 * A `*` inside an entry matches one or more letters, digits or hyphens (for Vercel Preview
 * frontends); it never matches a dot or slash, so `https://*.vercel.app` can't be satisfied by
 * `https://evil.com/x.vercel.app` or `https://a.b.vercel.app`.
 *
 * In production the list is required, and a bare `*` (any website) is refused: the API used to
 * fall back to allowing every origin with credentials whenever CORS_ORIGIN was unset.
 * Elsewhere (local development, tests), an unset list allows any origin.
 */
export type CorsDecision = (origin: string | undefined) => boolean;

const ANY = new Set(['*', 'true']);

export function isProductionEnv(env: NodeJS.ProcessEnv): boolean {
  return env.NODE_ENV === 'production' || !!env.VERCEL;
}

function originPattern(entry: string): RegExp {
  const escaped = entry.replace(/\/+$/, '').replace(/[.+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`^${escaped.replace(/\*/g, '[a-z0-9-]+')}$`, 'i');
}

/** Builds the origin check from the environment, or throws when production has no safe list. */
export function corsOriginCheck(env: NodeJS.ProcessEnv = process.env): CorsDecision {
  const raw = env.CORS_ORIGIN?.trim() ?? '';
  const entries = raw.split(',').map((o) => o.trim()).filter(Boolean);
  const allowsAny = entries.length === 0 || entries.some((o) => ANY.has(o.toLowerCase()));

  if (allowsAny) {
    if (isProductionEnv(env)) {
      throw new Error(
        'CORS_ORIGIN must list the frontend origins in production (e.g. https://app.example.com), not be empty or "*".',
      );
    }
    return () => true;
  }

  const patterns = entries.map(originPattern);
  // No Origin header: not a cross-site browser request (curl, server-to-server, same-origin GET)
  return (origin) => !origin || patterns.some((p) => p.test(origin));
}
