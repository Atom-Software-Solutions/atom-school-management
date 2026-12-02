import {
  accessLevel,
  addMonths,
  allowedWhileReadOnly,
  daysLeft,
  effectiveStatus,
  enforcementEnabled,
  paidPeriod,
  subscriptionReminder,
  trialWindow,
} from './subscription.logic';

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


describe('read-only enforcement (Phase 4)', () => {
  it('is off unless SUBSCRIPTION_ENFORCEMENT is switched on', () => {
    expect(enforcementEnabled(undefined)).toBe(false);
    expect(enforcementEnabled('')).toBe(false);
    expect(enforcementEnabled('false')).toBe(false);
    for (const v of ['true', 'TRUE', '1', 'on', ' yes ']) expect(enforcementEnabled(v)).toBe(true);
  });

  it('a read-only school can read anything, but only write to recover', () => {
    expect(allowedWhileReadOnly('GET', '/api/schools/s1/students')).toBe(true);
    expect(allowedWhileReadOnly('POST', '/api/schools/s1/students')).toBe(false);
    expect(allowedWhileReadOnly('PATCH', '/students/x')).toBe(false);
    expect(allowedWhileReadOnly('DELETE', '/api/schools/s1/invoices/1')).toBe(false);
    // recovery paths
    expect(allowedWhileReadOnly('POST', '/api/auth/logout')).toBe(true);
    expect(allowedWhileReadOnly('POST', '/api/legal/user-acceptance')).toBe(true);
    expect(allowedWhileReadOnly('POST', '/api/schools/s1/subscription/checkout')).toBe(true);
    expect(allowedWhileReadOnly('POST', '/api/support/tickets')).toBe(true);
    expect(allowedWhileReadOnly('POST', '/api/assistant/chat?x=1')).toBe(true);
    // look-alikes are not exempt
    expect(allowedWhileReadOnly('POST', '/api/schools/s1/subscriptions-export')).toBe(false);
    expect(allowedWhileReadOnly('POST', '/api/authors')).toBe(false);
  });
});

describe('subscription reminders', () => {
  const sub = { status: 'TRIALING' as const, trial_ends_at: d('2026-12-14T05:00:00Z'), current_period_end: null };
  const at = (s: string) => subscriptionReminder(sub, d(s), 7)?.kind ?? null;

  it('sends 7 days before, the day before, on the day it ends, and when it turns read-only', () => {
    expect(at('2026-12-07T23:00:00Z')).toBe('ENDS_IN_7_DAYS');
    expect(at('2026-12-08T02:00:00Z')).toBe(null);
    expect(at('2026-12-13T02:00:00Z')).toBe('ENDS_TOMORROW');
    expect(at('2026-12-14T02:00:00Z')).toBe('ENDED');
    expect(at('2026-12-17T02:00:00Z')).toBe(null);
    expect(at('2026-12-21T02:00:00Z')).toBe('READ_ONLY');
    expect(at('2026-12-22T02:00:00Z')).toBe(null);
  });

  it('keys each reminder by the end date, so a renewal gets its own reminders', () => {
    const a = subscriptionReminder(sub, d('2026-12-13T02:00:00Z'), 7)!;
    const paid = { ...sub, status: 'ACTIVE' as const, current_period_end: d('2027-01-14T05:00:00Z') };
    const b = subscriptionReminder(paid, d('2027-01-13T02:00:00Z'), 7)!;
    expect(a.kind).toBe(b.kind);
    expect(a.key).not.toBe(b.key);
  });

  it('sends nothing for a canceled subscription', () => {
    expect(subscriptionReminder({ ...sub, status: 'CANCELED' }, d('2026-12-13T02:00:00Z'), 7)).toBe(null);
  });
});

describe('paid period', () => {
  const trial = { status: 'TRIALING' as const, trial_ends_at: d('2026-12-14T05:00:00Z'), current_period_end: null };

  it('paying during the trial starts the period when the trial ends (no days lost)', () => {
    const p = paidPeriod(trial, d('2026-12-01T00:00:00Z'), 1);
    expect(p.period_start.toISOString()).toBe('2026-12-14T05:00:00.000Z');
    expect(p.period_end.toISOString()).toBe('2027-01-14T05:00:00.000Z');
  });

  it('paying after it ended starts now; a term (4 months) and several periods add up', () => {
    const now = d('2026-12-25T10:00:00Z');
    expect(paidPeriod(trial, now, 4).period_start).toEqual(now);
    expect(paidPeriod(trial, now, 4).period_end.toISOString()).toBe('2027-04-25T10:00:00.000Z');
    expect(paidPeriod(trial, now, 1, 3).period_end.toISOString()).toBe('2027-03-25T10:00:00.000Z');
  });

  it('a renewal while paid extends from the current period end', () => {
    const paid = { ...trial, status: 'ACTIVE' as const, current_period_end: d('2027-01-14T05:00:00Z') };
    expect(paidPeriod(paid, d('2027-01-10T00:00:00Z'), 1).period_end.toISOString()).toBe('2027-02-14T05:00:00.000Z');
  });
});
