import { ConflictException } from '@nestjs/common';
import { UsersService } from './users.service';

function setup(existing: any) {
  const tx: any = {
    user: { update: jest.fn() },
    schoolAdmin: { create: jest.fn() },
    school: { findUnique: jest.fn().mockResolvedValue({ name: 'Kisaasi College' }) },
  };
  const prisma: any = {
    user: {
      findUnique: jest.fn().mockResolvedValue(existing),
      findFirst: jest.fn().mockResolvedValue({ id: existing?.id, email: existing?.email, role: existing?.role }),
      update: jest.fn().mockResolvedValue({}),
    },
    school: { findUnique: jest.fn().mockResolvedValue({ name: 'Kisaasi College' }) },
    schoolAdmin: {
      findUnique: jest.fn((args) =>
        // creator is an admin of school-1; the existing user isn't a member yet
        Promise.resolve(args.where.school_id_user_id.user_id === 'admin-1' ? { id: 'm' } : null),
      ),
      findFirst: jest.fn().mockResolvedValue({ id: 'm', role: 'BURSAR' }),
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

describe('adding an existing account to a school', () => {
  it('links the account with the role chosen for this school', async () => {
    const { service, tx, email, lifecycle } = setup(ann()); // a teacher elsewhere
    const result = await service.create(dto('BURSAR'), 'school-1', 'admin-1', 'SCHOOL_ADMIN');

    expect(tx.schoolAdmin.create).toHaveBeenCalledWith({
      data: { school_id: 'school-1', user_id: 'u1', role: 'BURSAR', is_super_admin: false },
    });
    expect(tx.user.update).not.toHaveBeenCalled(); // their other schools keep their roles
    expect(lifecycle.logAddedToSchool).toHaveBeenCalledWith(tx, 'u1', 'school-1', 'admin-1');
    expect(email.sendEmail.mock.calls[0][0].text).toContain('as bursar');
    expect(result).toMatchObject({ linked_existing: true, role: 'BURSAR' });
  });

  it('sends a set-password invite (not "use your existing password") to someone who never set one', async () => {
    const { service, email } = setup(ann({ password_set_at: null }));
    const result = await service.create(dto('TEACHER'), 'school-1', 'admin-1', 'SCHOOL_ADMIN');

    expect(email.sendSetPasswordEmail).toHaveBeenCalled();
    expect(email.sendEmail).not.toHaveBeenCalled();
    expect(result).toMatchObject({ linked_existing: true, set_password_email_sent: true });
  });

  it("refuses accounts that aren't staff (e.g. a parent)", async () => {
    const { service } = setup(ann({ role: 'PARENT' }));
    await expect(service.create(dto('TEACHER'), 'school-1', 'admin-1', 'SCHOOL_ADMIN')).rejects.toThrow(
      'User with this email already exists',
    );
  });

  it('still refuses a deleted account', async () => {
    const { service } = setup(ann({ deleted_at: new Date() }));
    await expect(service.create(dto('TEACHER'), 'school-1', 'admin-1', 'SCHOOL_ADMIN')).rejects.toThrow(
      new ConflictException('This email belongs to a deleted account. Contact support to restore it.'),
    );
  });
});
