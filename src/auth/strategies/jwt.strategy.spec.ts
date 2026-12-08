import { ForbiddenException } from '@nestjs/common';
import { assertActingSchool, RequestContext } from '../../common/request-context';
import { actingSchoolId, JwtStrategy } from './jwt.strategy';

const staff = { id: 'u1', email: 'ann@x.com', role: 'TEACHER', is_active: true };

function strategy(memberships: { school_id: string; role: string }[]) {
  const prisma: any = {
    session: { findUnique: jest.fn().mockResolvedValue({ is_active: true, expires_at: new Date(Date.now() + 1e6) }) },
    schoolAdmin: {
      findFirst: jest.fn(({ where }) =>
        Promise.resolve(memberships.find((m) => !where.school_id || m.school_id === where.school_id) ?? null),
      ),
    },
    school: { findFirst: jest.fn() },
  };
  const users: any = { findByEmail: jest.fn().mockResolvedValue(staff) };
  return new JwtStrategy(
    users,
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
