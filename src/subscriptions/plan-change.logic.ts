/** Changing plan mid-period (Phase 4b). Pure; the service loads and saves. */

const DAY_MS = 24 * 60 * 60 * 1000;
/** Average month, for pro-rating by days. */
const DAYS_PER_MONTH = 365 / 12;

export interface PlanPrice {
  id: string;
  name: string;
  price: { toNumber(): number } | number;
  interval_months: number;
  monthly_message_credits: number;
}

const num = (v: PlanPrice['price']) => (typeof v === 'number' ? v : v.toNumber());

/** Price per month, so monthly and per-term plans can be compared. */
export const monthlyPrice = (p: PlanPrice) => num(p.price) / p.interval_months;

export type PlanChangeQuote =
  /** No paid period running (trial or lapsed): a normal payment starts the new plan */
  | { type: 'NEW_PERIOD' }
  | { type: 'SAME' }
  /** Starts now: pay the difference for the days left, and get the month's credit difference */
  | { type: 'UPGRADE'; amount: number; days_left: number; credit_difference: number; effective_from: Date }
  /** Starts when the paid period ends; nothing to pay now, no refund */
  | { type: 'DOWNGRADE'; effective_from: Date };

/** Rounds up to the nearest 100 (UGX has no coins below that in use). */
const roundUp100 = (x: number) => Math.ceil(x / 100) * 100;

export function quotePlanChange(
  sub: { current_period_start?: Date | null; current_period_end: Date | null },
  current: PlanPrice | null,
  next: PlanPrice,
  now: Date,
): PlanChangeQuote {
  const end = sub.current_period_end;
  if (!end || end <= now || !current) return { type: 'NEW_PERIOD' };
  if (current.id === next.id) return { type: 'SAME' };
  const diff = monthlyPrice(next) - monthlyPrice(current);
  if (diff <= 0) return { type: 'DOWNGRADE', effective_from: end };
  // Only paid days count: a school that paid during its trial isn't charged for the free days left
  const from = sub.current_period_start && sub.current_period_start > now ? sub.current_period_start : now;
  const daysLeft = Math.ceil((end.getTime() - from.getTime()) / DAY_MS);
  return {
    type: 'UPGRADE',
    amount: roundUp100((diff * daysLeft) / DAYS_PER_MONTH),
    days_left: daysLeft,
    credit_difference: Math.max(0, next.monthly_message_credits - current.monthly_message_credits),
    effective_from: now,
  };
}

/** The plan a school is on at `now`: a scheduled change takes over once its date has come. */
export function planInEffect<T>(sub: { plan: T | null; scheduled_plan: T | null; scheduled_from: Date | null }, now: Date): T | null {
  if (sub.scheduled_plan && sub.scheduled_from && sub.scheduled_from <= now) return sub.scheduled_plan;
  return sub.plan;
}
