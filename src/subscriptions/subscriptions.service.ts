import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, SubscriptionStatus } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { CreatePlanDto, ExtendTrialDto, UpdatePlanDto, UpdateSubscriptionSettingsDto } from './dto/subscription.dto';
import { addDays, describe, effectiveStatus, trialWindow } from './subscription.logic';

type Tx = Prisma.TransactionClient;
const SETTINGS_ID = 'default';
const DEFAULT_SETTINGS = { trial_days: 30, grace_days: 7 };

const planOut = (p: { price: Prisma.Decimal } & Record<string, unknown>) => ({ ...p, price: p.price.toFixed(2) });

/**
 * Platform subscription ledger (school -> platform). Never touches school-fee
 * models in payment_mgt.
 */
@Injectable()
export class SubscriptionsService {
  constructor(private readonly prisma: PrismaService) {}

  // --- settings --------------------------------------------------------------

  async getSettings(tx: Tx | PrismaService = this.prisma) {
    const row = await tx.subscriptionSettings.findUnique({ where: { id: SETTINGS_ID } });
    return row ?? { id: SETTINGS_ID, ...DEFAULT_SETTINGS, updated_by_user_id: null, created_at: null, updated_at: null };
  }

  updateSettings(dto: UpdateSubscriptionSettingsDto, actorId: string) {
    return this.prisma.subscriptionSettings.upsert({
      where: { id: SETTINGS_ID },
      create: { id: SETTINGS_ID, ...DEFAULT_SETTINGS, ...dto, updated_by_user_id: actorId },
      update: { ...dto, updated_by_user_id: actorId },
    });
  }

  // --- trial -----------------------------------------------------------------

