import { BadRequestException, ConflictException, ForbiddenException } from '@nestjs/common';
import { AccountLifecycleService } from './account-lifecycle.service';

const ADMIN = { id: 'admin-1', role: 'SCHOOL_ADMIN' };
const SUPPORT = { id: 'super-1', role: 'SUPER_ADMIN' };

function setup() {
  const tx: any = {
    schoolAdmin: {
      findUnique: jest.fn(),
      findMany: jest.fn().mockResolvedValue([{ user_id: 'admin-1' }]),
      delete: jest.fn(),
      deleteMany: jest.fn(),
    },
    session: { updateMany: jest.fn(), deleteMany: jest.fn() },
    user: { update: jest.fn() },
    school: { update: jest.fn() },
    chatConversation: { deleteMany: jest.fn() },
    accountLifecycleEvent: { create: jest.fn() },
    $queryRaw: jest.fn(),
  };
  const prisma: any = {
    ...tx,
    user: { ...tx.user, findFirst: jest.fn(), findUnique: jest.fn(), findMany: jest.fn().mockResolvedValue([]) },
    school: { ...tx.school, findFirst: jest.fn(), findUnique: jest.fn(), findMany: jest.fn().mockResolvedValue([]) },
    chatConversation: { deleteMany: jest.fn().mockResolvedValue({ count: 0 }) },
    session: { ...tx.session, deleteMany: jest.fn().mockResolvedValue({ count: 0 }) },
    auditEvent: { deleteMany: jest.fn().mockResolvedValue({ count: 0 }) },
    loginAttempt: { deleteMany: jest.fn().mockResolvedValue({ count: 0 }) },
    $transaction: jest.fn((fn) => fn(tx)),
  };
  const email: any = { sendPasswordResetEmail: jest.fn(), sendSetPasswordEmail: jest.fn(), sendEmail: jest.fn().mockResolvedValue(undefined) };
  return { service: new AccountLifecycleService(prisma, email), prisma, tx, email };
}

describe('removeFromSchool', () => {
  it('removes only the membership, ends sessions and logs it', async () => {
    const { service, tx } = setup();
    tx.schoolAdmin.findUnique
      .mockResolvedValueOnce({ id: 'm-admin' }) // actor membership
      .mockResolvedValueOnce({ id: 'm-teacher', role: 'TEACHER' }); // target membership

    await service.removeFromSchool(ADMIN, 'teacher-1', 'school-1');

    expect(tx.schoolAdmin.delete).toHaveBeenCalledWith({ where: { id: 'm-teacher' } });
    expect(tx.user.update).not.toHaveBeenCalled(); // account untouched
    expect(tx.session.updateMany).toHaveBeenCalled();
    expect(tx.accountLifecycleEvent.create.mock.calls[0][0].data).toMatchObject({
      action: 'REMOVED_FROM_SCHOOL',
      entity_id: 'teacher-1',
      school_id: 'school-1',
      actor_id: 'admin-1',
    });
  });

  it("refuses an admin who isn't a member of the school", async () => {
    const { service, tx } = setup();
    tx.schoolAdmin.findUnique.mockResolvedValueOnce(null);
    await expect(service.removeFromSchool(ADMIN, 'teacher-1', 'school-2')).rejects.toThrow(ForbiddenException);
  });

  it("refuses removing the school's last admin", async () => {
    const { service, tx } = setup();
    tx.schoolAdmin.findUnique.mockResolvedValueOnce({ id: 'm-admin-1', role: 'SCHOOL_ADMIN' });
    await expect(service.removeFromSchool(SUPPORT, 'admin-1', 'school-1')).rejects.toThrow(/last admin/);
    expect(tx.schoolAdmin.delete).not.toHaveBeenCalled();
  });
});

