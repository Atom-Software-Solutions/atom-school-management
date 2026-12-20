import { ForbiddenException } from '@nestjs/common';
import { SupportTicketsService, ticketVisibilityWhere } from './support-tickets.service';

describe('ticketVisibilityWhere', () => {
  it('support sees all, admins their school, others their own', () => {
    expect(ticketVisibilityWhere({ id: 'x', role: 'SUPER_ADMIN', schoolId: null })).toEqual({});
    expect(ticketVisibilityWhere({ id: 'a', role: 'SCHOOL_ADMIN', schoolId: 's1' })).toEqual({ school_id: 's1' });
    expect(ticketVisibilityWhere({ id: 't', role: 'TEACHER', schoolId: 's1' })).toEqual({ school_id: 's1', user_id: 't' });
    expect(() => ticketVisibilityWhere({ id: 't', role: 'TEACHER', schoolId: null })).toThrow(ForbiddenException);
  });
});

describe('SupportTicketsService', () => {
  const ticket = {
    id: 'k1',
    number: 7,
    subject: 'Help <b>',
    description: 'desc',
    category: 'BUG',
    source: 'CHAT',
    status: 'OPEN',
    created_at: new Date(),
    school: { name: 'Kira' },
    user: { first_name: 'Ann', last_name: 'B', email: 'ann@x.com', deleted_at: null },
    conversation: {
      messages: [
        { role: 'ASSISTANT', content: 'a' },
        { role: 'USER', content: 'q' },
      ],
    },
  };
  function setup(emailFails = false) {
    const prisma: any = {
      supportTicket: {
        create: jest.fn(async () => ({ id: 'k1', number: 7 })),
        findUnique: jest.fn(async () => ticket),
        update: jest.fn(async () => ({})),
        findMany: jest.fn(async () => [{ id: 'k1' }]),
        findFirst: jest.fn(async () => ticket),
      },
      ticketComment: { create: jest.fn() },
      $transaction: jest.fn(async (fn) => fn(prisma)),
    };
    const email: any = {
      sendEmail: jest.fn(async () => {
        if (emailFails) throw new Error('smtp down');
      }),
    };
    const service = new SupportTicketsService(prisma, email, { get: () => undefined } as any);
    return { service, prisma, email };
  }

  it('saves the ticket and emails support with the transcript', async () => {
    const { service, prisma, email } = setup();
    await service.create({ schoolId: 's1', userId: 'u1', subject: 'S', description: 'D' });
    const mail = email.sendEmail.mock.calls[0][0];
    expect(mail.to).toBe('info.atomsoftware@gmail.com');
    expect(mail.subject).toContain('#7');
    expect(mail.html).toContain('Help &lt;b&gt;');
    expect(mail.html.indexOf('q')).toBeLessThan(mail.html.lastIndexOf('<b>Atom:</b>'));
    expect(prisma.supportTicket.update).toHaveBeenCalledWith({ where: { id: 'k1' }, data: { emailed_at: expect.any(Date) } });
  });

  it('keeps the ticket when the email fails', async () => {
    const { service, prisma } = setup(true);
    await expect(service.create({ schoolId: 's1', userId: 'u1', subject: 'S', description: 'D' })).resolves.toMatchObject({
      number: 7,
    });
    expect(prisma.supportTicket.update).not.toHaveBeenCalled();
  });

  it('only support can update; the user is emailed for public replies only', async () => {
    const { service, email } = setup();
    await expect(service.update({ id: 'a', role: 'SCHOOL_ADMIN', schoolId: 's1' }, 'k1', { status: 'RESOLVED' })).rejects.toBeInstanceOf(ForbiddenException);
    await service.update({ id: 'sa', role: 'SUPER_ADMIN', schoolId: null }, 'k1', { reply: 'note', internal: true });
    expect(email.sendEmail).not.toHaveBeenCalled();
    await service.update({ id: 'sa', role: 'SUPER_ADMIN', schoolId: null }, 'k1', { reply: 'Fixed', status: 'RESOLVED' });
    expect(email.sendEmail.mock.calls[0][0].to).toBe('ann@x.com');
  });
});
