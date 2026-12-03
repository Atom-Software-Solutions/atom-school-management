/**
 * Plan limits and features (Phase 4b). Pure functions; EntitlementsService loads the data.
 */

/** The plan a trial gets the features and limits of. */
export const TRIAL_PLAN_CODE = 'STANDARD_MONTHLY';
/** Message credits during the trial (instead of the plan's monthly allowance). */
export const TRIAL_MESSAGE_CREDITS = 200;

export interface PlanLimits {
  code: string;
  name: string;
  monthly_message_credits: number;
  monthly_chat_questions: number | null;
  max_students: number | null;
  feature_whatsapp: boolean;
  feature_assistant_data: boolean;
  priority_support: boolean;
}

export interface Entitlements {
  /** TRIAL: trial features; PLAN: the paid plan's; NONE: no plan found (safe minimum) */
  source: 'TRIAL' | 'PLAN' | 'NONE';
  plan_code: string | null;
  plan_name: string | null;
  monthly_message_credits: number;
  /** null = no monthly cap */
  monthly_chat_questions: number | null;
  max_students: number | null;
  features: { whatsapp: boolean; assistant_data: boolean; priority_support: boolean };
}

/** Used when no plan can be found: nothing paid-for, Ask Atom still answers help questions. */
const NONE: Entitlements = {
  source: 'NONE',
  plan_code: null,
  plan_name: null,
  monthly_message_credits: 0,
  monthly_chat_questions: 100,
  max_students: null,
  features: { whatsapp: false, assistant_data: false, priority_support: false },
};

const fromPlan = (p: PlanLimits, source: 'TRIAL' | 'PLAN'): Entitlements => ({
  source,
  plan_code: p.code,
  plan_name: source === 'TRIAL' ? 'Free trial' : p.name,
  monthly_message_credits: source === 'TRIAL' ? TRIAL_MESSAGE_CREDITS : p.monthly_message_credits,
  monthly_chat_questions: p.monthly_chat_questions,
  max_students: p.max_students,
  features: { whatsapp: p.feature_whatsapp, assistant_data: p.feature_assistant_data, priority_support: p.priority_support },
});

/**
 * A school that has never paid (no paid period) is on the trial and gets the trial plan's features.
 * Once paid, it keeps its plan's entitlements; being past due or read-only is handled by access, not here.
 */
export function resolveEntitlements(
  sub: { plan: PlanLimits | null; current_period_end: Date | null } | null,
  trialPlan: PlanLimits | null,
): Entitlements {
  if (sub?.current_period_end && sub.plan) return fromPlan(sub.plan, 'PLAN');
  if (trialPlan) return fromPlan(trialPlan, 'TRIAL');
  return NONE;
}

/** Schools' months follow Kampala time (UTC+3 all year, no daylight saving). */
const KAMPALA_OFFSET_MS = 3 * 60 * 60 * 1000;

/** Start of the current calendar month in Kampala, and of the next one (when limits reset). */
export function usageMonth(now: Date): { start: Date; resetsAt: Date } {
  const local = new Date(now.getTime() + KAMPALA_OFFSET_MS);
  const y = local.getUTCFullYear();
  const m = local.getUTCMonth();
  return {
    start: new Date(Date.UTC(y, m, 1) - KAMPALA_OFFSET_MS),
    resetsAt: new Date(Date.UTC(y, m + 1, 1) - KAMPALA_OFFSET_MS),
  };
}
