import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { SmsSendService } from './sms-send.service';
import type { SmsProvider, SmsRecipientResult } from './sms-provider.interface';

/** In-memory GuardianMessage table with the few Prisma calls the service makes. */
function fakePrisma() {
  let rows: any[] = [];
  const matches = (r: any, where: any) =>
    Object.entries(where).every(([k, v]: [string, any]) => (v && typeof v === 'object' && 'in' in v ? v.in.includes(r[k]) : r[k] === v));
  const prisma: any = {
    rows: () => rows,
    school: { findUnique: jest.fn().mockResolvedValue({ name: 'Kampala High' }) },
    guardianMessage: {
      findMany: jest.fn(async ({ where }: any) => rows.filter((r) => matches(r, where))),
      createMany: jest.fn(async ({ data }: any) => {
        rows.push(...data.map((d: any, i: number) => ({ id: `m${rows.length + i}`, credits: null, ...d })));
      }),
      findFirst: jest.fn(async ({ where }: any) => rows.find((r) => matches(r, where)) ?? null),
      updateMany: jest.fn(({ where, data }: any) => {
        let count = 0;
        rows = rows.map((r) => (matches(r, where) ? (count++, { ...r, ...data }) : r));
        return Promise.resolve({ count });
      }),
    },
    creditLedgerEntry: { findMany: jest.fn() },
    $transaction: jest.fn(async (ops: Promise<unknown>[]) => Promise.all(ops)),
  };
  return prisma;
}

const provider = (answer: (to: string) => SmsRecipientResult): SmsProvider & { send: jest.Mock } => ({
  name: 'fake',
  send: jest.fn(async ({ to }: { to: string[] }) => to.map(answer)),
});

function setup(answer: (to: string) => SmsRecipientResult = (to) => ({ to, status: 'accepted', providerMessageId: `id-${to}` })) {
  const prisma = fakePrisma();
  const credits = {
    reserve: jest.fn().mockResolvedValue({}),
    settle: jest.fn().mockResolvedValue({}),
    summary: jest.fn().mockResolvedValue({ balance: { total: 1 } }),
  };
  const p = provider(answer);
  const service = new SmsSendService(prisma, credits as any, p);
  return { service, prisma, credits, provider: p };
}

const recipients = [
  { guardianId: 'g1', name: 'Ann', phone: '0701234567' },
  { guardianId: 'g2', name: 'Ben', phone: '0772000001' },
  { guardianId: 'g3', name: 'Cal', phone: null },
];
const input = { schoolId: 's1', actorUserId: 'u1', recipients, message: 'School opens Monday' };

