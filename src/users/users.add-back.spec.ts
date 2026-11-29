import { ConflictException } from '@nestjs/common';
import { UsersService } from './users.service';

function setup(existing: any, otherSchools: { school: { name: string } }[] = []) {
  const tx: any = {
    user: { update: jest.fn() },
    schoolAdmin: { create: jest.fn() },
    school: { findUnique: jest.fn().mockResolvedValue({ name: 'Kisaasi College' }) },
  };
  const prisma: any = {
    user: {
      findUnique: jest.fn().mockResolvedValue(existing),
      findFirst: jest.fn().mockResolvedValue({ id: existing?.id, email: existing?.email }),
      update: jest.fn().mockResolvedValue({}),
    },
    school: { findUnique: jest.fn().mockResolvedValue({ name: 'Kisaasi College' }) },
    schoolAdmin: {
      findUnique: jest.fn((args) =>
        // creator is an admin of school-1; the existing user isn't a member yet
        Promise.resolve(args.where.school_id_user_id.user_id === 'admin-1' ? { id: 'm' } : null),
      ),
      findFirst: jest.fn().mockResolvedValue({ id: 'm' }),
      findMany: jest.fn().mockResolvedValue(otherSchools),
    },
    $transaction: jest.fn((fn) => fn(tx)),
  };
  const email: any = { sendEmail: jest.fn().mockResolvedValue(undefined), sendSetPasswordEmail: jest.fn() };
  const lifecycle: any = { logAddedToSchool: jest.fn() };
  return { service: new UsersService(prisma, email, lifecycle), tx, email, lifecycle };
}

const dto = (role: string) =>
  ({ email: 'ann@x.com', password: 'p', firstName: 'Ann', lastName: 'B', role }) as any;
const ann = (extra: any = {}) => ({
  id: 'u1', email: 'ann@x.com', first_name: 'Ann', role: 'TEACHER', password_set_at: new Date('2026-01-01'), ...extra,
});

describe('adding back an existing staff account', () => {
  it('links the existing account to the school and emails them', async () => {
    const { service, tx, email, lifecycle } = setup(ann());
    const result = await service.create(dto('TEACHER'), 'school-1', 'admin-1', 'SCHOOL_ADMIN');

    expect(tx.schoolAdmin.create).toHaveBeenCalledWith({
      data: { school_id: 'school-1', user_id: 'u1', is_super_admin: false },
    });
    expect(tx.user.update).not.toHaveBeenCalled(); // same role: account unchanged
    expect(lifecycle.logAddedToSchool).toHaveBeenCalledWith(tx, 'u1', 'school-1', 'admin-1');
    expect(email.sendEmail.mock.calls[0][0].subject).toContain('Kisaasi College');
    expect(result).toMatchObject({ linked_existing: true });
  });

  it('changes the role when the person is in no other school', async () => {
    const { service, tx } = setup(ann());
    const result = await service.create(dto('BURSAR'), 'school-1', 'admin-1', 'SCHOOL_ADMIN');

    expect(tx.user.update).toHaveBeenCalledWith({ where: { id: 'u1' }, data: { role: 'BURSAR' } });
    expect(tx.schoolAdmin.create).toHaveBeenCalled();
    expect(result).toMatchObject({ linked_existing: true, role_changed: true });
  });

  it('refuses a different role while they are a member of another school, naming it', async () => {
    const { service, tx } = setup(ann(), [{ school: { name: 'Ntinda Primary' } }]);
    await expect(service.create(dto('BURSAR'), 'school-1', 'admin-1', 'SCHOOL_ADMIN')).rejects.toThrow(
      /teacher at Ntinda Primary/,
    );
    expect(tx.schoolAdmin.create).not.toHaveBeenCalled();
  });

  it('sends a set-password invite (not "use your existing password") to someone who never set one', async () => {
    const { service, email } = setup(ann({ password_set_at: null }));
    const result = await service.create(dto('TEACHER'), 'school-1', 'admin-1', 'SCHOOL_ADMIN');

    expect(email.sendSetPasswordEmail).toHaveBeenCalled();
    expect(email.sendEmail).not.toHaveBeenCalled();
    expect(result).toMatchObject({ linked_existing: true, set_password_email_sent: true });
  });

  it('still refuses a deleted account', async () => {
    const { service } = setup(ann({ deleted_at: new Date() }));
    await expect(service.create(dto('TEACHER'), 'school-1', 'admin-1', 'SCHOOL_ADMIN')).rejects.toThrow(
      new ConflictException('This email belongs to a deleted account. Contact support to restore it.'),
    );
  });
});
