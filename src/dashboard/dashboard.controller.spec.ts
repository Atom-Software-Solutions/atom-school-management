import { ForbiddenException } from '@nestjs/common';
import { BillingAccessService } from '../billing/billing-access.service';
import { DashboardController } from './dashboard.controller';
import { DashboardService } from './dashboard.service';

describe('DashboardController tenant check', () => {
  const adminOf = new Set(['A:user-a']);
  const prisma = {
    schoolAdmin: {
      findUnique: jest.fn(async ({ where }) => {
        const { school_id, user_id } = where.school_id_user_id;
        return adminOf.has(`${school_id}:${user_id}`) ? { school_id } : null;
      }),
    },
  };
  const service = { getSummary: jest.fn(async (id: string) => ({ school: id })) };
  const controller = new DashboardController(
    service as unknown as DashboardService,
    new BillingAccessService(prisma as any),
  );
  const req = (id: string, role = 'SCHOOL_ADMIN') => ({ user: { id, role } });

  beforeEach(() => service.getSummary.mockClear());

  it('allows an admin of the school', async () => {
    await expect(controller.summary('A', undefined as any, undefined as any, req('user-a'))).resolves.toEqual({ school: 'A' });
  });

  it('rejects an admin of another school without loading data', async () => {
    await expect(controller.summary('B', undefined as any, undefined as any, req('user-a'))).rejects.toBeInstanceOf(ForbiddenException);
    expect(service.getSummary).not.toHaveBeenCalled();
  });

  it('rejects a request with no user', async () => {
    await expect(controller.summary('A', undefined as any, undefined as any, {})).rejects.toBeInstanceOf(ForbiddenException);
  });
});
