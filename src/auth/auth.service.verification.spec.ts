import { AuthService } from './auth.service';

/** Email verification: resend keeps earlier links working; clicking a link verifies. */
describe('AuthService email verification', () => {
  const make = (user: Record<string, unknown>) => {
    const users = { findOne: jest.fn().mockResolvedValue(user) };
    const prisma = { user: { update: jest.fn().mockResolvedValue({}), findUnique: jest.fn() } };
    const email = { sendVerificationEmail: jest.fn().mockResolvedValue(undefined) };
    const service = new AuthService(users as any, {} as any, prisma as any, email as any, {} as any, {} as any);
    return { service, prisma, email };
  };

  it('resend reuses the existing token so earlier emails still verify', async () => {
    const { service, prisma, email } = make({ id: 'u1', email: 'a@b.c', first_name: 'A', email_verified: false, verification_token: 'tok-1' });
    await service.resendVerificationEmail('u1');
    expect(prisma.user.update).not.toHaveBeenCalled();
    expect(email.sendVerificationEmail).toHaveBeenCalledWith('a@b.c', 'A', 'tok-1');
  });

  it('resend creates a token when the user has none', async () => {
    const { service, prisma, email } = make({ id: 'u1', email: 'a@b.c', first_name: 'A', email_verified: false, verification_token: null });
    await service.resendVerificationEmail('u1');
    const token = prisma.user.update.mock.calls[0][0].data.verification_token;
    expect(token).toEqual(expect.any(String));
    expect(email.sendVerificationEmail).toHaveBeenCalledWith('a@b.c', 'A', token);
  });

  it('a failed send is a 503 with a clear message, not a 500', async () => {
    const { service, email } = make({ id: 'u1', email: 'a@b.c', first_name: 'A', email_verified: false, verification_token: 't' });
    email.sendVerificationEmail.mockRejectedValue(new Error('EAUTH'));
    await expect(service.resendVerificationEmail('u1')).rejects.toMatchObject({ status: 503 });
  });

  it('clicking the link verifies the user and reports success', async () => {
    const { service, prisma } = make({});
    prisma.user.findUnique.mockResolvedValue({ id: 'u1', email_verified: false });
    await expect(service.verifyEmail('tok')).resolves.toEqual({ status: 'success' });
    expect(prisma.user.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ email_verified: true, verification_token: null }) }),
    );
  });
});
