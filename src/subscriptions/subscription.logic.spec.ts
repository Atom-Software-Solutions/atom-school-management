import { accessLevel, addMonths, daysLeft, effectiveStatus, trialWindow } from './subscription.logic';

const d = (s: string) => new Date(s);

describe('subscription rules', () => {
  const trial = { status: 'TRIALING' as const, ...trialWindow(d('2026-11-01T08:00:00Z'), 30), current_period_end: null };

  it('a 30-day trial ends exactly 30 days after it starts', () => {
    expect(trial.trial_ends_at.toISOString()).toBe('2026-12-01T08:00:00.000Z');
  });

  it('trial -> past due (7-day grace) -> suspended, at exact boundaries', () => {
    expect(effectiveStatus(trial, d('2026-12-01T07:59:59Z'), 7)).toBe('TRIALING');
    expect(effectiveStatus(trial, d('2026-12-01T08:00:00Z'), 7)).toBe('PAST_DUE');
    expect(effectiveStatus(trial, d('2026-12-08T07:59:59Z'), 7)).toBe('PAST_DUE');
    expect(effectiveStatus(trial, d('2026-12-08T08:00:00Z'), 7)).toBe('SUSPENDED');
  });

  it('a paid period takes precedence over the trial', () => {
    const paid = { ...trial, status: 'ACTIVE' as const, current_period_end: d('2027-03-01T00:00:00Z') };
    expect(effectiveStatus(paid, d('2027-01-15T00:00:00Z'), 7)).toBe('ACTIVE');
    expect(effectiveStatus(paid, d('2027-03-03T00:00:00Z'), 7)).toBe('PAST_DUE');
  });

  it('canceled stays canceled', () => {
    expect(effectiveStatus({ ...trial, status: 'CANCELED' }, d('2026-11-02T00:00:00Z'), 7)).toBe('CANCELED');
  });

  it('full access until suspended, then read-only', () => {
    expect(accessLevel('PAST_DUE')).toBe('FULL');
    expect(accessLevel('SUSPENDED')).toBe('READ_ONLY');
    expect(accessLevel('CANCELED')).toBe('READ_ONLY');
  });

  it('adds calendar months, clamping month ends', () => {
    expect(addMonths(d('2026-01-31T10:00:00Z'), 1).toISOString()).toBe('2026-02-28T10:00:00.000Z');
    expect(addMonths(d('2026-09-15T00:00:00Z'), 4).toISOString()).toBe('2027-01-15T00:00:00.000Z');
  });

  it('days left rounds up and never goes negative', () => {
    expect(daysLeft(d('2026-11-03T00:00:00Z'), d('2026-11-01T12:00:00Z'))).toBe(2);
    expect(daysLeft(d('2026-11-01T00:00:00Z'), d('2026-11-05T00:00:00Z'))).toBe(0);
  });
});