  /**
   * Start the school's one trial. Idempotent: the unique school_id means a
   * second call returns the existing subscription instead of a new trial.
   */
  async startTrial(schoolId: string, actorId?: string, tx?: Tx) {
    const run = async (db: Tx) => {
      const existing = await db.schoolSubscription.findUnique({ where: { school_id: schoolId } });
      if (existing) return existing;
      const { trial_days } = await this.getSettings(db);
      try {
        const sub = await db.schoolSubscription.create({
          data: { school_id: schoolId, status: 'TRIALING', ...trialWindow(new Date(), trial_days) },
        });
        await db.subscriptionAuditLog.create({
          data: { subscription_id: sub.id, action: 'TRIAL_STARTED', actor_user_id: actorId, details: { trial_days } },
        });
        return sub;
      } catch (e) {
        // Concurrent onboarding: someone else created it first.
        if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
          return db.schoolSubscription.findUniqueOrThrow({ where: { school_id: schoolId } });
        }
        throw e;
      }
    };
    return tx ? run(tx) : this.prisma.$transaction(run);
  }

  /** Support action: extend the trial from its end, or from now if it already ended. */
  async extendTrial(schoolId: string, dto: ExtendTrialDto, actorId: string) {
    return this.prisma.$transaction(async (tx) => {
      const sub = await tx.schoolSubscription.findUnique({ where: { school_id: schoolId } });
      if (!sub) throw new NotFoundException('This school has no subscription');
      if (sub.current_period_end) throw new BadRequestException('This school already has a paid period; trials can no longer be extended');
      if (sub.status === 'CANCELED') throw new BadRequestException('Subscription is canceled');
      const now = new Date();
      const base = sub.trial_ends_at > now ? sub.trial_ends_at : now;
      const updated = await tx.schoolSubscription.update({
        where: { id: sub.id },
        data: { trial_ends_at: addDays(base, dto.days), status: 'TRIALING' },
      });
      await tx.subscriptionAuditLog.create({
        data: {
          subscription_id: sub.id, action: 'TRIAL_EXTENDED', actor_user_id: actorId,
          details: { days: dto.days, reason: dto.reason, from: sub.trial_ends_at.toISOString(), to: updated.trial_ends_at.toISOString() },
        },
      });
      return this.present(updated, (await this.getSettings(tx)).grace_days);
    });
  }

  // --- school view -----------------------------------------------------------

  async getForSchool(schoolId: string) {
    const [sub, settings, plans] = await Promise.all([
      this.prisma.schoolSubscription.findUnique({
        where: { school_id: schoolId },
        include: {
          plan: true,
          payments: { orderBy: { initiated_at: 'desc' }, take: 50, include: { plan: { select: { name: true } } } },
        },
      }),
      this.getSettings(),
      this.prisma.subscriptionPlan.findMany({ where: { is_active: true }, orderBy: [{ sort_order: 'asc' }, { price: 'asc' }] }),
    ]);
    if (!sub) throw new NotFoundException('This school has no subscription yet');
    return {
      ...this.present(sub, settings.grace_days),
      plan: sub.plan ? planOut(sub.plan) : null,
      payments: sub.payments.map((p) => ({
        id: p.id, plan_name: p.plan.name, amount: p.amount.toFixed(2), currency: p.currency, provider: p.provider,
        payer_phone: maskPhone(p.payer_phone), status: p.status, period_start: p.period_start, period_end: p.period_end,
        initiated_at: p.initiated_at, confirmed_at: p.confirmed_at, failure_reason: p.failure_reason,
      })),
      available_plans: plans.map(planOut),
      grace_days: settings.grace_days,
    };
  }

  // --- platform admin --------------------------------------------------------

  async listPlans(includeInactive: boolean) {
    const plans = await this.prisma.subscriptionPlan.findMany({
      where: includeInactive ? {} : { is_active: true },
      orderBy: [{ sort_order: 'asc' }, { price: 'asc' }],
    });
    return plans.map(planOut);
  }

  async createPlan(dto: CreatePlanDto) {
    try {
      return planOut(await this.prisma.subscriptionPlan.create({ data: { ...dto, currency: dto.currency ?? 'UGX' } }));
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') throw new ConflictException('A plan with this code already exists');
      throw e;
    }
  }

  async updatePlan(id: string, dto: UpdatePlanDto) {
    const plan = await this.prisma.subscriptionPlan.findUnique({ where: { id } });
    if (!plan) throw new NotFoundException('Plan not found');
    if (dto.code && dto.code !== plan.code) throw new BadRequestException('A plan code cannot be changed');
    // Price changes apply to future payments only: payments snapshot amount and interval.
    return planOut(await this.prisma.subscriptionPlan.update({ where: { id }, data: { ...dto, code: undefined } }));
  }

  async listSubscriptions(q: { status?: string; search?: string; page?: number; pageSize?: number }) {
    const settings = await this.getSettings();
    const page = Math.max(1, q.page ?? 1);
    const pageSize = Math.min(100, Math.max(1, q.pageSize ?? 25));
    const where: Prisma.SchoolSubscriptionWhereInput = {
      school: { deleted_at: null, ...(q.search && { OR: [
        { name: { contains: q.search, mode: 'insensitive' } },
        { code: { contains: q.search, mode: 'insensitive' } },
      ] }) },
    };
    // Effective status depends on time, so filter in memory over the (small) set of matching schools.
    const rows = await this.prisma.schoolSubscription.findMany({
      where,
      include: { school: { select: { id: true, name: true, code: true } }, plan: { select: { name: true } } },
      orderBy: { trial_ends_at: 'asc' },
    });
    const now = new Date();
    const presented = rows
      .map((r) => ({ school: r.school, plan_name: r.plan?.name ?? null, ...this.present(r, settings.grace_days, now) }))
      .filter((r) => !q.status || r.effective_status === q.status);
    return {
      items: presented.slice((page - 1) * pageSize, page * pageSize),
      total: presented.length,
      counts: presented.reduce<Record<string, number>>((acc, r) => ({ ...acc, [r.effective_status]: (acc[r.effective_status] ?? 0) + 1 }), {}),
    };
  }

  async auditLog(schoolId: string) {
    const sub = await this.prisma.schoolSubscription.findUnique({ where: { school_id: schoolId }, select: { id: true } });
    if (!sub) throw new NotFoundException('This school has no subscription');
    return this.prisma.subscriptionAuditLog.findMany({ where: { subscription_id: sub.id }, orderBy: { created_at: 'desc' }, take: 200 });
  }

  // ---------------------------------------------------------------------------

  private present(
    sub: { id: string; school_id: string; status: SubscriptionStatus; plan_id: string | null; trial_started_at: Date; trial_ends_at: Date; current_period_start: Date | null; current_period_end: Date | null; canceled_at: Date | null },
    graceDays: number,
    now = new Date(),
  ) {
    return {
      id: sub.id,
      school_id: sub.school_id,
      stored_status: sub.status,
      plan_id: sub.plan_id,
      trial_started_at: sub.trial_started_at,
      trial_ends_at: sub.trial_ends_at,
      current_period_start: sub.current_period_start,
      current_period_end: sub.current_period_end,
      canceled_at: sub.canceled_at,
      ...describe(sub, now, graceDays),
    };
  }
}

/** Show only the last 3 digits of a payer number outside the payment flow. */
export function maskPhone(phone: string): string {
  const digits = phone.replace(/\D/g, '');
  return digits.length <= 3 ? '***' : `${'*'.repeat(digits.length - 3)}${digits.slice(-3)}`;
}

// Re-exported for callers that only need the rule.
export { effectiveStatus };
