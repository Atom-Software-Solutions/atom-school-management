import { BadRequestException, ForbiddenException, Inject, Injectable, Logger } from '@nestjs/common';
import { randomUUID } from 'crypto';
import { PrismaService } from '../prisma/prisma.service';
import { CreditsService } from '../subscriptions/credits.service';
import { SMS_PROVIDER, type SmsProvider } from './sms-provider.interface';
import { canMoveFrom, DeliveryReport } from './delivery-report.logic';
import { MAX_SMS_PARTS } from './sms-parts.logic';
import {
  planSms,
  quietHoursMessage,
  rowUpdateFor,
  settlement,
  smsAllowedFor,
  SmsPlan,
  SmsPreview,
  smsPreview,
  SmsRecipientInput,
  SmsTooLongError,
} from './sms-send.logic';

export interface SmsSendInput {
  schoolId: string;
  actorUserId: string;
  recipients: SmsRecipientInput[];
  message: string;
  category?: string;
  /** Client's Idempotency-Key: the same key never sends twice. Omit for a fresh send. */
  idempotencyKey?: string;
}

export interface SmsSendSummary {
  batchId: string;
  /** Provider accepted */
  sent: number;
  /** Provider refused, or skipped before sending (no phone, landline, ...) */
  failed: Array<{ guardianId: string; name: string; reason: string }>;
  /** No answer from the provider: may have gone out; credits held until confirmed */
  unconfirmed: number;
  parts: number;
  creditsUsed: number;
  creditsHeld: number;
  /** True when this Idempotency-Key was already sent: nothing new went out */
  repeated: boolean;
}

/** SMS_MAX_PARTS, or 4 */
export function maxSmsParts(): number {
  return Number(process.env.SMS_MAX_PARTS) || MAX_SMS_PARTS;
}

/** Hold left open this long before the cron closes it, giving back what never confirmed. */
export const SMS_HOLD_HOURS = 24;

/**
 * Sends one SMS text to many guardians, paid with message credits:
 * plan -> hold credits -> save rows (QUEUED) -> provider -> update rows -> settle credits.
 * If any result is unknown the hold stays open; settleBatch (webhook/cron) closes it later.
 */
@Injectable()
export class SmsSendService {
  private readonly logger = new Logger(SmsSendService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly credits: CreditsService,
    @Inject(SMS_PROVIDER) private readonly provider: SmsProvider,
  ) {}