describe('changeRole', () => {
  it('changes the role at this school only and logs it', async () => {
    const { service, tx } = setup();
    tx.schoolAdmin.findUnique
      .mockResolvedValueOnce({ id: 'm-admin' }) // actor
      .mockResolvedValueOnce({ id: 'm-t', role: 'TEACHER' }); // target
    tx.schoolAdmin.update = jest.fn();

    await service.changeRole(ADMIN, 'teacher-1', 'school-1', 'BURSAR');

    expect(tx.schoolAdmin.update).toHaveBeenCalledWith({ where: { id: 'm-t' }, data: { role: 'BURSAR' } });
    expect(tx.user.update).not.toHaveBeenCalled(); // the account (and other schools) untouched
    expect(tx.accountLifecycleEvent.create.mock.calls[0][0].data).toMatchObject({
      action: 'ROLE_CHANGED',
      reason: 'TEACHER -> BURSAR',
      school_id: 'school-1',
    });
  });

  it("won't demote the school's last admin", async () => {
    const { service, tx } = setup();
    tx.schoolAdmin.findUnique.mockResolvedValueOnce({ id: 'm-admin' }).mockResolvedValueOnce({ id: 'm-a1', role: 'SCHOOL_ADMIN' });
    tx.schoolAdmin.findMany.mockResolvedValue([{ user_id: 'admin-2' }]); // only the target is admin
    tx.schoolAdmin.update = jest.fn();
    await expect(service.changeRole(ADMIN, 'admin-2', 'school-1', 'TEACHER')).rejects.toThrow(/last admin/);
    expect(tx.schoolAdmin.update).not.toHaveBeenCalled();
  });
});

describe('deleteUser / deleteSchool', () => {
  it('requires a reason', async () => {
    const { service } = setup();
    await expect(service.deleteUser(SUPPORT, 'u1', '  ')).rejects.toThrow(BadRequestException);
  });

  it('soft-deletes the user with who and why, and revokes sessions', async () => {
    const { service, prisma, tx } = setup();
    prisma.user.findFirst.mockResolvedValue({ id: 'u1' });
    await service.deleteUser(SUPPORT, 'u1', 'Left the school');
    expect(tx.user.update.mock.calls[0][0].data).toMatchObject({
      is_active: false,
      deleted_by: 'super-1',
      deletion_reason: 'Left the school',
    });
    expect(tx.session.updateMany).toHaveBeenCalled();
  });

  it("won't delete your own account", async () => {
    const { service } = setup();
    await expect(service.deleteUser(SUPPORT, 'super-1', 'x')).rejects.toThrow(ConflictException);
  });

  it('soft-deletes a school with who and why', async () => {
    const { service, prisma, tx } = setup();
    prisma.school.findFirst.mockResolvedValue({ id: 's1' });
    await service.deleteSchool(SUPPORT, 's1', 'Contract ended');
    expect(tx.school.update.mock.calls[0][0].data).toMatchObject({ is_active: false, deletion_reason: 'Contract ended' });
  });
});

describe('restoreUser', () => {
  const now = new Date('2026-12-01T00:00:00Z');

  it('restores within 6 months, resets the password and emails a set-password link', async () => {
    const { service, prisma, tx, email } = setup();
    prisma.user.findUnique.mockResolvedValue({
      id: 'u1',
      email: 'a@b.c',
      first_name: 'Ann',
      deleted_at: new Date('2026-09-01T00:00:00Z'),
    });
    await service.restoreUser(SUPPORT, 'u1', 'School asked', 1042, now);

    const data = tx.user.update.mock.calls[0][0].data;
    expect(data).toMatchObject({ deleted_at: null, is_active: true });
    expect(data.password_hash).toBeDefined(); // old password replaced
    expect(email.sendSetPasswordEmail).toHaveBeenCalledWith('a@b.c', 'Ann', data.password_reset_token, { reason: 'restored', expiresInHours: 72 });
    expect(data.password_set_at).toBeNull();
    expect(tx.accountLifecycleEvent.create.mock.calls[0][0].data).toMatchObject({ action: 'RESTORED', ticket_number: 1042 });
  });

  it('refuses after 6 months', async () => {
    const { service, prisma } = setup();
    prisma.user.findUnique.mockResolvedValue({ id: 'u1', email: 'a@b.c', deleted_at: new Date('2026-05-01T00:00:00Z') });
    await expect(service.restoreUser(SUPPORT, 'u1', 'x', undefined, now)).rejects.toThrow(/permanently closed/);
  });

  it('refuses a closed account even inside the window', async () => {
    const { service, prisma } = setup();
    prisma.user.findUnique.mockResolvedValue({
      id: 'u1',
      email: 'closed+u1@closed.invalid',
      deleted_at: new Date('2026-11-01T00:00:00Z'),
      closed_at: new Date(),
    });
    await expect(service.restoreUser(SUPPORT, 'u1', 'x', undefined, now)).rejects.toThrow(/permanently closed/);
  });

  it('refuses a closed school', async () => {
    const { service, prisma } = setup();
    prisma.school.findUnique.mockResolvedValue({ id: 's1', deleted_at: new Date('2026-11-01T00:00:00Z'), closed_at: new Date() });
    await expect(service.restoreSchool(SUPPORT, 's1', 'x', undefined, now)).rejects.toThrow(/permanently closed/);
  });
});