describe('SmsSendService', () => {
  const env = process.env;
  beforeEach(() => (process.env = { ...env, SMS_ENABLED: 'true' }));
  afterAll(() => (process.env = env));

  it('holds credits, sends, records every guardian, and charges only what was accepted', async () => {
    const {
      service,
      prisma,
      credits,
      provider: p,
    } = setup((to) =>
      to === '+256772000001'
        ? { to, status: 'rejected', code: 'DO_NOT_DISTURB', reason: 'DND on' }
        : { to, status: 'accepted', providerMessageId: 'ATX1', cost: { amount: 25, currency: 'UGX' } },
    );
    const out = await service.send(input);

    expect(credits.reserve).toHaveBeenCalledWith('s1', 2, out.batchId, 'u1');
    expect(p.send).toHaveBeenCalledWith({ to: ['+256701234567', '+256772000001'], text: 'Kampala High: School opens Monday' });
    expect(credits.settle).toHaveBeenCalledWith('s1', out.batchId, 1);
    expect(out).toMatchObject({ sent: 1, unconfirmed: 0, creditsUsed: 1, creditsHeld: 0, repeated: false });
    expect(out.failed).toEqual([
      { guardianId: 'g2', name: 'Ben', reason: 'DND on' },
      { guardianId: 'g3', name: 'Cal', reason: 'No phone number' },
    ]);
    const byG = Object.fromEntries(prisma.rows().map((r: any) => [r.guardian_id, r]));
    expect(byG.g1).toMatchObject({
      delivery_status: 'ACCEPTED',
      status: 'sent',
      credits: 1,
      provider_message_id: 'ATX1',
      to_phone: '+256701234567',
      provider_cost: 25,
    });
    expect(byG.g2).toMatchObject({ delivery_status: 'REJECTED', status: 'failed', credits: 0 });
    expect(byG.g3).toMatchObject({ delivery_status: 'REJECTED', failure_code: 'NO_PHONE' });
  });

  it('keeps holding credits while any message is unconfirmed', async () => {
    const { service, credits } = setup((to) => (to === '+256701234567' ? { to, status: 'accepted', providerMessageId: 'a' } : { to, status: 'unknown' }));
    const out = await service.send(input);
    expect(credits.settle).not.toHaveBeenCalled();
    expect(out).toMatchObject({ sent: 1, unconfirmed: 1, creditsUsed: 1, creditsHeld: 1 });
  });

  it('the same Idempotency-Key never sends or charges twice', async () => {
    const { service, credits, provider: p } = setup();
    const first = await service.send({ ...input, idempotencyKey: 'k1' });
    const again = await service.send({ ...input, idempotencyKey: 'k1' });
    expect(first.batchId).toBe('sms:k1');
    expect(again).toMatchObject({ batchId: 'sms:k1', repeated: true, sent: 2 });
    expect(p.send).toHaveBeenCalledTimes(1);
    expect(credits.reserve).toHaveBeenCalledTimes(1);
  });

  it('refuses, holding nothing, when SMS is off, nobody has a phone, or the text is too long', async () => {
    const { service, credits } = setup();
    process.env.SMS_ENABLED = 'false';
    await expect(service.send(input)).rejects.toBeInstanceOf(ForbiddenException);
    process.env.SMS_ENABLED = 'true';
    await expect(service.send({ ...input, recipients: [recipients[2]] })).rejects.toBeInstanceOf(BadRequestException);
    await expect(service.send({ ...input, message: 'x'.repeat(1000) })).rejects.toThrow(/SMS parts/);
    expect(credits.reserve).not.toHaveBeenCalled();
  });

  it('no credits: nothing is saved or sent', async () => {
    const { service, credits, prisma, provider: p } = setup();
    credits.reserve.mockRejectedValue(new Error('INSUFFICIENT_CREDITS'));
    await expect(service.send(input)).rejects.toThrow('INSUFFICIENT_CREDITS');
    expect(prisma.rows()).toEqual([]);
    expect(p.send).not.toHaveBeenCalled();
  });

  it('settleBatch with force (cron) gives back unconfirmed credits and marks queued rows', async () => {
    const { service, prisma, credits } = setup();
    prisma
      .rows()
      .push(
        { school_id: 's1', batch_id: 'b', guardian_id: 'g1', delivery_status: 'ACCEPTED', credits: 2 },
        { school_id: 's1', batch_id: 'b', guardian_id: 'g2', delivery_status: 'QUEUED', credits: null },
        { school_id: 's1', batch_id: 'b', guardian_id: 'g3', delivery_status: 'UNKNOWN', credits: 0 },
      );
    expect(await service.settleBatch('s1', 'b')).toMatchObject({ settled: false });
    expect(await service.settleBatch('s1', 'b', true)).toMatchObject({ settled: true, spent: 2, pending: 2 });
    expect(credits.settle).toHaveBeenCalledWith('s1', 'b', 2);
    expect(prisma.rows().find((r: any) => r.guardian_id === 'g2')).toMatchObject({ delivery_status: 'UNKNOWN', failure_code: 'NOT_CONFIRMED' });
  });

  it('settleStaleBatches closes only holds that are still open', async () => {
    const { service, prisma } = setup();
    prisma.creditLedgerEntry.findMany
      .mockResolvedValueOnce([
        { school_id: 's1', reference: 'sms:old' },
        { school_id: 's1', reference: 'sms:done' },
      ])
      .mockResolvedValueOnce([{ school_id: 's1', reference: 'sms:done' }]);
    const spy = jest.spyOn(service, 'settleBatch').mockResolvedValue({ settled: true } as any);
    expect(await service.settleStaleBatches()).toEqual({ smsHoldsSettled: 1 });
    expect(spy).toHaveBeenCalledWith('s1', 'sms:old', true);
  });

  it('preview holds, saves and sends nothing, and works even when SMS is off', async () => {
    const { service, prisma, credits, provider: p } = setup();
    process.env.SMS_ENABLED = 'false';
    const out = await service.preview({ schoolId: 's1', recipients, message: 'School opens Monday' });
    expect(out).toMatchObject({ enabled: false, recipients: 2, credits: 2, balance: 1, enough: false, text: 'Kampala High: School opens Monday' });
    expect(out.problems).toHaveLength(2);
    expect(credits.reserve).not.toHaveBeenCalled();
    expect(p.send).not.toHaveBeenCalled();
    expect(prisma.rows()).toEqual([]);
  });

  it('refuses during quiet hours, but a repeated key still returns its first result', async () => {
    const { service, provider: p } = setup();
    process.env.SMS_QUIET_HOURS = '0-0';
    await service.send({ ...input, idempotencyKey: 'q' });
    const h = (new Date().getUTCHours() + 3) % 24;
    process.env.SMS_QUIET_HOURS = `${h}-${(h + 1) % 24}`;
    await expect(service.send(input)).rejects.toThrow(/can’t be sent between/);
    expect((await service.send({ ...input, idempotencyKey: 'q' })).repeated).toBe(true);
    expect(p.send).toHaveBeenCalledTimes(1);
    delete process.env.SMS_QUIET_HOURS;
  });

  describe('applyDeliveryReport', () => {
    const seed = (prisma: any, delivery_status: string, credits: number) =>
      prisma.rows().push({
        id: 'r1',
        school_id: 's1',
        batch_id: 'b',
        guardian_id: 'g1',
        provider: 'africastalking',
        provider_message_id: 'ATX1',
        delivery_status,
        credits,
        parts: 2,
      });

    it('accepted -> delivered, with the time; a repeat changes nothing', async () => {
      const { service, prisma, credits } = setup();
      seed(prisma, 'ACCEPTED', 2);
      expect(await service.applyDeliveryReport('africastalking', { providerMessageId: 'ATX1', status: 'DELIVERED' })).toEqual({ updated: true });
      expect(prisma.rows()[0]).toMatchObject({ delivery_status: 'DELIVERED', status: 'sent', credits: 2, failure_code: null });
      expect(prisma.rows()[0].delivered_at).toBeInstanceOf(Date);
      expect(await service.applyDeliveryReport('africastalking', { providerMessageId: 'ATX1', status: 'DELIVERED' })).toEqual({ updated: false });
      expect(credits.settle).not.toHaveBeenCalled();
    });

    it('never moves backwards: a late FAILED after DELIVERED is ignored', async () => {
      const { service, prisma } = setup();
      seed(prisma, 'DELIVERED', 2);
      expect(await service.applyDeliveryReport('africastalking', { providerMessageId: 'ATX1', status: 'FAILED', failureReason: 'x' })).toEqual({
        updated: false,
      });
      expect(prisma.rows()[0].delivery_status).toBe('DELIVERED');
    });

    it('network failure keeps the charge and records why', async () => {
      const { service, prisma } = setup();
      seed(prisma, 'ACCEPTED', 2);
      await service.applyDeliveryReport('africastalking', {
        providerMessageId: 'ATX1',
        status: 'FAILED',
        failureCode: 'AbsentSubscriber',
        failureReason: 'Phone off',
      });
      expect(prisma.rows()[0]).toMatchObject({
        delivery_status: 'FAILED',
        status: 'failed',
        credits: 2,
        failure_code: 'AbsentSubscriber',
        failure_reason: 'Phone off',
      });
    });

    it('an UNKNOWN message that turns out delivered is charged and its hold settles', async () => {
      const { service, prisma, credits } = setup();
      seed(prisma, 'UNKNOWN', 0);
      await service.applyDeliveryReport('africastalking', { providerMessageId: 'ATX1', status: 'DELIVERED' });
      expect(prisma.rows()[0]).toMatchObject({ delivery_status: 'DELIVERED', credits: 2 });
      expect(credits.settle).toHaveBeenCalledWith('s1', 'b', 2);
    });

    it('unknown ids and in-between reports are ignored', async () => {
      const { service } = setup();
      expect(await service.applyDeliveryReport('africastalking', { providerMessageId: 'nope', status: 'DELIVERED' })).toEqual({ updated: false });
      expect(await service.applyDeliveryReport('africastalking', { providerMessageId: 'ATX1', status: null })).toEqual({ updated: false });
    });
  });
});
