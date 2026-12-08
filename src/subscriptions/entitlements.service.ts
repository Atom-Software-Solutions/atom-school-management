import { HttpException, HttpStatus, Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { planInEffect } from './plan-change.logic';
import { Entitlements, resolveEntitlements, TRIAL_PLAN_CODE, usageMonth } from './entitlements.logic';

const PLAN_LIMITS = {
  code: true,
  name: true,
  monthly_message_credits: true,
  monthly_chat_questions: true,
  max_students: true,
  feature_whatsapp: true,
  feature_assistant_data: true,
  priority_support: true,
} as const;

/** The one place feature and limit checks ask what a school's plan allows. */
@Injectable()
export class EntitlementsService {
  constructor(private readonly prisma: PrismaService) {}

  async forSchool(schoolId: string): Promise<Entitlements> {
    const [sub, trialPlan] = await Promise.all([
      this.prisma.schoolSubscription.findUnique({
        where: { school_id: schoolId },
        select: { current_period_end: true, scheduled_from: true, plan: { select: PLAN_LIMITS }, scheduled_plan: { select: PLAN_LIMITS } },
      }),
      this.prisma.subscriptionPlan.findUnique({ where: { code: TRIAL_PLAN_CODE }, select: PLAN_LIMITS }),
    ]);
    return resolveEntitlements(sub && { current_period_end: sub.current_period_end, plan: planInEffect(sub, new Date()) }, trialPlan);
  }

  /** Ask Atom questions the whole school has asked this calendar month. */
  chatQuestionsThisMonth(schoolId: string, now = new Date()) {
    return this.prisma.chatMessage.count({
      where: { role: 'USER', created_at: { gte: usageMonth(now).start }, conversation: { school_id: schoolId } },
    });
  }

  /** Throws 429 with a friendly message once the school has used its monthly Ask Atom questions. */
  async assertChatQuestionAllowed(schoolId: string, now = new Date()) {
    const { monthly_chat_questions: cap } = await this.forSchool(schoolId);
    if (cap == null) return;
    const used = await this.chatQuestionsThisMonth(schoolId, now);
    if (used < cap) return;
    const resets = usageMonth(now).resetsAt.toLocaleDateString('en-GB', {
      day: 'numeric',
      month: 'long',
      timeZone: 'Africa/Kampala',
    });
    throw new HttpException(
      {
        message:
          `Your school has used all ${cap} Ask Atom questions for this month. They reset on ${resets}. ` +
          'A School Admin can upgrade the plan for more, or you can open a support ticket in the meantime.',
        code: 'CHAT_MONTHLY_LIMIT',
      },
      HttpStatus.TOO_MANY_REQUESTS,
    );
  }

  /** What the school's plan allows and what it has used this month. */
  async usage(schoolId: string, now = new Date()) {
    const [entitlements, chatUsed] = await Promise.all([this.forSchool(schoolId), this.chatQuestionsThisMonth(schoolId, now)]);
    const { start, resetsAt } = usageMonth(now);
    return {
      entitlements,
      period: { start, resets_at: resetsAt },
      chat_questions: { used: chatUsed, limit: entitlements.monthly_chat_questions },
    };
  }
}