describe('runDailyCleanup', () => {
  const now = new Date('2026-12-01T00:00:00Z');

  it('closes users past 6 months without erasing their records', async () => {
    const { service, prisma, tx } = setup();
    prisma.user.findMany.mockResolvedValueOnce([{ id: 'old-user', email: 'ann@x.com' }]);

    const result = await service.runDailyCleanup(now);

    expect(prisma.user.findMany.mock.calls[0][0].where).toEqual({
      deleted_at: { lt: new Date('2026-06-01T00:00:00Z') },
      closed_at: null,
    });
    const data = tx.user.update.mock.calls[0][0].data;
    expect(data).toMatchObject({
      closed_at: now,
      closed_email: 'ann@x.com', // kept, not lost
      email: 'closed+old-user@closed.invalid', // frees the address
      is_active: false,
    });
    // names, phone and other records are left as they are
    expect(data).not.toHaveProperty('first_name');
    expect(data).not.toHaveProperty('phone');
    expect(tx.schoolAdmin.deleteMany).not.toHaveBeenCalled();
    expect(tx.accountLifecycleEvent.create.mock.calls[0][0].data).toMatchObject({ action: 'CLOSED', entity_id: 'old-user' });
    expect(result.usersClosed).toBe(1);
  });

  it('closes schools past 6 months and keeps them', async () => {
    const { service, prisma, tx } = setup();
    prisma.school.findMany.mockResolvedValueOnce([{ id: 'old-school' }]);

    const result = await service.runDailyCleanup(now);

    expect(tx.school.update).toHaveBeenCalledWith({
      where: { id: 'old-school' },
      data: { closed_at: now, is_active: false },
    });
    expect(result.schoolsClosed).toBe(1);
  });

  it('deletes chats with no activity for 12 months', async () => {
    const { service, prisma } = setup();
    prisma.chatConversation.deleteMany.mockResolvedValue({ count: 3 });
    const result = await service.runDailyCleanup(now);
    expect(prisma.chatConversation.deleteMany.mock.calls[0][0].where.updated_at).toEqual({
      lt: new Date('2025-12-01T00:00:00Z'),
    });
    expect(result.chatsDeleted).toBe(3);
  });

  it('deletes sign-in records (IP address, location) older than 90 days', async () => {
    const { service, prisma } = setup();
    prisma.session.deleteMany.mockResolvedValue({ count: 4 });
    const result = await service.runDailyCleanup(now);
    const cutoff = prisma.session.deleteMany.mock.calls[0][0].where.created_at.lt as Date;
    expect(Math.round((now.getTime() - cutoff.getTime()) / 86_400_000)).toBe(90);
    expect(result.signInsDeleted).toBe(4);
  });

  it('deletes audit entries older than 2 years', async () => {
    const { service, prisma } = setup();
    prisma.auditEvent.deleteMany.mockResolvedValue({ count: 2 });
    const result = await service.runDailyCleanup(now);
    expect(prisma.auditEvent.deleteMany.mock.calls[0][0].where.created_at.lt).toEqual(new Date('2024-12-01T00:00:00Z'));
    expect(result.auditEntriesDeleted).toBe(2);
  });
});
