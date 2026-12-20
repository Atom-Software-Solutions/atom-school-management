import { ActivityService } from './activity.service';

describe('signing sessions out', () => {
  const setup = (session: any) => {
    const prisma: any = { session: { findUnique: jest.fn().mockResolvedValue(session), update: jest.fn() } };
    return { service: new ActivityService(prisma), prisma };
  };
  const user = { first_name: 'Ann', last_name: 'Kato' };

  it('signs an active session out, marked as ended by an admin', async () => {
    const { service, prisma } = setup({ id: 's1', kind: 'ACCESS', is_active: true, revoked_at: null, user_id: 'u1', user });
    await expect(service.revokeSession('s1')).resolves.toEqual({ signedOut: 1 });
    expect(prisma.session.update.mock.calls[0][0].data).toMatchObject({ is_active: false, ended_reason: 'REVOKED' });
  });

  it('refuses a session that has already ended, or a refresh token', async () => {
    await expect(
      setup({ id: 's1', kind: 'ACCESS', is_active: false, revoked_at: new Date(), user_id: 'u1', user }).service.revokeSession('s1'),
    ).rejects.toThrow(/already ended/);
    await expect(setup({ id: 's1', kind: 'REFRESH', is_active: true, revoked_at: null, user_id: 'u1', user }).service.revokeSession('s1')).rejects.toThrow(
      /not found/,
    );
  });
});
