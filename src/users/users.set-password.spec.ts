import { UsersService } from './users.service';

function setup(target: any = null) {
  const prisma: any = {
    user: {
      findUnique: jest.fn((args) => Promise.resolve(args.where.email ? null : (target ?? { id: 'actor', role: 'SCHOOL_ADMIN' }))),
      create: jest.fn().mockResolvedValue({ id: 'new-user', email: 'ann@x.com', first_name: 'Ann' }),
      update: jest.fn().mockResolvedValue({}),
    },
    schoolAdmin: {
      findUnique: jest.fn().mockResolvedValue({ id: 'm' }),
      findFirst: jest.fn().mockResolvedValue({ id: 'm' }),
      create: jest.fn().mockResolvedValue({}),
    },
    school: { findUnique: jest.fn().mockResolvedValue({ name: 'Kisaasi College' }) },
  };
  const email: any = { sendSetPasswordEmail: jest.fn(), sendPasswordResetEmail: jest.fn() };
  return { service: new UsersService(prisma, email, { logAddedToSchool: jest.fn() } as any), prisma, email };
}

const dto = { email: 'ann@x.com', password: 'tmp', firstName: 'Ann', lastName: 'B', role: 'TEACHER' } as any;

describe('first email to a new account', () => {
  it('sends "set your password" (not a reset) when an admin creates the account', async () => {
    const { service, prisma, email } = setup();
    const result = await service.create(dto, 'school-1', 'admin-1', 'SCHOOL_ADMIN');

    expect(prisma.user.create.mock.calls[0][0].data.password_set_at).toBeNull();
    expect(email.sendPasswordResetEmail).not.toHaveBeenCalled();
    const [to, name, token, opts] = email.sendSetPasswordEmail.mock.calls[0];
    expect([to, name, opts]).toEqual(['ann@x.com', 'Ann', { schoolName: 'Kisaasi College', expiresInHours: 72 }]);
    expect(prisma.user.update.mock.calls[0][0].data.password_reset_token).toBe(token);
    expect(result).toMatchObject({ set_password_email_sent: true });
  });

  it('marks self-registered users as having set their password and sends no invite', async () => {
    const { service, prisma, email } = setup();
    await service.create({ ...dto, role: 'SCHOOL_ADMIN' });
    expect(prisma.user.create.mock.calls[0][0].data.password_set_at).toBeInstanceOf(Date);
    expect(email.sendSetPasswordEmail).not.toHaveBeenCalled();
  });

  it('resends the set-password invite (not a reset) to someone who never set a password', async () => {
    const { service, email } = setup({ id: 'u1', email: 'ann@x.com', first_name: 'Ann', role: 'TEACHER', password_set_at: null });
    const res = await service.resetUserPassword('u1', undefined, 'admin-1', 'school-1');
    expect(email.sendSetPasswordEmail).toHaveBeenCalled();
    expect(email.sendPasswordResetEmail).not.toHaveBeenCalled();
    expect(res.message).toMatch(/set their password/);
  });
});
