import { monthlyPrice, planInEffect, quotePlanChange } from './plan-change.logic';

const plan = (id: string, price: number, interval_months = 1, credits = 0) => ({ id, name: id, price, interval_months, monthly_message_credits: credits });
const starter = plan('STARTER_MONTHLY', 450_000, 1, 1500);
const standard = plan('STANDARD_MONTHLY', 750_000, 1, 3000);
const standardTerm = plan('STANDARD_TERM', 2_625_000, 4, 3000);
const premium = plan('PREMIUM_MONTHLY', 1_000_000, 1, 6000);
const now = new Date('2026-12-10T00:00:00Z');
const in15Days = { current_period_end: new Date('2026-12-25T00:00:00Z') };

describe('plan change', () => {
  it('compares plans per month, so a term plan is cheaper per month than monthly', () => {
    expect(monthlyPrice(standardTerm)).toBe(656_250);
    expect(monthlyPrice(standardTerm)).toBeLessThan(monthlyPrice(standard));
  });

  it('upgrade: pays the monthly difference for the days left, rounded up to 100, and gets the credit difference', () => {
    const q = quotePlanChange(in15Days, starter, premium, now);
    // (1,000,000 - 450,000) × 15 / 30.4167 = 271,232.9 → 271,300
    expect(q).toEqual({ type: 'UPGRADE', amount: 271_300, days_left: 15, credit_difference: 4500, effective_from: now });
  });

  it('a school that paid during its trial pays only for paid days', () => {
    const q = quotePlanChange(
      { current_period_start: new Date('2026-12-14T00:00:00Z'), current_period_end: new Date('2027-01-14T00:00:00Z') },
      starter,
      premium,
      now,
    );
    expect(q).toMatchObject({ type: 'UPGRADE', days_left: 31 });
  });

  it('downgrade: starts when the paid period ends, nothing to pay', () => {
    expect(quotePlanChange(in15Days, premium, starter, now)).toEqual({ type: 'DOWNGRADE', effective_from: in15Days.current_period_end });
  });

  it('monthly to per-term on the same tier waits for renewal (it is cheaper per month)', () => {
    expect(quotePlanChange(in15Days, standard, standardTerm, now).type).toBe('DOWNGRADE');
  });

  it('a trial or lapsed school starts a plan with a normal payment', () => {
    expect(quotePlanChange({ current_period_end: null }, null, premium, now)).toEqual({ type: 'NEW_PERIOD' });
    expect(quotePlanChange({ current_period_end: new Date('2026-12-01T00:00:00Z') }, starter, premium, now)).toEqual({ type: 'NEW_PERIOD' });
  });

  it('the same plan is SAME (used to cancel a waiting downgrade)', () => {
    expect(quotePlanChange(in15Days, standard, standard, now)).toEqual({ type: 'SAME' });
  });

  it('a scheduled plan takes over on its date', () => {
    const sub = { plan: 'premium', scheduled_plan: 'starter', scheduled_from: new Date('2026-12-25T00:00:00Z') };
    expect(planInEffect(sub, new Date('2026-12-24T23:59:00Z'))).toBe('premium');
    expect(planInEffect(sub, new Date('2026-12-25T00:00:00Z'))).toBe('starter');
    expect(planInEffect({ plan: 'premium', scheduled_plan: null, scheduled_from: null }, now)).toBe('premium');
  });
});
