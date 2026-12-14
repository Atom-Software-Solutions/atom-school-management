import { JwtService } from '@nestjs/jwt';
import { AuthService } from './auth.service';

/** Refreshing keeps a sign-in within the 30-minute idle and 12-hour limits. */
describe('AuthService refresh limits', () => {
  const jwt = new JwtService({ secret: 'test-secret-that-is-long-enough-for-checks' });
  const minsAgo = (m: number) => new Date(Date.now() - m * 60_000);
  const user = { id: 'u1', email: 'a@b.c', role: 'SUPER_ADMIN', is_active: true, email_verified: true };

  const make = (access: object | null, authMinsAgo = 60) => {
    const authTime = Math.floor(minsAgo(authMinsAgo).getTime() / 1000);
    const refresh = { jti: 'r1', user_id: 'u1', kind: 'REFRESH', is_active: true, expires_at: new Date(Date.now() + 1e6), created_at: minsAgo(authMinsAgo), ip_address: null, user_agent: null, location: null };
    const sessions: Record<string, object | null> = { r1: refresh, a1: access };
    const prisma = {
      session: {
        findUnique: jest.fn(({ where }) => Promise.resolve(sessions[where.jti] ?? null)),
        create: jest.fn().mockResolvedValue({}),
        update: jest.fn().mockResolvedValue({}),
      },
      user: { findFirst: jest.fn().mockResolvedValue(user) },
    };
    const service = new AuthService({} as any, jwt, prisma as any, {} as any, {} as any, {} as any);
    const token = jwt.sign({ sub: 'u1', email: 'a@b.c', role: 'SUPER_ADMIN', jti: 'r1', access_jti: 'a1', type: 'refresh', auth_time: authTime });
    return { service, prisma, token };
  };
  const access = (lastActiveMinsAgo: number) => ({ jti: 'a1', user_id: 'u1', created_at: minsAgo(60), last_active_at: minsAgo(lastActiveMinsAgo) });

  it('issues a new pair that keeps the original sign-in time', async () => {
    const { service, token } = make(access(5));
    const out = await service.refreshToken({ refresh_token: token });
    const before = jwt.decode(token) as any;
    expect((jwt.decode(out.access_token) as any).auth_time).toBe(before.auth_time);
    expect((jwt.decode(out.refresh_token) as any).auth_time).toBe(before.auth_time);
  });

  it('refuses when the linked access session has been idle 30 minutes', async () => {
    const { service, prisma, token } = make(access(31));
    await expect(service.refreshToken({ refresh_token: token })).rejects.toThrow('30 minutes of inactivity');
    expect(prisma.session.update).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ ended_reason: 'IDLE_TIMEOUT' }) }));
  });

  it('refuses a user whose email is not verified', async () => {
    const { service, prisma, token } = make(access(5));
    prisma.user.findFirst.mockResolvedValue({ ...user, email_verified: false });
    await expect(service.refreshToken({ refresh_token: token })).rejects.toThrow('verify your email');
  });

  it('refuses 12 hours after signing in', async () => {
    const { service, token } = make(access(1), 12 * 60 + 1);
    await expect(service.refreshToken({ refresh_token: token })).rejects.toThrow('12 hours');
  });

  it('refuses refresh tokens from before the limits (no linked access session)', async () => {
    const { service, token } = make(null);
    await expect(service.refreshToken({ refresh_token: token })).rejects.toThrow('12 hours');
  });
});
