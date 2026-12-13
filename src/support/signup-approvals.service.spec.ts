import { BadRequestException, NotFoundException } from '@nestjs/common';
import { canCreateSchool, SignupApprovalsService } from './signup-approvals.service';

const pendingUser = {
  id: 'u1',
  email: 'a@b.c',
  first_name: '<b>Eve</b>',
  last_name: 'X',
  phone: null,
  email_verified: true,
  created_at: new Date('2026-12-13T00:00:00Z'),
  approval_status: 'PENDING',
  approval_decided_at: null,
  approval_decided_by: null,
  approval_reason: null,
};

const make = (user: Record<string, unknown> | null = pendingUser, sendFails = false) => {
  const prisma = {
    user: {
      update: jest.fn().mockImplementation(({ data }) => Promise.resolve({ ...user, ...data })),
      findUnique: jest.fn().mockResolvedValue(user),
      findFirst: jest.fn().mockResolvedValue(user),
      findMany: jest.fn().mockResolvedValue(user ? [{ id: user.id }] : []),
      count: jest.fn().mockResolvedValue(3),
    },
  };
  const email = { sendEmail: sendFails ? jest.fn().mockRejectedValue(new Error('smtp')) : jest.fn().mockResolvedValue(undefined) };
  const config = { get: (k: string) => ({ SUPPORT_EMAIL: 'support@x.test', FRONTEND_URL: 'https://app.test/' })[k] };
  return { service: new SignupApprovalsService(prisma as any, email as any, config as any), prisma, email };
};

describe('canCreateSchool', () => {
  it('only allows approved accounts', () => {
    expect(canCreateSchool('APPROVED')).toBe(true);
    expect(canCreateSchool(undefined)).toBe(true); // older rows / admin-created accounts
    expect(canCreateSchool('PENDING')).toBe(false);
    expect(canCreateSchool('REJECTED')).toBe(false);
  });
});

describe('SignupApprovalsService', () => {
  it('marks a new sign-up pending and emails support with escaped details and no approve link', async () => {
    const { service, prisma, email } = make();
    await service.markPendingAndNotify('u1');
    expect(prisma.user.update).toHaveBeenCalledWith({ where: { id: 'u1' }, data: { approval_status: 'PENDING' } });
    const sent = email.sendEmail.mock.calls[0][0];
    expect(sent.to).toBe('support@x.test');
    expect(sent.html).toContain('&lt;b&gt;Eve&lt;/b&gt;');
    expect(sent.html).not.toContain('<b>Eve</b>');
    expect(sent.html).toContain('https://app.test/support/signups');
    // The only link is the review page; nothing approves from the email
    expect(sent.html.match(/<a /g)).toHaveLength(1);
    expect(sent.html).not.toMatch(/approve\?|decision=/i);
    expect(sent.html).toContain('2 other sign-ups are also waiting');
    expect(prisma.user.update).toHaveBeenLastCalledWith(
      expect.objectContaining({ data: { approval_notified_at: expect.any(Date) } }),
    );
  });

  it('a failed support email does not throw and leaves it for the retry job', async () => {
    const { service, prisma } = make(pendingUser, true);
    await expect(service.notifySupport('u1')).resolves.toBe(false);
    expect(prisma.user.update).not.toHaveBeenCalled();
  });

  it('retry job only re-sends for pending sign-ups not yet notified', async () => {
    const { service, prisma } = make();
    await expect(service.retryUnsentNotifications()).resolves.toBe(1);
    expect(prisma.user.findMany.mock.calls[0][0].where).toEqual({
      approval_status: 'PENDING',
      approval_notified_at: null,
      deleted_at: null,
    });
  });

  it('approve records who decided and emails the user', async () => {
    const { service, prisma, email } = make();
    const out = await service.decide('support-1', 'u1', 'APPROVE');
    expect(out.approval_status).toBe('APPROVED');
    expect(prisma.user.update.mock.calls[0][0].data).toMatchObject({
      approval_status: 'APPROVED',
      approval_decided_by: 'support-1',
      approval_reason: null,
    });
    expect(email.sendEmail.mock.calls[0][0].to).toBe('a@b.c');
  });

  it('reject keeps an escaped reason; a failed user email still saves the decision', async () => {
    const { service, prisma } = make(pendingUser, true);
    const out = await service.decide('support-1', 'u1', 'REJECT', '  <i>spam</i>  ');
    expect(out.approval_status).toBe('REJECTED');
    expect(prisma.user.update.mock.calls[0][0].data.approval_reason).toBe('<i>spam</i>');
  });

  it('refuses unknown users and repeat decisions', async () => {
    await expect(make(null).service.decide('s', 'nope', 'APPROVE')).rejects.toBeInstanceOf(NotFoundException);
    await expect(
      make({ ...pendingUser, approval_status: 'APPROVED' }).service.decide('s', 'u1', 'APPROVE'),
    ).rejects.toBeInstanceOf(BadRequestException);
  });
});
