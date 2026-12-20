import { BadRequestException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { SubscriptionsService, maskPhone } from './subscriptions.service';

/** Minimal in-memory stand-in for the subscription tables. */
function fakeDb(settings: { trial_days: number; grace_days: number } | null = { trial_days: 30, grace_days: 7 }) {
  const subs: any[] = [];
  const audit: any[] = [];
  const db: any = {
    subs,
    audit,
    subscriptionSettings: { findUnique: jest.fn(async () => settings && { id: 'default', ...settings }) },
    schoolSubscription: {
      findUnique: jest.fn(async ({ where }) => subs.find((s) => s.school_id === where.school_id) ?? null),
      findUniqueOrThrow: jest.fn(async ({ where }) => subs.find((s) => s.school_id === where.school_id)),
      create: jest.fn(async ({ data }) => {
        if (subs.some((s) => s.school_id === data.school_id)) {
          throw new Prisma.PrismaClientKnownRequestError('dup', { code: 'P2002', clientVersion: 'test' });
        }
        const row = { id: `sub-${subs.length + 1}`, plan_id: null, current_period_start: null, current_period_end: null, canceled_at: null, ...data };
        subs.push(row);
        return row;
      }),
      update: jest.fn(async ({ where, data }) =>
        Object.assign(
          subs.find((s) => s.id === where.id),
          data,
        ),
      ),
    },
    subscriptionAuditLog: {
      create: jest.fn(async ({ data }) => {
        audit.push(data);
        return data;
      }),
    },
  };
  db.$transaction = jest.fn(async (fn) => fn(db));
  return db;
}

describe('SubscriptionsService trial', () => {
  it('starts one 30-day trial and records it', async () => {
    const db = fakeDb();
    const svc = new SubscriptionsService(db);
    const before = Date.now();
    const sub = await svc.startTrial('school-1', 'user-1');
    const days = (sub.trial_ends_at.getTime() - sub.trial_started_at.getTime()) / 86_400_000;
    expect(days).toBe(30);
    expect(sub.trial_started_at.getTime()).toBeGreaterThanOrEqual(before);
    expect(db.audit).toEqual([expect.objectContaining({ action: 'TRIAL_STARTED', actor_user_id: 'user-1' })]);
  });

  it('never creates a second trial for the same school', async () => {
    const db = fakeDb();
    const svc = new SubscriptionsService(db);
    const first = await svc.startTrial('school-1');
    const second = await svc.startTrial('school-1');
    expect(second.id).toBe(first.id);
    expect(db.subs).toHaveLength(1);
    expect(db.audit).toHaveLength(1);
  });

  it('returns the existing row when a concurrent create wins the race', async () => {
    const db = fakeDb();
    const svc = new SubscriptionsService(db);
    await svc.startTrial('school-1');
    db.schoolSubscription.findUnique.mockResolvedValueOnce(null); // simulate the race window
    const again = await svc.startTrial('school-1');
    expect(again.id).toBe('sub-1');
    expect(db.subs).toHaveLength(1);
  });

  it('uses the configured trial length, or 30 days when settings are missing', async () => {
    const short = await new SubscriptionsService(fakeDb({ trial_days: 14, grace_days: 7 })).startTrial('s');
    expect((short.trial_ends_at.getTime() - short.trial_started_at.getTime()) / 86_400_000).toBe(14);
    const dflt = await new SubscriptionsService(fakeDb(null)).startTrial('s');
    expect((dflt.trial_ends_at.getTime() - dflt.trial_started_at.getTime()) / 86_400_000).toBe(30);
  });

  it('extends from the trial end, or from now once it has passed', async () => {
    const db = fakeDb();
    const svc = new SubscriptionsService(db);
    const sub = await svc.startTrial('school-1');
    const originalEnd = sub.trial_ends_at.getTime();
    await svc.extendTrial('school-1', { days: 10, reason: 'x' }, 'admin');
    expect(db.subs[0].trial_ends_at.getTime()).toBe(originalEnd + 10 * 86_400_000);

    db.subs[0].trial_ends_at = new Date(Date.now() - 5 * 86_400_000);
    const before = Date.now();
    await svc.extendTrial('school-1', { days: 3, reason: 'x' }, 'admin');
    expect(db.subs[0].trial_ends_at.getTime()).toBeGreaterThanOrEqual(before + 3 * 86_400_000);
    expect(db.audit.filter((a: any) => a.action === 'TRIAL_EXTENDED')).toHaveLength(2);
  });

  it('refuses to extend a trial once the school has paid', async () => {
    const db = fakeDb();
    const svc = new SubscriptionsService(db);
    await svc.startTrial('school-1');
    db.subs[0].current_period_end = new Date();
    await expect(svc.extendTrial('school-1', { days: 3, reason: 'x' }, 'admin')).rejects.toBeInstanceOf(BadRequestException);
  });
});

describe('maskPhone', () => {
  it('shows only the last three digits', () => {
    expect(maskPhone('+256 772 123456')).toBe('*********456');
  });
});

describe('Phase 4: read-only enforcement and manual payments', () => {
  const day = 86_400_000;
  const PLAN = { id: 'p1', code: 'STANDARD', price: new Prisma.Decimal('750000'), currency: 'UGX', interval_months: 1 };

  /** A school whose trial ended `daysAgo` days ago (grace is 7 days). */
  function setup(daysAgo: number) {
    const db = fakeDb();
    const payments: any[] = [];
    db.subs.push({
      id: 'sub-1',
      school_id: 's1',
      status: 'TRIALING',
      plan_id: null,
      trial_started_at: new Date(Date.now() - (30 + daysAgo) * day),
      trial_ends_at: new Date(Date.now() - daysAgo * day),
      current_period_start: null,
      current_period_end: null,
      canceled_at: null,
    });
    db.subscriptionPlan = { findUnique: jest.fn(async ({ where }) => (where.id === PLAN.id ? PLAN : null)) };
    db.subscriptionPayment = {
      findFirst: jest.fn(async ({ where }) => payments.find((p) => p.provider === where.provider && p.provider_reference === where.provider_reference) ?? null),
      create: jest.fn(async ({ data }) => {
        const row = { id: `pay-${payments.length + 1}`, ...data };
        payments.push(row);
        return row;
      }),
    };
    return { db, payments, svc: new SubscriptionsService(db) };
  }
  const write = { schoolId: 's1', accountRole: 'SCHOOL_ADMIN', method: 'POST', path: '/api/schools/s1/students' };
  const manual = { planId: 'p1', method: 'BANK_TRANSFER' as const, reference: 'SLIP-1', note: 'Paid at the bank' };

  const saved = process.env.SUBSCRIPTION_ENFORCEMENT;
  beforeEach(() => {
    process.env.SUBSCRIPTION_ENFORCEMENT = 'true';
  });
  afterAll(() => {
    if (saved === undefined) delete process.env.SUBSCRIPTION_ENFORCEMENT;
    else process.env.SUBSCRIPTION_ENFORCEMENT = saved;
  });

  it('blocks changes once the grace period has ended, with SUBSCRIPTION_READ_ONLY', async () => {
    const { svc } = setup(10);
    await expect(svc.assertWritable(write)).rejects.toMatchObject({ response: { code: 'SUBSCRIPTION_READ_ONLY' } });
  });

  it('allows reads, recovery paths, support staff, and everything during grace', async () => {
    const { svc } = setup(10);
    await expect(svc.assertWritable({ ...write, method: 'GET' })).resolves.toBeUndefined();
    await expect(svc.assertWritable({ ...write, path: '/api/schools/s1/subscription' })).resolves.toBeUndefined();
    await expect(svc.assertWritable({ ...write, accountRole: 'SUPER_ADMIN' })).resolves.toBeUndefined();
    await expect(setup(3).svc.assertWritable(write)).resolves.toBeUndefined();
  });

  it('does nothing while enforcement is switched off', async () => {
    process.env.SUBSCRIPTION_ENFORCEMENT = '';
    await expect(setup(10).svc.assertWritable(write)).resolves.toBeUndefined();
  });

  it('a manual payment makes a read-only school ACTIVE straight away, from now', async () => {
    const { svc, db, payments } = setup(10);
    await expect(svc.assertWritable(write)).rejects.toBeDefined(); // cached as read-only
    const before = Date.now();
    const res = await svc.recordManualPayment('s1', manual, 'support-1');
    expect(res.effective_status).toBe('ACTIVE');
    expect(payments[0]).toMatchObject({
      provider: 'MANUAL',
      status: 'SUCCEEDED',
      payer_phone: null,
      payment_method: 'BANK_TRANSFER',
      provider_reference: 'SLIP-1',
    });
    expect(payments[0].amount.toFixed(2)).toBe('750000.00');
    expect(payments[0].period_start.getTime()).toBeGreaterThanOrEqual(before);
    expect(db.audit.at(-1)).toMatchObject({ action: 'MANUAL_PAYMENT_RECORDED', actor_user_id: 'support-1' });
    // the cache was cleared, so the school can write again at once
    await expect(svc.assertWritable(write)).resolves.toBeUndefined();
  });

  it('paying during the trial keeps the remaining trial days', async () => {
    const { svc, db, payments } = setup(-5); // trial ends in 5 days
    await svc.recordManualPayment('s1', { ...manual, periods: 2 }, 'support-1');
    expect(payments[0].period_start).toEqual(db.subs[0].trial_ends_at);
    expect(payments[0].amount.toFixed(2)).toBe('1500000.00');
  });

  it('refuses the same reference twice, and unknown plans', async () => {
    const { svc } = setup(10);
    await svc.recordManualPayment('s1', manual, 'support-1');
    await expect(svc.recordManualPayment('s1', manual, 'support-1')).rejects.toMatchObject({ status: 409 });
    await expect(svc.recordManualPayment('s1', { ...manual, reference: 'SLIP-2', planId: 'nope' }, 'support-1')).rejects.toMatchObject({ status: 404 });
  });
});

describe('Phase 4: daily job', () => {
  const day = 86_400_000;
  it('updates stored statuses and sends each reminder once, even if run twice', async () => {
    const db = fakeDb();
    const now = new Date('2026-12-13T02:00:00Z');
    const school = { name: 'Hill School', admins: [{ user: { email: 'a@x.com', first_name: 'Ann' } }] };
    db.subs.push(
      // trial ends tomorrow -> "ends tomorrow" reminder
      { id: 'sub-1', school_id: 's1', status: 'TRIALING', trial_ends_at: new Date('2026-12-14T05:00:00Z'), current_period_end: null, school },
      // trial ended 10 days ago -> stored TRIALING becomes SUSPENDED
      { id: 'sub-2', school_id: 's2', status: 'TRIALING', trial_ends_at: new Date(now.getTime() - 10 * day), current_period_end: null, school },
    );
    db.schoolSubscription.findMany = jest.fn(async () => db.subs);
    db.subscriptionAuditLog.findFirst = jest.fn(
      async ({ where }) =>
        db.audit.find((a: any) => a.subscription_id === where.subscription_id && a.action === where.action && a.details?.key === where.details.equals) ?? null,
    );
    db.$transaction = jest.fn(async (arg) => (Array.isArray(arg) ? Promise.all(arg) : arg(db)));
    const email = { sendEmail: jest.fn(async () => undefined) };
    const svc = new SubscriptionsService(db, email as any);

    const first = await svc.runDaily(now);
    expect(first).toEqual({ subscriptionStatusesUpdated: 1, subscriptionRemindersSent: 1 });
    expect(db.subs[1].status).toBe('SUSPENDED');
    expect((email.sendEmail.mock.calls[0] as any)[0]).toMatchObject({ to: 'a@x.com', subject: 'Your Atom free trial for Hill School ends tomorrow' });

    const second = await svc.runDaily(now);
    expect(second).toEqual({ subscriptionStatusesUpdated: 0, subscriptionRemindersSent: 0 });
    expect(email.sendEmail).toHaveBeenCalledTimes(1);
  });
});
