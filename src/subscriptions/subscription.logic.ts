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

// --- Phase 4: enforcement ----------------------------------------------------

/** Error code (`error.reason` in the response) when a read-only school tries to change something. */
export const SUBSCRIPTION_READ_ONLY = 'SUBSCRIPTION_READ_ONLY';

/**
 * Enforcement is off until SUBSCRIPTION_ENFORCEMENT is set (true/1/on/yes), so schools are never
 * locked before they have a way to pay. Status, banners and reminders work either way.
 */
export function enforcementEnabled(value: string | undefined = process.env.SUBSCRIPTION_ENFORCEMENT): boolean {
  return /^(1|true|on|yes)$/i.test((value ?? '').trim());
}

const READ_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/**
 * What a read-only school can still do: read anything, and write only to sign in and out, accept
 * terms, see and pay for its subscription, ask Atom and contact support. `path` may include /api.
 */
export function allowedWhileReadOnly(method: string, path: string): boolean {
  if (READ_METHODS.has(method.toUpperCase())) return true;
  const p = path.replace(/^\/api(?=\/|$)/, '').split('?')[0];
  return (
    /^\/(auth|legal|assistant|support)(\/|$)/.test(p) ||
    /^\/schools\/[^/]+\/subscription(\/|$)/.test(p) ||
    /^\/internal\//.test(p)
  );
}

/** Reminder emails, each sent once for a given end date. */
export type SubscriptionReminderKind = 'ENDS_IN_7_DAYS' | 'ENDS_TOMORROW' | 'ENDED' | 'READ_ONLY';

const utcDay = (d: Date) => Math.floor(d.getTime() / DAY_MS);

/**
 * Which reminder (if any) the daily job sends today: 7 days and 1 day before the trial or paid
 * period ends, on the day it ends (grace starts), and on the day the school becomes read-only.
 * `key` identifies it so a rerun on the same day (or a later run) never sends it twice.
 */
export function subscriptionReminder(
  sub: SubscriptionDates,
  now: Date,
  graceDays: number,
): { kind: SubscriptionReminderKind; key: string } | null {
  if (sub.status === 'CANCELED') return null;
  const end = entitlementEnd(sub);
  const today = utcDay(now);
  const toEnd = utcDay(end) - today;
  let kind: SubscriptionReminderKind | null = null;
  if (toEnd === 7) kind = 'ENDS_IN_7_DAYS';
  else if (toEnd === 1) kind = 'ENDS_TOMORROW';
  else if (toEnd === 0) kind = 'ENDED';
  else if (graceDays > 0 && utcDay(addDays(end, graceDays)) === today) kind = 'READ_ONLY';
  return kind ? { kind, key: `${kind}:${end.toISOString()}` } : null;
}

/**
 * The period a payment buys. It starts when the current trial or paid period ends, so nobody loses
 * days by paying early; if that's already past (grace or read-only), it starts now.
 */
export function paidPeriod(sub: SubscriptionDates, now: Date, intervalMonths: number, periods = 1) {
  const end = entitlementEnd(sub);
  const start = end > now ? end : now;
  return { period_start: start, period_end: addMonths(start, intervalMonths * periods) };
}
