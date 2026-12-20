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
    // Ended by the 30-minute idle or 12-hour limit (auth/session-limits.ts)
    if (s.ended_reason === 'IDLE_TIMEOUT' || s.ended_reason === 'SESSION_LIMIT') return 'TIMED_OUT';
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
  const browser = /Edg\//.test(ua)
    ? 'Edge'
    : /OPR\/|Opera/.test(ua)
      ? 'Opera'
      : /Chrome\//.test(ua)
        ? 'Chrome'
        : /Firefox\//.test(ua)
          ? 'Firefox'
          : /Safari\//.test(ua)
            ? 'Safari'
            : 'Browser';
  const os = /Android/.test(ua)
    ? 'Android'
    : /iPhone|iPad|iOS/.test(ua)
      ? 'iPhone/iPad'
      : /Windows/.test(ua)
        ? 'Windows'
        : /Mac OS X|Macintosh/.test(ua)
          ? 'Mac'
          : /Linux/.test(ua)
            ? 'Linux'
            : 'unknown system';
  return `${browser} on ${os}`;
}

/** Failed sign-ins within a day that flag an account */
export const FAILED_FLAG_COUNT = 5;
/** Failed sign-ins within a day that flag an IP address (several accounts guessed from one place) */
export const FAILED_IP_FLAG_COUNT = 10;
const DAY_MS = 24 * 60 * 60 * 1000;

export type Flag = { kind: 'FAILED_SIGN_INS'; count: number } | { kind: 'NEW_COUNTRY'; country: string };

/**
 * Unusual signs for one person: many failed sign-ins in the last day, or their latest sign-in
 * from a country not seen in their earlier sign-ins (only when earlier ones have a location).
 */
export function flagsFor(
  sessions: { created_at: Date; location: string | null }[],
  failures: { created_at: Date }[],
  now: Date,
  countryOf: (l?: string | null) => string | null,
): Flag[] {
  const flags: Flag[] = [];
  const recentFailures = failures.filter((f) => now.getTime() - f.created_at.getTime() <= DAY_MS).length;
  if (recentFailures >= FAILED_FLAG_COUNT) flags.push({ kind: 'FAILED_SIGN_INS', count: recentFailures });
  const sorted = [...sessions].sort((a, b) => +b.created_at - +a.created_at);
  const latest = countryOf(sorted[0]?.location);
  const earlier = new Set(
    sorted
      .slice(1)
      .map((s) => countryOf(s.location))
      .filter((c): c is string => !!c),
  );
  if (latest && earlier.size && !earlier.has(latest)) flags.push({ kind: 'NEW_COUNTRY', country: latest });
  return flags;
}
