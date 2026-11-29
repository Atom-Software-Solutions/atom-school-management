import { ForbiddenException } from '@nestjs/common';

// The PDF service imports .tsx components Jest isn't configured for; roles tests don't need it.
jest.mock('../academics/pdf-generation.service', () => ({ PdfGenerationService: class {} }));
import { Reflector } from '@nestjs/core';
import { UsersService } from './users.service';
import { RolesGuard } from '../auth/guards/roles.guard';
import { StudentsController } from '../students/students.controller';
import { InvoicesController } from '../billing/invoices.controller';
import { AssessmentsController } from '../academics/assessments.controller';
import { UsersController } from './users.controller';

function makeService() {
  const prisma: any = {
    user: {
      findUnique: jest.fn().mockResolvedValue(null),
      create: jest.fn().mockResolvedValue({ id: 'new-user', email: 'new@example.com', first_name: 'New' }),
      update: jest.fn().mockResolvedValue({}),
    },
    school: { findUnique: jest.fn().mockResolvedValue({ name: 'Test School' }) },
    schoolAdmin: {
      findUnique: jest.fn().mockResolvedValue({ id: 'membership' }),
      create: jest.fn().mockResolvedValue({}),
    },
  };
  const service = new UsersService(prisma, { sendSetPasswordEmail: jest.fn() } as any, { logAddedToSchool: jest.fn() } as any);
  return { service, prisma };
}

const dto = (role: any) => ({
  email: 'new@example.com',
  password: 'secret123',
  firstName: 'New',
  lastName: 'User',
  role,
  phone: undefined as any,
  schoolId: undefined as any,
});

describe('UsersService.create role rules', () => {
  it.each(['TEACHER', 'BURSAR', 'SCHOOL_ADMIN'])(
    'gives a %s a school membership',
    async (role) => {
      const { service, prisma } = makeService();
      await service.create(dto(role), 'school-1', 'admin-1', 'SCHOOL_ADMIN');
      expect(prisma.schoolAdmin.create).toHaveBeenCalledWith({
        data: { school_id: 'school-1', user_id: 'new-user', role, is_super_admin: false },
      });
    },
  );

  it('does not give a PARENT a staff membership', async () => {
    const { service, prisma } = makeService();
    await service.create(dto('PARENT'), 'school-1', 'admin-1', 'SCHOOL_ADMIN');
    expect(prisma.schoolAdmin.create).not.toHaveBeenCalled();
  });

  it('stops a school admin from creating a SUPER_ADMIN', async () => {
    const { service } = makeService();
    await expect(
      service.create(dto('SUPER_ADMIN'), 'school-1', 'admin-1', 'SCHOOL_ADMIN'),
    ).rejects.toThrow(ForbiddenException);
  });

  it('stops a non-member from creating users for a school', async () => {
    const { service, prisma } = makeService();
    prisma.schoolAdmin.findUnique.mockResolvedValue(null);
    await expect(
      service.create(dto('TEACHER'), 'school-2', 'admin-1', 'SCHOOL_ADMIN'),
    ).rejects.toThrow(ForbiddenException);
  });
});

describe('RolesGuard with TEACHER and BURSAR', () => {
  const guard = new RolesGuard(new Reflector());
  const can = (controller: any, method: string, role: string) => {
    const ctx: any = {
      getHandler: () => controller.prototype[method],
      getClass: () => controller,
      switchToHttp: () => ({ getRequest: () => ({ user: { role } }) }),
    };
    try {
      return guard.canActivate(ctx);
    } catch {
      return false;
    }
  };
  const methods = (c: any) => Object.getOwnPropertyNames(c.prototype);
  const pick = (c: any, re: RegExp) => methods(c).find((m) => re.test(m))!;

  it('lets all staff view students but only admins create them', () => {
    const list = pick(StudentsController, /^list$/);
    const create = pick(StudentsController, /^create$/);
    for (const role of ['SCHOOL_ADMIN', 'TEACHER', 'BURSAR']) {
      expect(can(StudentsController, list, role)).toBe(true);
    }
    expect(can(StudentsController, create, 'SCHOOL_ADMIN')).toBe(true);
    expect(can(StudentsController, create, 'TEACHER')).toBe(false);
    expect(can(StudentsController, create, 'BURSAR')).toBe(false);
  });

  it('lets bursars but not teachers use billing', () => {
    const m = methods(InvoicesController).find((x) => x !== 'constructor')!;
    expect(can(InvoicesController, m, 'BURSAR')).toBe(true);
    expect(can(InvoicesController, m, 'TEACHER')).toBe(false);
  });

  it('lets teachers but not bursars use assessments', () => {
    const m = methods(AssessmentsController).find((x) => x !== 'constructor')!;
    expect(can(AssessmentsController, m, 'TEACHER')).toBe(true);
    expect(can(AssessmentsController, m, 'BURSAR')).toBe(false);
  });

  it('keeps user management admin-only', () => {
    expect(can(UsersController, 'create', 'TEACHER')).toBe(false);
    expect(can(UsersController, 'remove', 'BURSAR')).toBe(false);
    expect(can(UsersController, 'create', 'SCHOOL_ADMIN')).toBe(true);
  });
});