  async send(input: SmsSendInput): Promise<SmsSendSummary> {
    if (!smsAllowedFor(input.schoolId, process.env)) {
      throw new ForbiddenException({ message: 'SMS isn’t available for your school yet. Send by email instead.', code: 'SMS_NOT_ENABLED' });
    }
    const batchId = `sms:${input.idempotencyKey?.trim().slice(0, 100) || randomUUID()}`;

    const existing = await this.prisma.guardianMessage.findMany({ where: { school_id: input.schoolId, batch_id: batchId } });
    if (existing.length) return { ...this.summarise(batchId, existing), repeated: true };

    const quiet = quietHoursMessage(new Date(), process.env.SMS_QUIET_HOURS);
    if (quiet) throw new BadRequestException({ message: quiet, code: 'SMS_QUIET_HOURS' });

    const school = await this.prisma.school.findUnique({ where: { id: input.schoolId }, select: { name: true } });
    let plan: SmsPlan;
    try {
      plan = planSms(input.recipients, input.message, { schoolName: school?.name, maxParts: maxSmsParts() });
    } catch (e) {
      if (e instanceof SmsTooLongError) throw new BadRequestException({ message: e.message, code: 'SMS_TOO_LONG' });
      throw e;
    }
    if (!plan.sendable.length) {
      throw new BadRequestException({
        message: 'None of these guardians can get an SMS: ' + [...new Set(plan.skipped.map((s) => s.reason.toLowerCase()))].join(', ') + '.',
        code: 'NO_SMS_RECIPIENTS',
        skipped: plan.skipped.map(({ guardianId, name, reason }) => ({ guardianId, name, reason })),
      });
    }

    // 402 INSUFFICIENT_CREDITS here means nothing was held, saved or sent
    await this.credits.reserve(input.schoolId, plan.credits, batchId, input.actorUserId);

    const base = {
      school_id: input.schoolId,
      type: 'SMS',
      category: input.category,
      message: plan.text,
      batch_id: batchId,
      parts: plan.parts.parts,
      provider: this.provider.name,
    };
    await this.prisma.guardianMessage.createMany({
      data: [
        ...plan.sendable.map((r) => ({
          ...base,
          guardian_id: r.guardianId,
          student_id: r.studentId,
          to_phone: r.phone,
          status: 'pending',
          delivery_status: 'QUEUED' as const,
          metadata: { channel: 'SMS', guardianName: r.name, ...(r.metadata ?? {}) },
        })),
        ...plan.skipped.map((s) => ({
          ...base,
          guardian_id: s.guardianId,
          student_id: s.input.studentId,
          to_phone: null,
          status: 'failed',
          delivery_status: 'REJECTED' as const,
          credits: 0,
          failure_code: s.code,
          failure_reason: s.reason,
          metadata: { channel: 'SMS', guardianName: s.name, ...(s.input.metadata ?? {}) },
        })),
      ],
    });

    const results = await this.provider.send({ to: plan.sendable.map((r) => r.phone), text: plan.text });
    const byPhone = new Map(results.map((r) => [r.to, r]));
    const now = new Date();
    const updates = plan.sendable.map((r) =>
      this.prisma.guardianMessage.updateMany({
        where: { school_id: input.schoolId, batch_id: batchId, guardian_id: r.guardianId },
        data: rowUpdateFor(byPhone.get(r.phone), plan.parts.parts, now),
      }),
    );
    for (let i = 0; i < updates.length; i += 100) await this.prisma.$transaction(updates.slice(i, i + 100));

    await this.settleBatch(input.schoolId, batchId);
    const rows = await this.prisma.guardianMessage.findMany({ where: { school_id: input.schoolId, batch_id: batchId } });
    const summary = this.summarise(batchId, rows);
    this.logger.log(
      `SMS ${batchId} school ${input.schoolId}: ${summary.sent} sent, ${summary.failed.length} failed, ${summary.unconfirmed} unconfirmed, ${summary.creditsUsed} credits`,
    );
    return { ...summary, repeated: false };
  }

  /**
   * What a send would do, without holding, saving or sending anything: the exact text, parts,
   * who gets it and who is skipped, the credits it needs and the school's balance. Never refuses:
   * `problems` says what would stop Send, so the dialog can show it as the admin types.
   */
  async preview(input: { schoolId: string; recipients: SmsRecipientInput[]; message: string }): Promise<SmsPreview> {
    const [school, credits] = await Promise.all([
      this.prisma.school.findUnique({ where: { id: input.schoolId }, select: { name: true } }),
      this.credits.summary(input.schoolId),
    ]);
    const plan = planSms(input.recipients, input.message ?? '', { schoolName: school?.name, maxParts: Number.POSITIVE_INFINITY });
    return smsPreview(plan, {
      maxParts: maxSmsParts(),
      balance: credits.balance.total,
      enabled: smsAllowedFor(input.schoolId, process.env),
      quietMessage: quietHoursMessage(new Date(), process.env.SMS_QUIET_HOURS),
    });
  }

  /**
   * Records a delivery report on the message it is about. Statuses only move forward, so repeated
   * or out-of-order reports change nothing. A message we had no answer for (UNKNOWN) that turns
   * out delivered or failed did go out: it is charged, and its send's hold settles once all are answered.
   */
  async applyDeliveryReport(provider: string, report: DeliveryReport): Promise<{ updated: boolean }> {
    if (!report.status) return { updated: false };
    const row = await this.prisma.guardianMessage.findFirst({
      where: { provider, provider_message_id: report.providerMessageId },
      select: { id: true, school_id: true, batch_id: true, delivery_status: true, parts: true },
    });
    if (!row?.delivery_status || !canMoveFrom(report.status).includes(row.delivery_status)) return { updated: false };

    const wasUncharged = row.delivery_status === 'UNKNOWN' || row.delivery_status === 'QUEUED';
    const delivered = report.status === 'DELIVERED';
    const { count } = await this.prisma.guardianMessage.updateMany({
      // Only if nobody moved it meanwhile
      where: { id: row.id, delivery_status: row.delivery_status },
      data: {
        delivery_status: report.status,
        status: delivered ? 'sent' : 'failed',
        delivered_at: delivered ? new Date() : null,
        failure_code: delivered ? null : (report.failureCode ?? null),
        failure_reason: delivered ? null : (report.failureReason ?? null),
        ...(wasUncharged ? { credits: row.parts ?? 1 } : {}),
      },
    });
    if (count && wasUncharged && row.batch_id) await this.settleBatch(row.school_id, row.batch_id);
    return { updated: count > 0 };
  }

