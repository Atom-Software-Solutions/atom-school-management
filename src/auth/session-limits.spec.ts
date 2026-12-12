import { authTimeOf, IDLE_LIMIT_MS, SESSION_LIMIT_MS, sessionLimitReached } from './session-limits';

const now = new Date('2026-12-12T12:00:00Z');
const ago = (ms: number) => new Date(now.getTime() - ms);
const MIN = 60_000;

describe('sessionLimitReached', () => {
  it('keeps an active sign-in', () => {
    expect(sessionLimitReached({ authTime: ago(2 * 60 * MIN), lastActiveAt: ago(5 * MIN) }, now)).toBeNull();
  });

  it('ends after 30 minutes idle', () => {
    expect(sessionLimitReached({ authTime: ago(60 * MIN), lastActiveAt: ago(29 * MIN) }, now)).toBeNull();
    expect(sessionLimitReached({ authTime: ago(60 * MIN), lastActiveAt: ago(IDLE_LIMIT_MS) }, now)).toBe('IDLE_TIMEOUT');
  });

  it('ends 12 hours after signing in, however active', () => {
    expect(sessionLimitReached({ authTime: ago(SESSION_LIMIT_MS), lastActiveAt: ago(1 * MIN) }, now)).toBe('SESSION_LIMIT');
  });
});

describe('authTimeOf', () => {
  it('reads auth_time (seconds) from the token', () => {
    expect(authTimeOf({ auth_time: now.getTime() / 1000 }, new Date(0))).toEqual(now);
  });

  it('falls back for tokens from before the limits', () => {
    expect(authTimeOf({}, now)).toEqual(now);
  });
});
