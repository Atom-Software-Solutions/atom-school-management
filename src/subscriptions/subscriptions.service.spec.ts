import { BadRequestException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { SubscriptionsService, maskPhone } from './subscriptions.service';

/** Minimal in-memory stand-in for the subscription tables. */
function fakeDb(settings: { trial_days: number; grace_days: number } | null = { trial_days: 30, grace_days: 7 }) {
  const subs: any[] = [];
  const audit: any[] = [];
  const db: any = {
    subs, audit,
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
      update: jest.fn(async ({ where, data }) => Object.assign(subs.find((s) => s.id === where.id), data)),
    },
    subscriptionAuditLog: { create: jest.fn(async ({ data }) => { audit.push(data); return data; }) },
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
