/**
 * When a sign-in ends on its own (pure: no database).
 *
 * IDLE: no signed-in request for 30 minutes (each request resets it).
 * SESSION_LIMIT: 12 hours since the person signed in, however active (refreshing doesn't reset it).
 *
 * Activity is written at most every 2 minutes (activity.logic TOUCH_EVERY_MS), so the idle limit
 * can land up to 2 minutes late; never early.
 */
export const IDLE_LIMIT_MS = 30 * 60 * 1000;
export const SESSION_LIMIT_MS = 12 * 60 * 60 * 1000;

export type SessionEndReason = 'IDLE_TIMEOUT' | 'SESSION_LIMIT';

export const SESSION_END_MESSAGES: Record<SessionEndReason, string> = {
  IDLE_TIMEOUT: 'You were signed out after 30 minutes of inactivity. Please sign in again.',
  SESSION_LIMIT: 'Your session has ended after 12 hours. Please sign in again.',
};

/** Why this sign-in has ended, or null while it's still within both limits. */
export function sessionLimitReached(
  s: { authTime: Date; lastActiveAt: Date },
  now: Date,
): SessionEndReason | null {
  if (now.getTime() - s.authTime.getTime() >= SESSION_LIMIT_MS) return 'SESSION_LIMIT';
  if (now.getTime() - s.lastActiveAt.getTime() >= IDLE_LIMIT_MS) return 'IDLE_TIMEOUT';
  return null;
}

/** The sign-in time carried in a token (`auth_time`, seconds), else the given fallback. */
export function authTimeOf(payload: { auth_time?: unknown }, fallback: Date): Date {
  const t = payload.auth_time;
  return typeof t === 'number' && Number.isFinite(t) ? new Date(t * 1000) : fallback;
}
