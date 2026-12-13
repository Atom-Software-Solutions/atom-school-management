import { JwtService } from '@nestjs/jwt';
import * as bcrypt from 'bcrypt';
import { AuthService } from './auth.service';

/** Changing a password signs out every other device and keeps this one signed in. */
describe('AuthService change password', () => {
  const jwt = new JwtService({ secret: 'test-secret-that-is-long-enough-for-checks' });

  const make = async () => {
    const user = { id: 'u1', email: 'a@b.c', role: 'SUPER_ADMIN', password_hash: await bcrypt.hash('OldPassword1', 4) };
    const prisma: any = {
      user: { findUnique: jest.fn().mockResolvedValue(user), update: jest.fn((a) => a) },
      session: {
        findUnique: jest.fn().mockResolvedValue({ ip_address: '1.2.3.4', user_agent: 'Chrome', location: 'Kampala' }),
        updateMany: jest.fn((a) => a),
        create: jest.fn().mockResolvedValue({}),
      },
      $transaction: jest.fn((ops) => Promise.resolve(ops)),
    };
    return { service: new AuthService({} as any, jwt, prisma, {} as any, {} as any, {} as any), prisma };
  };
  const dto = { currentPassword: 'OldPassword1', newPassword: 'NewPassword2' };

  it('revokes every session of the account in the same transaction as the new password', async () => {
    const { service, prisma } = await make();
    await service.changePassword('u1', dto as any, { jti: 'j1', authTime: new Date() });
    const [userUpdate, revoke] = prisma.$transaction.mock.calls[0][0];
    expect(userUpdate.data.password_hash).toEqual(expect.any(String));
    expect(revoke).toMatchObject({
      where: { user_id: 'u1', is_active: true },
      data: { is_active: false, ended_reason: 'PASSWORD_CHANGED' },
    });
  });

  it('returns a new pair for this device that keeps the original sign-in time', async () => {
    const { service, prisma } = await make();
    const signedIn = new Date(Date.now() - 3 * 60 * 60_000);
    const out = await service.changePassword('u1', dto as any, { jti: 'j1', authTime: signedIn });
    const access = jwt.decode(out.access_token) as any;
    expect(access.auth_time).toBe(Math.floor(signedIn.getTime() / 1000));
    expect((jwt.decode(out.refresh_token) as any).access_jti).toBe(access.jti);
    expect(prisma.session.create.mock.calls[0][0].data).toMatchObject({ ip_address: '1.2.3.4', user_agent: 'Chrome' });
  });

  it('changes nothing when the current password is wrong', async () => {
    const { service, prisma } = await make();
    await expect(service.changePassword('u1', { ...dto, currentPassword: 'Wrong' } as any)).rejects.toMatchObject({ status: 400 });
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('reads the session and sign-in time from the Bearer token', async () => {
    const { service } = await make();
    const token = jwt.sign({ sub: 'u1', jti: 'j9', auth_time: 1_700_000_000 });
    expect(service.currentSignIn(`Bearer ${token}`)).toEqual({ jti: 'j9', authTime: new Date(1_700_000_000_000) });
    expect(service.currentSignIn(undefined)).toEqual({});
  });
});