  /**
   * Closes a send's credit hold once every message has an answer (or, with `force`, regardless:
   * what is still QUEUED/UNKNOWN is given back and marked UNKNOWN). Safe to call repeatedly.
   */
  async settleBatch(schoolId: string, batchId: string, force = false) {
    const rows = await this.prisma.guardianMessage.findMany({
      where: { school_id: schoolId, batch_id: batchId },
      select: { delivery_status: true, credits: true },
    });
    const s = settlement(rows, force);
    if (!s.canSettle) return { settled: false, ...s };
    if (force && s.pending) {
      await this.prisma.guardianMessage.updateMany({
        where: { school_id: schoolId, batch_id: batchId, delivery_status: 'QUEUED' },
        data: {
          delivery_status: 'UNKNOWN',
          credits: 0,
          failure_code: 'NOT_CONFIRMED',
          failure_reason: 'The SMS provider never confirmed this message; it was not charged',
        },
      });
    }
    await this.credits.settle(schoolId, batchId, s.spent);
    return { settled: true, ...s };
  }

  /** Cron: closes SMS holds open longer than SMS_HOLD_HOURS (crashed sends, unconfirmed messages). */
  async settleStaleBatches(now = new Date()) {
    const cutoff = new Date(now.getTime() - SMS_HOLD_HOURS * 3600_000);
    const holds = await this.prisma.creditLedgerEntry.findMany({
      where: { kind: 'RESERVE', reference: { startsWith: 'sms:' }, created_at: { lt: cutoff, gt: new Date(cutoff.getTime() - 30 * 86400_000) } },
      select: { school_id: true, reference: true },
    });
    const keys = [...new Map(holds.map((h) => [`${h.school_id}|${h.reference}`, h])).values()];
    if (!keys.length) return { smsHoldsSettled: 0 };
    const closed = await this.prisma.creditLedgerEntry.findMany({
      where: { kind: 'RELEASE', reference: { in: keys.map((k) => k.reference!) } },
      select: { school_id: true, reference: true },
    });
    const done = new Set(closed.map((c) => `${c.school_id}|${c.reference}`));
    let settled = 0;
    for (const h of keys.filter((k) => !done.has(`${k.school_id}|${k.reference}`))) {
      try {
        if ((await this.settleBatch(h.school_id, h.reference!, true)).settled) settled++;
      } catch (e) {
        this.logger.error(`Could not settle ${h.reference}: ${(e as Error).message}`);
      }
    }
    return { smsHoldsSettled: settled };
  }

  private summarise(
    batchId: string,
    rows: Array<{
      guardian_id: string;
      delivery_status: string | null;
      credits: number | null;
      parts: number | null;
      failure_reason: string | null;
      metadata: unknown;
    }>,
  ) {
    const accepted = rows.filter((r) => r.delivery_status === 'ACCEPTED' || r.delivery_status === 'DELIVERED' || r.delivery_status === 'FAILED');
    const unconfirmed = rows.filter((r) => r.delivery_status === 'UNKNOWN' || r.delivery_status === 'QUEUED');
    const parts = rows.find((r) => r.parts)?.parts ?? 0;
    return {
      batchId,
      sent: accepted.length,
      failed: rows
        .filter((r) => r.delivery_status === 'REJECTED')
        .map((r) => ({
          guardianId: r.guardian_id,
          name: String((r.metadata as { guardianName?: string })?.guardianName ?? ''),
          reason: r.failure_reason ?? 'Not sent',
        })),
      unconfirmed: unconfirmed.length,
      parts,
      creditsUsed: accepted.reduce((n, r) => n + (r.credits ?? 0), 0),
      creditsHeld: unconfirmed.length * parts,
    };
  }
}
