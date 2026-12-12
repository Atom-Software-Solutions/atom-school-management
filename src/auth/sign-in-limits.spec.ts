import { lockedMessage, minutesUntilUnlocked, resetEmailOnCooldown, SIGN_IN_WINDOW_MS } from './sign-in-limits';

const now = new Date('2026-12-12T12:00:00Z');
const ago = (ms: number) => new Date(now.getTime() - ms);
const HOUR = 60 * 60 * 1000;

describe('minutesUntilUnlocked', () => {
  it('counts down from when the oldest failure leaves the window', () => {
    expect(minutesUntilUnlocked(ago(5 * 60_000), now)).toBe(10);
  });
  it('is never less than a minute', () => {
    expect(minutesUntilUnlocked(ago(SIGN_IN_WINDOW_MS), now)).toBe(1);
  });
  it('reads naturally', () => {
    expect(lockedMessage(1)).toContain('1 minute,');
    expect(lockedMessage(7)).toContain('7 minutes');
  });
});

describe('resetEmailOnCooldown', () => {
  it('holds a second email for 2 minutes', () => {
    expect(resetEmailOnCooldown(new Date(now.getTime() + HOUR - 60_000), HOUR, now)).toBe(true);
    expect(resetEmailOnCooldown(new Date(now.getTime() + HOUR - 3 * 60_000), HOUR, now)).toBe(false);
  });
  it('allows the first email', () => {
    expect(resetEmailOnCooldown(null, HOUR, now)).toBe(false);
  });
});
