/**
 * Pure subscription rules. Stored status records what has been *decided*
 * (trial, paid, canceled); the effective status also accounts for time passing,
 * so it is correct even before the scheduled expiry job (Phase 4) has run.
 */

export type SubscriptionStatus = 'TRIALING' | 'ACTIVE' | 'PAST_DUE' | 'SUSPENDED' | 'CANCELED';
export type AccessLevel = 'FULL' | 'READ_ONLY';

const DAY_MS = 86_400_000;

export const addDays = (d: Date, days: number) => new Date(d.getTime() + days * DAY_MS);

/** Calendar-month addition in UTC, clamped to the last day of the target month. */
export function addMonths(d: Date, months: number): Date {
  const target = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + months, 1,
    d.getUTCHours(), d.getUTCMinutes(), d.getUTCSeconds(), d.getUTCMilliseconds()));
  const lastDay = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
  target.setUTCDate(Math.min(d.getUTCDate(), lastDay));
  return target;
}

export function trialWindow(start: Date, trialDays: number) {
  return { trial_started_at: start, trial_ends_at: addDays(start, trialDays) };
}

export interface SubscriptionDates {
  status: SubscriptionStatus;
  trial_ends_at: Date;
  current_period_end: Date | null;
}

/** When the current entitlement (trial or paid period) ends. */
export function entitlementEnd(sub: SubscriptionDates): Date {
  // A paid period always wins over the trial, whichever stored status we are in.
  return sub.current_period_end ?? sub.trial_ends_at;
}

export function effectiveStatus(sub: SubscriptionDates, now: Date, graceDays: number): SubscriptionStatus {
  if (sub.status === 'CANCELED') return 'CANCELED';
  const end = entitlementEnd(sub);
  if (now < end) return sub.current_period_end ? 'ACTIVE' : 'TRIALING';
  if (now < addDays(end, graceDays)) return 'PAST_DUE';
  return 'SUSPENDED';
}

/** Decision: full access through the grace period, then read-only. Data is never deleted. */
export function accessLevel(status: SubscriptionStatus): AccessLevel {
  return status === 'SUSPENDED' || status === 'CANCELED' ? 'READ_ONLY' : 'FULL';
}

/** Whole days until `end`, rounded up; 0 once it has passed. */
export function daysLeft(end: Date, now: Date): number {
  return Math.max(0, Math.ceil((end.getTime() - now.getTime()) / DAY_MS));
}

export function describe(sub: SubscriptionDates, now: Date, graceDays: number) {
  const status = effectiveStatus(sub, now, graceDays);
  const end = entitlementEnd(sub);
  const graceEnds = addDays(end, graceDays);
  return {
    effective_status: status,
    access: accessLevel(status),
    entitlement_ends_at: end.toISOString(),
    grace_ends_at: graceEnds.toISOString(),
    days_left: daysLeft(end, now),
    grace_days_left: status === 'PAST_DUE' ? daysLeft(graceEnds, now) : null,
  };
}
