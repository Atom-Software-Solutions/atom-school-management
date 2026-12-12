import { isProductionEnv } from './cors-config';

/**
 * Whether to serve the Swagger UI and OpenAPI document at /api.
 *
 * Off in production (NODE_ENV=production or on Vercel): it maps every route, parameter and
 * role for anyone probing the API. On elsewhere. SWAGGER_ENABLED=true or false overrides
 * either way, e.g. to turn it on for a Vercel Preview the team tests against.
 */
export function swaggerEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  const flag = env.SWAGGER_ENABLED?.trim().toLowerCase();
  if (flag === 'true') return true;
  if (flag === 'false') return false;
  return !isProductionEnv(env);
}
