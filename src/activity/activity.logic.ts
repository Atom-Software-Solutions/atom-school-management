/** How long people are on Atom (pure: no database). */

/** "Last active" is written at most this often, to keep it cheap */
export const TOUCH_EVERY_MS = 2 * 60 * 1000;
/** A gap longer than this between requests is a break, not time on */
export const BREAK_AFTER_MS = 30 * 60 * 1000;
/** Active within this long = "on now" */
export const ON_NOW_MS = 5 * 60 * 1000;

/**
 * What to store after a signed-in request, or null when it's too soon to bother.
 * Active time grows by the time since the last activity, unless that gap was a break.
 */
export function nextActivity(
  session: { created_at: Date; last_active_at: Date | null; active_seconds: number },
  now: Date,
): { last_active_at: Date; active_seconds: number } | null {
  const last = session.last_active_at ?? session.created_at;
  const gap = now.getTime() - last.getTime();
  if (gap < TOUCH_EVERY_MS && session.last_active_at) return null;
  const counted = gap > 0 && gap <= BREAK_AFTER_MS ? Math.round(gap / 1000) : 0;
  return { last_active_at: now, active_seconds: session.active_seconds + counted };
}

/** ENDED: closed before the reason was recorded (2026-12-08); REVOKED: ended by an admin or an account change */
export type SessionEnd = 'ON_NOW' | 'IDLE' | 'SIGNED_OUT' | 'PASSWORD_CHANGED' | 'REVOKED' | 'ENDED' | 'TIMED_OUT';

/** How a session stands or ended, for the activity view. */
export function sessionEnd(
  s: { is_active: boolean; revoked_at: Date | null; ended_reason: string | null; expires_at: Date; last_active_at: Date | null; created_at: Date },
  now: Date,
): SessionEnd {
  if (s.revoked_at || !s.is_active) {
    if (s.ended_reason === 'SIGNED_OUT' || s.ended_reason === 'PASSWORD_CHANGED') return s.ended_reason;
    return s.ended_reason ? 'REVOKED' : 'ENDED';
  }
  if (s.expires_at <= now) return 'TIMED_OUT';
  const last = s.last_active_at ?? s.created_at;
  return now.getTime() - last.getTime() <= ON_NOW_MS ? 'ON_NOW' : 'IDLE';
}

/** "Chrome on Windows" from a user-agent string (enough for support, not a full parser). */
export function deviceLabel(userAgent: string | null | undefined): string {
  if (!userAgent) return 'Unknown device';
  const ua = userAgent;
  const browser = /Edg\//.test(ua) ? 'Edge' : /OPR\/|Opera/.test(ua) ? 'Opera' : /Chrome\//.test(ua) ? 'Chrome' : /Firefox\//.test(ua) ? 'Firefox' : /Safari\//.test(ua) ? 'Safari' : 'Browser';
  const os = /Android/.test(ua) ? 'Android' : /iPhone|iPad|iOS/.test(ua) ? 'iPhone/iPad' : /Windows/.test(ua) ? 'Windows' : /Mac OS X|Macintosh/.test(ua) ? 'Mac' : /Linux/.test(ua) ? 'Linux' : 'unknown system';
  return `${browser} on ${os}`;
}
