import { BadRequestException, ConflictException, ForbiddenException, Injectable, Logger, NotFoundException, Optional } from '@nestjs/common';
import { Prisma, SubscriptionStatus } from '@prisma/client';
import { EmailService } from '../email/email.service';
import { PrismaService } from '../prisma/prisma.service';
import { ChangePlanDto, CreatePlanDto, ExtendTrialDto, RecordManualPaymentDto, UpdatePlanDto, UpdateSubscriptionSettingsDto } from './dto/subscription.dto';
import {
  addDays,
  allowedWhileReadOnly,
  describe,
  effectiveStatus,
  enforcementEnabled,
  entitlementEnd,
  paidPeriod,
  subscriptionReminder,
  SUBSCRIPTION_READ_ONLY,
  trialWindow,
  type AccessLevel,
  type SubscriptionReminderKind,
} from './subscription.logic';

import { CreditsService } from './credits.service';
import { monthlyPrice, planInEffect, quotePlanChange } from './plan-change.logic';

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
  private readonly logger = new Logger(SubscriptionsService.name);
  /** schoolId -> access, for the check on every request. Cleared here when a payment or extension changes it. */
  private readonly accessCache = new Map<string, { access: AccessLevel; status: string; graceEndsAt: string; until: number }>();
  private static readonly ACCESS_CACHE_MS = 60_000;

  constructor(
    private readonly prisma: PrismaService,
    @Optional() private readonly email?: EmailService,
    @Optional() private readonly credits?: CreditsService,
  ) {}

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
          subscription_id: sub.id,
          action: 'TRIAL_EXTENDED',
          actor_user_id: actorId,
          details: { days: dto.days, reason: dto.reason, from: sub.trial_ends_at.toISOString(), to: updated.trial_ends_at.toISOString() },
        },
      });
      this.accessCache.delete(schoolId);
      return this.present(updated, (await this.getSettings(tx)).grace_days);
    });
  }

  // --- manual payment ----------------------------------------------------------

  /**
   * Support records a payment received outside the app (bank transfer, cash...). It buys
   * `periods` × the plan's interval, starting when the current trial or paid period ends (or now,
   * if that has passed), and makes the subscription ACTIVE. The same reference can't be recorded twice.
   */
  async recordManualPayment(schoolId: string, dto: RecordManualPaymentDto, actorId: string) {
    const reference = dto.reference.trim();
    try {
      const result = await this.prisma.$transaction(async (tx) => {
        const sub = await tx.schoolSubscription.findUnique({ where: { school_id: schoolId } });
        if (!sub) throw new NotFoundException('This school has no subscription');
        if (sub.status === 'CANCELED') throw new BadRequestException('This subscription is canceled');
        const plan = await tx.subscriptionPlan.findUnique({ where: { id: dto.planId } });
        if (!plan) throw new NotFoundException('Plan not found');
        const duplicate = await tx.subscriptionPayment.findFirst({
          where: { provider: 'MANUAL', provider_reference: reference },
          select: { school_id: true },
        });
        if (duplicate) throw new ConflictException(`A payment with reference "${reference}" has already been recorded`);

        const now = new Date();
        const periods = dto.periods ?? 1;
        const { period_start, period_end } = paidPeriod(sub, now, plan.interval_months, periods);
        const amount = dto.amount ? new Prisma.Decimal(dto.amount) : plan.price.mul(periods);

        const payment = await tx.subscriptionPayment.create({
          data: {
            subscription_id: sub.id,
            school_id: schoolId,
            plan_id: plan.id,
            amount,
            currency: plan.currency,
            interval_months: plan.interval_months * periods,
            provider: 'MANUAL',
            payer_phone: null,
            payment_method: dto.method,
            note: dto.note.trim(),
            status: 'SUCCEEDED',
            idempotency_key: `manual:${reference}`,
            provider_reference: reference,
            requested_by_user_id: actorId,
            period_start,
            period_end,
            confirmed_at: now,
          },
        });
        // A period still running keeps its start; otherwise the new period starts the paid stretch
        const stillPaid = !!sub.current_period_end && sub.current_period_end > now;
        // While a paid period runs, the plan can't change here: a dearer plan goes through Change plan
        // (pro-rated); a cheaper one starts when the paid period ends.
        const current = stillPaid && sub.plan_id ? await tx.subscriptionPlan.findUnique({ where: { id: sub.plan_id } }) : null;
        // One change can wait at a time: while one waits, renewals are on that plan
        if (stillPaid && sub.scheduled_plan_id && sub.scheduled_plan_id !== plan.id) {
          const waiting = await tx.subscriptionPlan.findUnique({ where: { id: sub.scheduled_plan_id }, select: { name: true } });
          throw new BadRequestException(
            `A change to ${waiting?.name ?? 'another plan'} is already waiting to start on ${sub.scheduled_from?.toDateString()}. ` +
              'Record the renewal on that plan, or cancel the change first (Change plan → the current plan).',
          );
        }
        const laterPlan = !!current && current.id !== plan.id;
        if (laterPlan && monthlyPrice(plan) > monthlyPrice(current!)) {
          throw new BadRequestException(
            `This school is on ${current!.name} until ${sub.current_period_end!.toDateString()}. Use Change plan to upgrade first, then record the renewal.`,
          );
        }
        const updated = await tx.schoolSubscription.update({
          where: { id: sub.id },
          data: {
            status: 'ACTIVE',
            ...(laterPlan
              ? { scheduled_plan_id: plan.id, scheduled_from: sub.current_period_end }
              : { plan_id: plan.id, scheduled_plan_id: null, scheduled_from: null }),
            current_period_start: stillPaid ? sub.current_period_start : period_start,
            current_period_end: period_end,
          },
        });
        await tx.subscriptionAuditLog.create({
          data: {
            subscription_id: sub.id,
            action: 'MANUAL_PAYMENT_RECORDED',
            actor_user_id: actorId,
            details: {
              payment_id: payment.id,
              plan: plan.code,
              periods,
              amount: amount.toFixed(2),
              currency: plan.currency,
              method: dto.method,
              reference,
              note: dto.note.trim(),
              from: entitlementEnd(sub).toISOString(),
              to: period_end.toISOString(),
            },
          },
        });
        return { updated, payment, plan, startsNow: !laterPlan, graceDays: (await this.getSettings(tx)).grace_days };
      });
      this.accessCache.delete(schoolId);
      // A plan that starts now gets its message allowance now, not on the 1st
      if (result.startsNow) {
        await this.credits?.raiseMonthlyAllowance(schoolId, result.plan.monthly_message_credits, `${result.plan.name} allowance from payment`, actorId);
      }
      return {
        ...this.present(result.updated, result.graceDays),
        payment: {
          id: result.payment.id,
          amount: result.payment.amount.toFixed(2),
          currency: result.payment.currency,
          period_start: result.payment.period_start,
          period_end: result.payment.period_end,
        },
      };
    } catch (e) {
      // Two people recording the same slip at once
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
        throw new ConflictException(`A payment with reference "${reference}" has already been recorded`);
      }
      throw e;
    }
  }

  // --- enforcement (Phase 4) -------------------------------------------------

  /** FULL or READ_ONLY for a school, cached briefly because it's checked on every request. */
  async accessFor(schoolId: string, now = new Date()) {
    const hit = this.accessCache.get(schoolId);
    if (hit && hit.until > now.getTime()) return hit;
    const [sub, settings] = await Promise.all([
      this.prisma.schoolSubscription.findUnique({
        where: { school_id: schoolId },
        select: { status: true, trial_ends_at: true, current_period_end: true },
      }),
      this.getSettings(),
    ]);
    // No subscription row (shouldn't happen: one is created with the school): don't block
    const d = sub ? describe(sub, now, settings.grace_days) : null;
    const entry = {
      access: d?.access ?? ('FULL' as AccessLevel),
      status: d?.effective_status ?? 'NONE',
      graceEndsAt: d?.grace_ends_at ?? '',
      until: now.getTime() + SubscriptionsService.ACCESS_CACHE_MS,
    };
    this.accessCache.set(schoolId, entry);
    return entry;
  }

  /**
   * Called on every authenticated request (JwtStrategy). Once a school's grace period has ended it
   * is read-only: anything that changes data is refused with 403 SUBSCRIPTION_READ_ONLY, except
   * the recovery paths (sign-in, terms, subscription and payment, Ask Atom, support).
   * Does nothing unless SUBSCRIPTION_ENFORCEMENT is on. Support (SUPER_ADMIN) is never blocked.
   */
  async assertWritable(params: { schoolId: string | null; accountRole: string; method: string; path: string }) {
    if (!enforcementEnabled() || !params.schoolId || params.accountRole === 'SUPER_ADMIN') return;
    if (allowedWhileReadOnly(params.method, params.path)) return;
    const a = await this.accessFor(params.schoolId);
    if (a.access !== 'READ_ONLY') return;
    throw new ForbiddenException({
      code: SUBSCRIPTION_READ_ONLY,
      message:
        a.status === 'CANCELED'
          ? "Your school's Atom subscription has been canceled. You can still view your data. Contact support to reactivate it."
          : "Your school's Atom subscription has ended, so Atom is read-only. You can still view everything; a School Admin can renew the subscription to make changes again.",
      details: { status: a.status, graceEndsAt: a.graceEndsAt },
    });
  }

  /**
   * Daily (cron): bring stored statuses up to date with the dates, and email School Admins
   * 7 days and 1 day before the trial or paid period ends, when it ends, and when the school turns
   * read-only. Repeat-safe: each reminder is recorded in the audit log and never sent twice.
   */
  async runDaily(now = new Date()) {
    const { grace_days } = await this.getSettings();
    const subs = await this.prisma.schoolSubscription.findMany({
      where: { status: { not: 'CANCELED' }, school: { deleted_at: null, closed_at: null } },
      select: {
        id: true,
        school_id: true,
        status: true,
        trial_ends_at: true,
        current_period_end: true,
        scheduled_plan_id: true,
        scheduled_from: true,
        school: {
          select: {
            name: true,
            admins: {
              where: { role: 'SCHOOL_ADMIN', user: { deleted_at: null, is_active: true } },
              select: { user: { select: { email: true, first_name: true } } },
            },
          },
        },
      },
    });

    let statusesUpdated = 0;
    let remindersSent = 0;
    for (const sub of subs) {
      const eff = effectiveStatus(sub, now, grace_days);
      if (eff !== sub.status) {
        await this.prisma.$transaction([
          this.prisma.schoolSubscription.update({ where: { id: sub.id }, data: { status: eff } }),
          this.prisma.subscriptionAuditLog.create({
            data: { subscription_id: sub.id, action: 'STATUS_CHANGED', details: { from: sub.status, to: eff } },
          }),
        ]);
        this.accessCache.delete(sub.school_id);
        statusesUpdated++;
      }

      // A downgrade (or cheaper renewal) whose date has come
      if (sub.scheduled_plan_id && sub.scheduled_from && sub.scheduled_from <= now) {
        await this.prisma.$transaction([
          this.prisma.schoolSubscription.update({
            where: { id: sub.id },
            data: { plan_id: sub.scheduled_plan_id, scheduled_plan_id: null, scheduled_from: null },
          }),
          this.prisma.subscriptionAuditLog.create({
            data: { subscription_id: sub.id, action: 'SCHEDULED_PLAN_STARTED', details: { plan_id: sub.scheduled_plan_id } },
          }),
        ]);
      }

      const reminder = subscriptionReminder(sub, now, grace_days);
      if (!reminder || !this.email) continue;
      const already = await this.prisma.subscriptionAuditLog.findFirst({
        where: { subscription_id: sub.id, action: 'REMINDER_SENT', details: { path: ['key'], equals: reminder.key } },
        select: { id: true },
      });
      if (already) continue;

      const end = entitlementEnd(sub);
      const trial = !sub.current_period_end;
      let sent = 0;
      for (const a of sub.school.admins) {
        try {
          await this.email.sendEmail({
            to: a.user.email,
            ...reminderEmail(reminder.kind, { school: sub.school.name, firstName: a.user.first_name, end, graceEnds: addDays(end, grace_days), trial }),
          });
          sent++;
        } catch (err) {
          this.logger.warn(`Could not send the ${reminder.kind} subscription reminder for ${sub.school_id}: ${(err as Error).message}`);
        }
      }
      // Recorded even when some sends failed, so admins aren't emailed again tomorrow for today's reminder
      await this.prisma.subscriptionAuditLog.create({
        data: { subscription_id: sub.id, action: 'REMINDER_SENT', details: { key: reminder.key, kind: reminder.kind, sent } },
      });
      remindersSent += sent;
    }
    return { subscriptionStatusesUpdated: statusesUpdated, subscriptionRemindersSent: remindersSent };
  }

  // --- plan change -----------------------------------------------------------

  /** What changing to `planId` would cost and when it would start. */
  async quotePlanChange(schoolId: string, planId: string, now = new Date()) {
    const [sub, next] = await Promise.all([
      this.prisma.schoolSubscription.findUnique({ where: { school_id: schoolId }, include: { plan: true } }),
      this.prisma.subscriptionPlan.findUnique({ where: { id: planId } }),
    ]);
    if (!sub) throw new NotFoundException('This school has no subscription');
    if (!next || !next.is_active) throw new NotFoundException('Plan not found');
    const q = quotePlanChange(sub, sub.plan, next, now);
    return { ...q, from: sub.plan?.name ?? null, to: next.name, currency: next.currency, scheduled_plan_id: sub.scheduled_plan_id };
  }

  /**
   * Support changes a paying school's plan. Upgrade: starts now; the pro-rated difference is
   * recorded as a payment (when there is one) and the month's credits are raised. Downgrade:
   * waits for the end of the paid period. Choosing the current plan cancels a waiting downgrade.
   */
  async changePlan(schoolId: string, dto: ChangePlanDto, actorId: string, now = new Date()) {
    const quote = await this.quotePlanChange(schoolId, dto.planId, now);
    const note = dto.note.trim();
    if (quote.type === 'NEW_PERIOD') {
      throw new BadRequestException('This school has no paid period running. Use Record payment to start a plan.');
    }

    const result = await this.prisma.$transaction(async (tx) => {
      const sub = await tx.schoolSubscription.findUniqueOrThrow({ where: { school_id: schoolId } });
      const audit = (action: string, details: Prisma.InputJsonObject) =>
        tx.subscriptionAuditLog.create({ data: { subscription_id: sub.id, action, actor_user_id: actorId, details } });

      if (quote.type === 'SAME') {
        if (!sub.scheduled_plan_id) throw new BadRequestException(`This school is already on ${quote.to}`);
        await tx.schoolSubscription.update({ where: { id: sub.id }, data: { scheduled_plan_id: null, scheduled_from: null } });
        await audit('PLAN_CHANGE_CANCELED', { note });
        return { action: 'CANCELED' as const };
      }

      if (quote.type === 'DOWNGRADE') {
        await tx.schoolSubscription.update({ where: { id: sub.id }, data: { scheduled_plan_id: dto.planId, scheduled_from: quote.effective_from } });
        await audit('PLAN_DOWNGRADE_SCHEDULED', { from: quote.from, to: quote.to, effective_from: quote.effective_from.toISOString(), note });
        return { action: 'SCHEDULED' as const };
      }

      // Upgrade: record the difference as a payment (support confirms it was received)
      const amount = dto.amount ? new Prisma.Decimal(dto.amount) : new Prisma.Decimal(quote.amount);
      let paymentId: string | null = null;
      if (amount.gt(0)) {
        if (!dto.reference?.trim() || !dto.method) {
          throw new BadRequestException(
            `The upgrade costs ${quote.currency} ${quote.amount.toLocaleString('en-US')} for the ${quote.days_left} days left. Enter how it was paid and its reference.`,
          );
        }
        const reference = dto.reference.trim();
        const dup = await tx.subscriptionPayment.findFirst({ where: { provider: 'MANUAL', provider_reference: reference }, select: { id: true } });
        if (dup) throw new ConflictException(`A payment with reference "${reference}" has already been recorded`);
        const payment = await tx.subscriptionPayment.create({
          data: {
            subscription_id: sub.id,
            school_id: schoolId,
            plan_id: dto.planId,
            amount,
            currency: quote.currency,
            interval_months: 0, // pays the difference for the rest of the current period, not a new period
            provider: 'MANUAL',
            payer_phone: null,
            payment_method: dto.method,
            note,
            status: 'SUCCEEDED',
            idempotency_key: `manual:${reference}`,
            provider_reference: reference,
            requested_by_user_id: actorId,
            period_start: now,
            period_end: sub.current_period_end!,
            confirmed_at: now,
          },
        });
        paymentId = payment.id;
      }
      await tx.schoolSubscription.update({
        where: { id: sub.id },
        data: { plan_id: dto.planId, scheduled_plan_id: null, scheduled_from: null },
      });
      await audit('PLAN_UPGRADED', {
        from: quote.from,
        to: quote.to,
        amount: amount.toFixed(2),
        quoted: quote.amount,
        days_left: quote.days_left,
        payment_id: paymentId,
        note,
      });
      return { action: 'UPGRADED' as const };
    });

    if (result.action === 'UPGRADED') {
      const plan = await this.prisma.subscriptionPlan.findUniqueOrThrow({ where: { id: dto.planId } });
      await this.credits?.raiseMonthlyAllowance(schoolId, plan.monthly_message_credits, `Upgrade to ${plan.name}`, actorId, now);
    }
    this.accessCache.delete(schoolId);
    return { ...result, quote, subscription: await this.getForSchool(schoolId) };
  }

  // --- school view -----------------------------------------------------------

  async getForSchool(schoolId: string) {
    const [sub, settings, plans] = await Promise.all([
      this.prisma.schoolSubscription.findUnique({
        where: { school_id: schoolId },
        include: {
          plan: true,
          scheduled_plan: true,
          payments: { orderBy: { initiated_at: 'desc' }, take: 50, include: { plan: { select: { name: true } } } },
        },
      }),
      this.getSettings(),
      this.prisma.subscriptionPlan.findMany({ where: { is_active: true }, orderBy: [{ sort_order: 'asc' }, { price: 'asc' }] }),
    ]);
    if (!sub) throw new NotFoundException('This school has no subscription yet');
    return {
      ...this.present(sub, settings.grace_days),
      // The plan in effect now (a scheduled change whose date has come counts, even before the daily job)
      plan: planInEffect(sub, new Date()) ? planOut(planInEffect(sub, new Date())!) : null,
      // A downgrade or cheaper renewal waiting for the paid period to end
      scheduled_plan: sub.scheduled_plan ? planOut(sub.scheduled_plan) : null,
      scheduled_from: sub.scheduled_from,
      payments: sub.payments.map((p) => ({
        id: p.id,
        plan_name: p.plan.name,
        amount: p.amount.toFixed(2),
        currency: p.currency,
        provider: p.provider,
        payer_phone: p.payer_phone ? maskPhone(p.payer_phone) : null,
        payment_method: p.payment_method,
        status: p.status,
        period_start: p.period_start,
        period_end: p.period_end,
        initiated_at: p.initiated_at,
        confirmed_at: p.confirmed_at,
        failure_reason: p.failure_reason,
      })),
      available_plans: plans.map(planOut),
      grace_days: settings.grace_days,
      // Whether read-only is actually applied (SUBSCRIPTION_ENFORCEMENT); the app words its banner accordingly
      enforced: enforcementEnabled(),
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
      school: {
        deleted_at: null,
        ...(q.search && { OR: [{ name: { contains: q.search, mode: 'insensitive' } }, { code: { contains: q.search, mode: 'insensitive' } }] }),
      },
    };
    // Effective status depends on time, so filter in memory over the (small) set of matching schools.
    const rows = await this.prisma.schoolSubscription.findMany({
      where,
      include: { school: { select: { id: true, name: true, code: true, billing_enabled: true } }, plan: { select: { name: true } } },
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
    sub: {
      id: string;
      school_id: string;
      status: SubscriptionStatus;
      plan_id: string | null;
      trial_started_at: Date;
      trial_ends_at: Date;
      current_period_start: Date | null;
      current_period_end: Date | null;
      canceled_at: Date | null;
    },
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

/** Subject and body of each subscription reminder. */
function reminderEmail(
  kind: SubscriptionReminderKind,
  v: { school: string; firstName: string; end: Date; graceEnds: Date; trial: boolean },
): { subject: string; html: string } {
  const what = v.trial ? 'free trial' : 'subscription';
  const date = (d: Date) => d.toDateString();
  const app = process.env.FRONTEND_URL ?? '';
  const renew = `Sign in to Atom${app ? ` (<a href="${app}">${app}</a>)` : ''} to see your plan and renew, or reply to this email and we'll help.`;
  const body = {
    ENDS_IN_7_DAYS: {
      subject: `Your Atom ${what} for ${v.school} ends in 7 days`,
      text: `<p>Your Atom ${what} for <b>${v.school}</b> ends on <b>${date(v.end)}</b>.</p><p>To keep using Atom without interruption, renew before then.</p>`,
    },
    ENDS_TOMORROW: {
      subject: `Your Atom ${what} for ${v.school} ends tomorrow`,
      text: `<p>Your Atom ${what} for <b>${v.school}</b> ends tomorrow, <b>${date(v.end)}</b>.</p>`,
    },
    ENDED: {
      subject: `Your Atom ${what} for ${v.school} has ended`,
      text: `<p>Your Atom ${what} for <b>${v.school}</b> ended today. Everything keeps working until <b>${date(v.graceEnds)}</b>; after that Atom becomes read-only (you can still view your data) until the subscription is renewed.</p>`,
    },
    READ_ONLY: {
      subject: `Atom is now read-only for ${v.school}`,
      text: `<p>The grace period for <b>${v.school}</b> has ended, so Atom is now read-only: everyone can still view your school's data, but nothing can be added or changed until the subscription is renewed. Your data is safe and nothing has been deleted.</p>`,
    },
  }[kind];
  return {
    subject: body.subject,
    html: `<div style="font-family: Arial, sans-serif; max-width: 600px;"><p>Hello ${v.firstName},</p>${body.text}<p>${renew}</p></div>`,
  };
}
