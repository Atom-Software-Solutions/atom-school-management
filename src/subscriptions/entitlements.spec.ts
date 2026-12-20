import { HttpException } from '@nestjs/common';
import { PlanLimits, resolveEntitlements, TRIAL_MESSAGE_CREDITS, usageMonth } from './entitlements.logic';
import { EntitlementsService } from './entitlements.service';

const plan = (over: Partial<PlanLimits> = {}): PlanLimits => ({
  code: 'STARTER_MONTHLY',
  name: 'Starter',
  monthly_message_credits: 1500,
  monthly_chat_questions: 300,
  max_students: null,
  feature_whatsapp: false,
  feature_assistant_data: false,
  priority_support: false,
  ...over,
});
const standard = plan({
  code: 'STANDARD_MONTHLY',
  name: 'Standard',
  monthly_message_credits: 3000,
  monthly_chat_questions: 1500,
  feature_whatsapp: true,
  feature_assistant_data: true,
});

describe('resolveEntitlements', () => {
  it('a school that never paid gets Standard features with trial credits', () => {
    const e = resolveEntitlements({ plan: null, current_period_end: null }, standard);
    expect(e).toMatchObject({ source: 'TRIAL', plan_name: 'Free trial', monthly_message_credits: TRIAL_MESSAGE_CREDITS, monthly_chat_questions: 1500 });
    expect(e.features).toEqual({ whatsapp: true, assistant_data: true, priority_support: false });
  });

  it('a paid school gets its own plan, even a smaller one than the trial', () => {
    const e = resolveEntitlements({ plan: plan(), current_period_end: new Date() }, standard);
    expect(e).toMatchObject({ source: 'PLAN', plan_code: 'STARTER_MONTHLY', monthly_message_credits: 1500, monthly_chat_questions: 300 });
    expect(e.features.whatsapp).toBe(false);
  });

  it('falls back to a safe minimum when no plan exists', () => {
    const e = resolveEntitlements(null, null);
    expect(e).toMatchObject({ source: 'NONE', monthly_message_credits: 0 });
    expect(e.features.assistant_data).toBe(false);
  });
});

describe('usageMonth (Kampala, UTC+3)', () => {
  it('30 Nov 22:00 UTC is already 1 Dec in Kampala', () => {
    const { start, resetsAt } = usageMonth(new Date('2026-11-30T22:00:00Z'));
    expect(start.toISOString()).toBe('2026-11-30T21:00:00.000Z');
    expect(resetsAt.toISOString()).toBe('2026-12-31T21:00:00.000Z');
  });

  it('rolls over the year', () => {
    expect(usageMonth(new Date('2026-12-15T12:00:00Z')).resetsAt.toISOString()).toBe('2026-12-31T21:00:00.000Z');
  });
});

describe('EntitlementsService.assertChatQuestionAllowed', () => {
  const make = (cap: number | null, used: number) => {
    const prisma = {
      schoolSubscription: { findUnique: jest.fn().mockResolvedValue({ current_period_end: new Date(), plan: plan({ monthly_chat_questions: cap }) }) },
      subscriptionPlan: { findUnique: jest.fn().mockResolvedValue(standard) },
      chatMessage: { count: jest.fn().mockResolvedValue(used) },
    };
    return { service: new EntitlementsService(prisma as any), prisma };
  };

  it('allows questions under the school cap', async () => {
    await expect(make(300, 299).service.assertChatQuestionAllowed('s1')).resolves.toBeUndefined();
  });

  it('blocks at the cap with a 429 that says when it resets', async () => {
    const err = await make(300, 300)
      .service.assertChatQuestionAllowed('s1', new Date('2026-12-10T10:00:00Z'))
      .catch((e) => e);
    expect(err).toBeInstanceOf(HttpException);
    expect(err.getStatus()).toBe(429);
    expect(err.getResponse()).toMatchObject({ code: 'CHAT_MONTHLY_LIMIT', message: expect.stringContaining('1 January') });
  });

  it('counts questions for the whole school this month', async () => {
    const { service, prisma } = make(300, 0);
    await service.assertChatQuestionAllowed('s1', new Date('2026-12-10T10:00:00Z'));
    expect(prisma.chatMessage.count).toHaveBeenCalledWith({
      where: { role: 'USER', created_at: { gte: new Date('2026-11-30T21:00:00Z') }, conversation: { school_id: 's1' } },
    });
  });

  it('no cap means no check', async () => {
    const { service, prisma } = make(null, 99999);
    await service.assertChatQuestionAllowed('s1');
    expect(prisma.chatMessage.count).not.toHaveBeenCalled();
  });
});
