import { BadRequestException, HttpException, HttpStatus, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { allocate, Balances, BucketAmount, monthKey, splitSpend } from './credits.logic';
import { usageMonth } from './entitlements.logic';
import { EntitlementsService } from './entitlements.service';

type Tx = Prisma.TransactionClient;

/**
 * Message credits (Phase 4b). An append-only ledger: every change is a new row and the
 * balance is the sum. Every change for a school runs in a transaction holding that school's
 * lock, so two sends at once can't both spend the same credits.
 */
@Injectable()
export class CreditsService {
  private readonly logger = new Logger(CreditsService.name);
  /** "schoolId|YYYY-MM" already seen granted: skips the grant check on every send. Only set from rows read back, never from a write that could still roll back. */
  private readonly grantedMonths = new Set<string>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly entitlements: EntitlementsService,
  ) {}

  /** Per school, the tail of this server's queue of credit changes. */
  private readonly queues = new Map<string, Promise<unknown>>();

  /**
   * Runs `fn` in a transaction that holds this school's credit lock until it ends. Changes for
   * one school queue here first, so waiting sends don't each hold a database connection; the
   * database lock still keeps separate server instances from overlapping.
   */
  private locked<T>(schoolId: string, fn: (tx: Tx) => Promise<T>): Promise<T> {
    const run = () =>
      this.prisma.$transaction(
        async (tx) => {
          await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${'credits:' + schoolId}))`;
          return fn(tx);
        },
        { maxWait: 30_000, timeout: 60_000 },
      );
    const prev = this.queues.get(schoolId) ?? Promise.resolve();
    const next = prev.then(run, run);
    const tail = next.catch(() => undefined);
    this.queues.set(schoolId, tail);
    // Forget the queue once it's empty
    void tail.then(() => {
      if (this.queues.get(schoolId) === tail) this.queues.delete(schoolId);
    });
    return next;
  }

  private async balances(tx: Tx, schoolId: string): Promise<Balances> {
    const rows = await tx.creditLedgerEntry.groupBy({ by: ['bucket'], where: { school_id: schoolId }, _sum: { amount: true } });
    const out: Balances = { ALLOWANCE: 0, TOPUP: 0 };
    for (const r of rows) out[r.bucket] = r._sum.amount ?? 0;
    return out;
  }

  /**
   * Gives the school this month's allowance once (call inside `locked`). On a paid plan last
   * month's unused allowance is removed first: it doesn't roll over. A trial gets its credits
   * once for the whole trial. Safe to call any number of times.
   */
  private async ensureAllowance(tx: Tx, schoolId: string, now: Date) {
    const key = monthKey(now);
    const cacheKey = `${schoolId}|${key}`;
    if (this.grantedMonths.has(cacheKey)) return;
    const granted = await tx.creditLedgerEntry.findFirst({
      where: { school_id: schoolId, kind: 'MONTHLY_ALLOWANCE', period_key: key },
      select: { id: true },
    });
    if (granted) {
      this.grantedMonths.add(cacheKey);
      return;
    }
    const ent = await this.entitlements.forSchool(schoolId);
    if (ent.source === 'NONE') return;

    if (ent.source === 'TRIAL') {
      const any = await tx.creditLedgerEntry.findFirst({ where: { school_id: schoolId, kind: 'MONTHLY_ALLOWANCE' }, select: { id: true } });
      if (any) {
        // Trial credits come once; nothing more this month
        this.grantedMonths.add(cacheKey);
        return;
      }
    } else {
      const { ALLOWANCE } = await this.balances(tx, schoolId);
      if (ALLOWANCE > 0) {
        await tx.creditLedgerEntry.create({
          data: { school_id: schoolId, amount: -ALLOWANCE, kind: 'ALLOWANCE_EXPIRED', bucket: 'ALLOWANCE', period_key: key },
        });
      }
    }
    await tx.creditLedgerEntry.create({
      data: {
        school_id: schoolId,
        amount: ent.monthly_message_credits,
        kind: 'MONTHLY_ALLOWANCE',
        bucket: 'ALLOWANCE',
        period_key: key,
        reason: ent.source === 'TRIAL' ? 'Free trial credits' : `${ent.plan_name} monthly allowance`,
      },
    });
  }

  /**
   * Holds `credits` for a send before anything goes out. Refuses (402, nothing held) when the
   * school can't cover all of it, so a bulk send never half-starts. Repeat calls with the same
   * reference return the first hold.
   */
  async reserve(schoolId: string, credits: number, reference: string, actorId?: string, now = new Date()) {
    if (!Number.isInteger(credits) || credits <= 0) throw new BadRequestException('Credits to reserve must be a positive whole number');
    return this.locked(schoolId, async (tx) => {
      const existing = await tx.creditLedgerEntry.findMany({ where: { school_id: schoolId, kind: 'RESERVE', reference } });
      if (existing.length) return { reference, reserved: -existing.reduce((n, e) => n + e.amount, 0) };

      await this.ensureAllowance(tx, schoolId, now);
      const balances = await this.balances(tx, schoolId);
      const parts = allocate(balances, credits);
      if (!parts) {
        throw new HttpException(
          {
            message: `This needs ${credits} message credits but your school has ${Math.max(0, balances.ALLOWANCE) + Math.max(0, balances.TOPUP)} left. Buy more credits or send to fewer people.`,
            code: 'INSUFFICIENT_CREDITS',
          },
          HttpStatus.PAYMENT_REQUIRED,
        );
      }
      await tx.creditLedgerEntry.createMany({
        data: parts.map((p) => ({ school_id: schoolId, amount: -p.amount, kind: 'RESERVE' as const, bucket: p.bucket, reference, actor_user_id: actorId })),
      });
      return { reference, reserved: credits };
    });
  }

  /**
   * Closes a hold once the provider has answered: `spent` credits are charged and the rest
   * given back (0 = the send failed, nothing is charged). Settling twice does nothing.
   */
  async settle(schoolId: string, reference: string, spent: number) {
    return this.locked(schoolId, async (tx) => {
      const rows = await tx.creditLedgerEntry.findMany({ where: { school_id: schoolId, reference, kind: { in: ['RESERVE', 'RELEASE', 'SPEND'] } } });
      const reserved: BucketAmount[] = rows.filter((r) => r.kind === 'RESERVE').map((r) => ({ bucket: r.bucket, amount: -r.amount }));
      if (!reserved.length) throw new NotFoundException(`No credits are held for ${reference}`);
      const held = reserved.reduce((n, r) => n + r.amount, 0);
      if (rows.some((r) => r.kind !== 'RESERVE'))
        return { reference, spent: -rows.filter((r) => r.kind === 'SPEND').reduce((n, r) => n + r.amount, 0), alreadySettled: true };

      const used = splitSpend(reserved, Math.min(spent, held));
      const data: Prisma.CreditLedgerEntryCreateManyInput[] = [];
      for (const r of reserved) {
        data.push({ school_id: schoolId, amount: r.amount, kind: 'RELEASE', bucket: r.bucket, reference });
        const u = used.find((x) => x.bucket === r.bucket)?.amount ?? 0;
        if (u > 0) data.push({ school_id: schoolId, amount: -u, kind: 'SPEND', bucket: r.bucket, reference });
      }
      await tx.creditLedgerEntry.createMany({ data });
      return { reference, spent: Math.min(Math.max(spent, 0), held), alreadySettled: false };
    });
  }

  /**
   * Brings this month's allowance up to `target` (after a first payment or an upgrade mid-month):
   * adds only the difference from what the school already got this month. Never lowers it.
   */
  async raiseMonthlyAllowance(schoolId: string, target: number, reason: string, actorId?: string, now = new Date()) {
    return this.locked(schoolId, async (tx) => {
      await this.ensureAllowance(tx, schoolId, now);
      const got = await this.allowanceGrantedThisMonth(tx, schoolId, now);
      const add = target - got;
      if (add <= 0) return { added: 0 };
      await tx.creditLedgerEntry.create({
        data: { school_id: schoolId, amount: add, kind: 'ADJUSTMENT', bucket: 'ALLOWANCE', actor_user_id: actorId, reason },
      });
      return { added: add };
    });
  }

  /** This month's allowance: the monthly grant plus any mid-month raise (allowance-bucket adjustments). */
  private async allowanceGrantedThisMonth(tx: Tx, schoolId: string, now: Date) {
    const { start } = usageMonth(now);
    const r = await tx.creditLedgerEntry.aggregate({
      where: {
        school_id: schoolId,
        bucket: 'ALLOWANCE',
        OR: [
          { kind: 'MONTHLY_ALLOWANCE', period_key: monthKey(now) },
          { kind: 'ADJUSTMENT', created_at: { gte: start } },
        ],
      },
      _sum: { amount: true },
    });
    return r._sum.amount ?? 0;
  }

  /** Support correction, added to (or taken from) the never-expiring bucket. A reason is required. */
  async adjust(schoolId: string, amount: number, reason: string, actorId: string) {
    if (!Number.isInteger(amount) || amount === 0) throw new BadRequestException('Amount must be a non-zero whole number');
    if (!reason?.trim()) throw new BadRequestException('A reason is required');
    return this.locked(schoolId, async (tx) => {
      const school = await tx.school.findUnique({ where: { id: schoolId }, select: { id: true } });
      if (!school) throw new NotFoundException('School not found');
      if (amount < 0) {
        const { TOPUP } = await this.balances(tx, schoolId);
        if (TOPUP + amount < 0) throw new BadRequestException(`Only ${Math.max(0, TOPUP)} bought or granted credits can be taken away`);
      }
      await tx.creditLedgerEntry.create({
        data: { school_id: schoolId, amount, kind: 'ADJUSTMENT', bucket: 'TOPUP', actor_user_id: actorId, reason: reason.trim() },
      });
      return this.summaryIn(tx, schoolId, new Date());
    });
  }

  /** Balance by bucket, this month's allowance and use, credits held for sends in progress, recent history. */
  summary(schoolId: string, now = new Date()) {
    return this.locked(schoolId, async (tx) => {
      await this.ensureAllowance(tx, schoolId, now);
      return this.summaryIn(tx, schoolId, now);
    });
  }

  private async summaryIn(tx: Tx, schoolId: string, now: Date) {
    const { start, resetsAt } = usageMonth(now);
    const [balances, byKind, month, history, allowanceThisMonth] = await Promise.all([
      this.balances(tx, schoolId),
      tx.creditLedgerEntry.groupBy({ by: ['kind'], where: { school_id: schoolId, kind: { in: ['RESERVE', 'RELEASE'] } }, _sum: { amount: true } }),
      tx.creditLedgerEntry.groupBy({
        by: ['kind'],
        where: { school_id: schoolId, created_at: { gte: start }, kind: { in: ['MONTHLY_ALLOWANCE', 'SPEND'] } },
        _sum: { amount: true },
      }),
      tx.creditLedgerEntry.findMany({
        where: { school_id: schoolId },
        orderBy: { created_at: 'desc' },
        take: 50,
        select: { id: true, amount: true, kind: true, bucket: true, reference: true, reason: true, created_at: true },
      }),
      this.allowanceGrantedThisMonth(tx, schoolId, now),
    ]);
    const sum = (rows: { kind: string; _sum: { amount: number | null } }[], kind: string) => rows.find((r) => r.kind === kind)?._sum.amount ?? 0;
    const allowance = Math.max(0, balances.ALLOWANCE);
    const topup = Math.max(0, balances.TOPUP);
    return {
      balance: { allowance, topup, total: allowance + topup },
      // Held for sends that haven't finished: already taken from the balance above
      held: -(sum(byKind, 'RESERVE') + sum(byKind, 'RELEASE')),
      this_month: { allowance: allowanceThisMonth, used: -sum(month, 'SPEND'), resets_at: resetsAt },
      history,
    };
  }

  /** Daily job: gives every school with a subscription this month's allowance (once). */
  async runMonthly(now = new Date()) {
    const schools = await this.prisma.schoolSubscription.findMany({ where: { status: { not: 'CANCELED' } }, select: { school_id: true } });
    let checked = 0;
    for (const { school_id } of schools) {
      try {
        await this.locked(school_id, (tx) => this.ensureAllowance(tx, school_id, now));
        checked++;
      } catch (e) {
        this.logger.error(`Monthly credits failed for school ${school_id}: ${e instanceof Error ? e.message : e}`);
      }
    }
    return { creditAllowancesChecked: checked };
  }
}
