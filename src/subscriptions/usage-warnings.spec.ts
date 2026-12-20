import { Prisma } from '@prisma/client';
import { currentWarnings, warningEmail, warningLevel } from './usage-warnings.logic';
import { UsageWarningsService } from './usage-warnings.service';

describe('usage warning levels', () => {
  it('80% and 100% of the allowance', () => {
    expect(warningLevel(799, 1000)).toBeNull();
    expect(warningLevel(800, 1000)).toBe(80);
    expect(warningLevel(1000, 1000)).toBe(100);
    expect(warningLevel(1200, 1000)).toBe(100);
  });

  it('no cap or a zero allowance never warns', () => {
    expect(warningLevel(5000, null)).toBeNull();
    expect(warningLevel(5, 0)).toBeNull();
  });

  it('credits and Ask Atom are checked separately', () => {
    expect(currentWarnings({ credits: { allowance: 3000, used: 2500 }, chat: { used: 1500, limit: 1500 } })).toEqual([
      { kind: 'CREDITS', level: 80, used: 2500, limit: 3000 },
      { kind: 'CHAT', level: 100, used: 1500, limit: 1500 },
    ]);
  });

  it('the out-of-credits email says what still works', () => {
    const e = warningEmail(
      { kind: 'CREDITS', level: 100, used: 1500, limit: 1500 },
      { school: 'Ntare', firstName: 'Ann', resetsOn: '1 January', hasTopup: false, app: '' },
    );
    expect(e.subject).toBe("Ntare has used all of this month's message credits");
    expect(e.html).toContain('Email messages still send');
    expect(e.html).toContain('1 January');
  });
});

describe('UsageWarningsService.notify', () => {
  const setup = (warnings: { kind: 'CREDITS' | 'CHAT'; level: 80 | 100; used: number; limit: number }[], existing: string[] = []) => {
    const created: string[] = [...existing];
    const prisma = {
      schoolSubscription: {
        findUnique: jest.fn().mockResolvedValue({
          id: 'sub1',
          school: { name: 'Ntare', admins: [{ user: { email: 'a@x.com', first_name: 'Ann' } }, { user: { email: 'b@x.com', first_name: 'Ben' } }] },
        }),
      },
      subscriptionAuditLog: {
        findFirst: jest.fn(async ({ where }) => (created.includes(where.details.equals) ? { id: 'x' } : null)),
        create: jest.fn(async ({ data }) => {
          // The unique index: the same key twice is refused
          if (created.includes(data.details.key)) throw new Prisma.PrismaClientKnownRequestError('dup', { code: 'P2002', clientVersion: 'x' });
          created.push(data.details.key);
          return {};
        }),
      },
    };
    const email = { sendEmail: jest.fn().mockResolvedValue(undefined) };
    const service = new UsageWarningsService(prisma as any, {} as any, {} as any, email as any);
    jest.spyOn(service, 'current').mockResolvedValue({ warnings, hasTopup: false, resetsAt: new Date('2026-12-31T21:00:00Z') });
    return { service, email, created };
  };
  const now = new Date('2026-12-10T10:00:00Z');

  it('emails every School Admin once per warning per month', async () => {
    const { service, email, created } = setup([{ kind: 'CREDITS', level: 80, used: 2400, limit: 3000 }]);
    expect(await service.notify('s1', now)).toBe(2);
    expect(await service.notify('s1', now)).toBe(0);
    expect(email.sendEmail).toHaveBeenCalledTimes(2);
    expect(created).toEqual(['CREDITS_80:2026-12']);
  });

  it('two checks at once send only one set of emails', async () => {
    const { service, email } = setup([{ kind: 'CHAT', level: 100, used: 300, limit: 300 }]);
    await Promise.all([service.notify('s1', now), service.notify('s1', now)]);
    expect(email.sendEmail).toHaveBeenCalledTimes(2);
  });

  it('no 80% email once the 100% one went out', async () => {
    const { service, email } = setup([{ kind: 'CREDITS', level: 80, used: 2400, limit: 3000 }], ['CREDITS_100:2026-12']);
    expect(await service.notify('s1', now)).toBe(0);
    expect(email.sendEmail).not.toHaveBeenCalled();
  });

  it('a new month warns again', async () => {
    const { service } = setup([{ kind: 'CREDITS', level: 80, used: 2400, limit: 3000 }], ['CREDITS_80:2026-11']);
    expect(await service.notify('s1', now)).toBe(2);
  });
});
