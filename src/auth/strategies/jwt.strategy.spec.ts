import { ForbiddenException } from '@nestjs/common';
import { assertActingSchool, RequestContext } from '../../common/request-context';
import { actingSchoolId, JwtStrategy, NO_SCHOOL_ROLE } from './jwt.strategy';

process.env.JWT_SECRET = 'test-secret-that-is-long-enough-for-checks';

const staff = { id: 'u1', email: 'ann@x.com', role: 'TEACHER', is_active: true, email_verified: true };
const activeSession = { id: 's0', is_active: true, expires_at: new Date(Date.now() + 1e6), kind: 'ACCESS', user_id: 'u1', created_at: new Date(), last_active_at: new Date(), active_seconds: 0, last_school_id: null };

function strategy(memberships: { school_id: string; role: string }[], session: object | null = activeSession) {
  const prisma: any = {
    session: { findUnique: jest.fn().mockResolvedValue(session), update: jest.fn().mockResolvedValue({}) },
    user: { findFirst: jest.fn().mockResolvedValue(staff) },
    schoolAdmin: {
      findFirst: jest.fn(({ where }) =>
        Promise.resolve(memberships.find((m) => !where.school_id || m.school_id === where.school_id) ?? null),
      ),
    },
    school: { findFirst: jest.fn() },
  };
  return new JwtStrategy(
    {} as any,
    prisma,
    { assertAccepted: jest.fn(async () => undefined) } as any,
    { assertWritable: jest.fn(async () => undefined) } as any,
  );
}

const payload = { sub: 'u1', email: 'ann@x.com', role: 'TEACHER', school_id: 'A', jti: 'j' };

describe('role per school', () => {
  const ms = [
    { school_id: 'A', role: 'SCHOOL_ADMIN' },
    { school_id: 'B', role: 'TEACHER' },
  ];

  it('uses the role at the school in the URL', async () => {
    const u = await RequestContext.run(() => strategy(ms).validate({ params: { schoolId: 'B' } } as any, payload));
    expect(u).toMatchObject({ school_id: 'B', role: 'TEACHER' });
  });

  it('uses the X-School-Id header when the URL has no school', async () => {
    const u = await RequestContext.run(() =>
      strategy(ms).validate({ params: {}, query: {}, headers: { 'x-school-id': 'A' } } as any, payload),
    );
    expect(u).toMatchObject({ school_id: 'A', role: 'SCHOOL_ADMIN' });
  });

  it('gives no school context for a school they are not a member of', async () => {
    const u = await RequestContext.run(() => strategy(ms).validate({ query: { schoolId: 'C' } } as any, payload));
    expect(u.school_id).toBeNull();
  });

  it('refuses a user whose email is not verified', async () => {
    const s = strategy(ms);
    (s as any).prisma.user.findFirst.mockResolvedValue({ ...staff, email_verified: false });
    await expect(RequestContext.run(() => s.validate({ params: {} } as any, payload))).rejects.toThrow('verify your email');
  });

  it('prefers the route over the header', () => {
    expect(actingSchoolId({ params: { schoolId: 'B' }, headers: { 'x-school-id': 'A' } } as any, payload as any)).toBe('B');
  });
});

describe('assertActingSchool', () => {
  it('refuses records of another school than the one the request acts in', () => {
    RequestContext.run(
      () => {
        expect(() => assertActingSchool('A')).not.toThrow();
        expect(() => assertActingSchool('B')).toThrow(ForbiddenException);
      },
      { schoolId: 'A', role: 'SCHOOL_ADMIN' },
    );
  });

  it('lets support act on any school', () => {
    RequestContext.run(() => expect(() => assertActingSchool('B')).not.toThrow(), { platform: true });
  });
});

