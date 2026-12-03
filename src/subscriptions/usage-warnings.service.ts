import { Injectable, Logger, Optional } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { EmailService } from '../email/email.service';
import { PrismaService } from '../prisma/prisma.service';
import { CreditsService } from './credits.service';
import { monthKey } from './credits.logic';
import { EntitlementsService } from './entitlements.service';
import { currentWarnings, UsageWarning, warningEmail, warningKey } from './usage-warnings.logic';

const ACTION = 'USAGE_WARNING_SENT';

/** 80% / 100% warnings for message credits and Ask Atom questions: shown as a banner, emailed once a month each. */
@Injectable()
export class UsageWarningsService {
  private readonly logger = new Logger(UsageWarningsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly entitlements: EntitlementsService,
    private readonly credits: CreditsService,
    @Optional() private readonly email?: EmailService,
  ) {}

  /** Warnings that apply now (for the banner), with the numbers behind them. */
  async current(schoolId: string, now = new Date()) {
    const [usage, credits] = await Promise.all([this.entitlements.usage(schoolId, now), this.credits.summary(schoolId, now)]);
    const warnings = currentWarnings({
      credits: { allowance: credits.this_month.allowance, used: credits.this_month.used },
      chat: usage.chat_questions,
    });
    return { warnings, hasTopup: credits.balance.topup > 0, resetsAt: usage.period.resets_at };
  }

  /**
   * Emails the School Admins about any warning not yet sent this month. Claims the warning
   * first (a unique index), so two checks at once can't both send it. Returns emails sent.
   */
  async notify(schoolId: string, now = new Date()): Promise<number> {
    if (!this.email) return 0;
    const { warnings, hasTopup, resetsAt } = await this.current(schoolId, now);
    if (!warnings.length) return 0;
    const sub = await this.prisma.schoolSubscription.findUnique({
      where: { school_id: schoolId },
      select: {
        id: true,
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
    if (!sub) return 0;
    const month = monthKey(now);
    const resetsOn = resetsAt.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', timeZone: 'Africa/Kampala' });
    let sent = 0;
    for (const w of warnings) {
      if (!(await this.claim(sub.id, w, month))) continue;
      for (const a of sub.school.admins) {
        try {
          await this.email.sendEmail({
            to: a.user.email,
            ...warningEmail(w, { school: sub.school.name, firstName: a.user.first_name, resetsOn, hasTopup, app: process.env.FRONTEND_URL ?? '' }),
          });
          sent++;
        } catch (err) {
          this.logger.warn(`Could not send the ${warningKey(w, month)} usage warning for ${schoolId}: ${(err as Error).message}`);
        }
      }
    }
    return sent;
  }

  /** True if this call is the one that gets to send the warning. Once 100% is sent, 80% isn't sent for that month. */
  private async claim(subscriptionId: string, w: UsageWarning, month: string): Promise<boolean> {
    if (w.level === 80) {
      const hundred = await this.prisma.subscriptionAuditLog.findFirst({
        where: { subscription_id: subscriptionId, action: ACTION, details: { path: ['key'], equals: warningKey({ kind: w.kind, level: 100 }, month) } },
        select: { id: true },
      });
      if (hundred) return false;
    }
    try {
      await this.prisma.subscriptionAuditLog.create({
        data: { subscription_id: subscriptionId, action: ACTION, details: { key: warningKey(w, month), used: w.used, limit: w.limit } },
      });
      return true;
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') return false;
      throw e;
    }
  }

  /** Daily job: check every active school. */
  async runDaily(now = new Date()) {
    const subs = await this.prisma.schoolSubscription.findMany({
      where: { status: { not: 'CANCELED' }, school: { deleted_at: null, closed_at: null } },
      select: { school_id: true },
    });
    let sent = 0;
    for (const { school_id } of subs) {
      try {
        sent += await this.notify(school_id, now);
      } catch (e) {
        this.logger.error(`Usage warnings failed for school ${school_id}: ${e instanceof Error ? e.message : e}`);
      }
    }
    return { usageWarningsSent: sent };
  }

  /** For callers that just used something (an Ask Atom question, a send): check in the background, never fail the caller. */
  notifySoon(schoolId: string) {
    void this.notify(schoolId).catch((e) => this.logger.warn(`Usage warning check failed for ${schoolId}: ${e instanceof Error ? e.message : e}`));
  }
}

