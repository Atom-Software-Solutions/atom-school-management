/** Placeholders that have shipped in this repo's code or examples: tokens signed with them can be forged by anyone. */
const KNOWN_PLACEHOLDERS = [
  'your-secret-key-change-in-production',
  'your-super-secret-jwt-key-change-this-in-production',
];

/**
 * The secret that signs and verifies JWTs. Refuses to start without a real one: a missing env
 * variable used to fall back to a placeholder from this repo, letting anyone sign their own tokens.
 */
export function jwtSecret(env: NodeJS.ProcessEnv = process.env): string {
  const secret = env.JWT_SECRET?.trim();
  if (!secret) throw new Error('JWT_SECRET is not set. Set it to a long random value (e.g. `openssl rand -base64 48`).');
  if (KNOWN_PLACEHOLDERS.includes(secret)) throw new Error('JWT_SECRET is still the example placeholder. Set it to a long random value.');
  if (secret.length < 32) console.warn('⚠️  JWT_SECRET is shorter than 32 characters; use a longer random value.');
  return secret;
}