describe('activity tracking never breaks sign-in', () => {
  it('ignores a session it cannot read', () => {
    const update = jest.fn();
    const strategy: any = Object.create(JwtStrategy.prototype);
    strategy.prisma = { session: { update } };
    expect(() => strategy.trackActivity({ id: 's1' } as any, null)).not.toThrow();
    expect(update).not.toHaveBeenCalled();
  });

  it('records activity in the background', () => {
    const update = jest.fn().mockResolvedValue({});
    const strategy: any = Object.create(JwtStrategy.prototype);
    strategy.prisma = { session: { update } };
    strategy.trackActivity({ id: 's1', created_at: new Date(Date.now() - 5 * 60_000), last_active_at: null, active_seconds: 0, last_school_id: null }, 'sch');
    expect(update.mock.calls[0][0]).toMatchObject({ where: { id: 's1' }, data: { last_school_id: 'sch', active_seconds: 300 } });
  });
});

describe('which tokens sign requests', () => {
  const run = (s: JwtStrategy, p: object) => RequestContext.run(() => s.validate({ params: {} } as any, p as any));

  it('refuses a refresh token', async () => {
    await expect(run(strategy([]), { ...payload, type: 'refresh' })).rejects.toThrow('refresh token');
  });

  it('refuses a token without a session id (jti)', async () => {
    const { jti, ...noJti } = payload;
    await expect(run(strategy([]), noJti)).rejects.toThrow('Session is not active');
  });

  it("refuses a refresh session's jti", async () => {
    await expect(run(strategy([], { ...activeSession, kind: 'REFRESH' }), payload)).rejects.toThrow('Session is not active');
  });

  it("refuses a session that belongs to someone else", async () => {
    await expect(run(strategy([], { ...activeSession, user_id: 'other' }), payload)).rejects.toThrow('Session is not active');
  });
});

describe('session limits on requests', () => {
  const run = (s: JwtStrategy) => RequestContext.run(() => s.validate({ params: {} } as any, payload as any));
  const minsAgo = (m: number) => new Date(Date.now() - m * 60_000);

  it('signs out after 30 minutes idle', async () => {
    const s = strategy([], { ...activeSession, id: 's1', created_at: minsAgo(60), last_active_at: minsAgo(31) });
    await expect(run(s)).rejects.toThrow('30 minutes of inactivity');
    expect((s as any).prisma.session.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ is_active: false, ended_reason: 'IDLE_TIMEOUT' }) }),
    );
  });

  it('signs out 12 hours after signing in', async () => {
    const s = strategy([], { ...activeSession, id: 's1', created_at: minsAgo(13 * 60), last_active_at: minsAgo(1) });
    await expect(run(s)).rejects.toThrow('12 hours');
  });
});

describe('no account-role fallback', () => {
  // Teacher at A whose account role is SCHOOL_ADMIN (e.g. they self-registered first)
  const adminAccount = (s: JwtStrategy) => {
    (s as any).prisma.user.findFirst.mockResolvedValue({ ...staff, role: 'SCHOOL_ADMIN' });
    return s;
  };

  it('gives no role for a school they are not a member of', async () => {
    const s = adminAccount(strategy([{ school_id: 'A', role: 'TEACHER' }]));
    const u = await RequestContext.run(() =>
      s.validate({ params: {}, query: {}, headers: { 'x-school-id': 'not-a-member' } } as any, payload),
    );
    expect(u).toMatchObject({ school_id: null, role: NO_SCHOOL_ROLE, account_role: 'SCHOOL_ADMIN' });
  });

  it('keeps the account role when no school is asked for and they have none (creating a first school)', async () => {
    const s = adminAccount(strategy([]));
    const u = await RequestContext.run(() => s.validate({ params: {}, query: {}, headers: {} } as any, { ...payload, school_id: undefined }));
    expect(u).toMatchObject({ school_id: null, role: 'SCHOOL_ADMIN' });
  });

  it('a role guard refuses the no-school role', () => {
    const { RolesGuard } = require('../guards/roles.guard');
    const guard = new RolesGuard({ getAllAndOverride: () => ['SCHOOL_ADMIN', 'TEACHER', 'BURSAR', 'PARENT', 'STUDENT', 'SUPER_ADMIN'] } as any);
    const ctx: any = { getHandler: () => null, getClass: () => null, switchToHttp: () => ({ getRequest: () => ({ user: { role: NO_SCHOOL_ROLE } }) }) };
    expect(() => guard.canActivate(ctx)).toThrow('Insufficient permissions');
  });
});
