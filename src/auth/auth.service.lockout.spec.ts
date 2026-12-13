import { AuthService } from './auth.service';

/** The sign-in lockout and reset-email cooldown, counted from the database. */
describe('AuthService sign-in lockout', () => {
  const make = (emailFailures: number, ipFailures = 0) => {
    const prisma = {
      loginAttempt: {
        count: jest.fn(({ where }) => Promise.resolve(where.email ? emailFailures : ipFailures)),
        findMany: jest.fn().mockResolvedValue([{ created_at: new Date(Date.now() - 5 * 60_000) }]),
        create: jest.fn().mockResolvedValue({}),
      },
      user: { update: jest.fn().mockResolvedValue({}) },
    };
    const users = { findByEmail: jest.fn().mockResolvedValue(null) };
    const email = { sendPasswordResetEmail: jest.fn().mockResolvedValue(undefined) };
    const service = new AuthService(users as any, {} as any, prisma as any, email as any, {} as any, {} as any);
    return { service, prisma, users, email };
  };
  const login = (s: AuthService) => s.login({ email: 'Ann@X.com ', password: 'whatever' } as any, '1.2.3.4');

  it('lets sign-in through under the limit', async () => {
    const { service, users } = make(4);
    await expect(login(service)).rejects.toMatchObject({ status: 401 });
    expect(users.findByEmail).toHaveBeenCalled();
  });

  it('locks an email after 5 failures, before checking the password', async () => {
    const { service, prisma, users } = make(5);
    await expect(login(service)).rejects.toMatchObject({ status: 429 });
    expect(users.findByEmail).not.toHaveBeenCalled();
    expect(prisma.loginAttempt.count.mock.calls[0][0].where.email).toBe('ann@x.com');
  });

  it('locks an IP after 30 failures across emails', async () => {
    const { service } = make(0, 30);
    await expect(login(service)).rejects.toMatchObject({ status: 429, message: expect.stringContaining('10 minutes') });
  });

  it('sends one reset email per account every 2 minutes, with the same reply', async () => {
    const { service, users, email, prisma } = make(0);
    users.findByEmail.mockResolvedValue({ id: 'u1', email: 'a@b.c', first_name: 'A', password_reset_expires: new Date(Date.now() + 59 * 60_000) });
    const reply = await service.forgotPassword({ email: 'a@b.c' });
    expect(reply.message).toContain('If an account with that email exists');
    expect(email.sendPasswordResetEmail).not.toHaveBeenCalled();
    expect(prisma.user.update).not.toHaveBeenCalled();
  });
});
