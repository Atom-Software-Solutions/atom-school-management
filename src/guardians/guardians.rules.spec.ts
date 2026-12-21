import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { AddGuardianToStudentDto, UpdateGuardianDto } from './dto/guardian.dto';
import { GuardiansService } from './guardians.service';

describe('adding a guardian: contact details', () => {
  const check = (body: Record<string, unknown>) => {
    const dto = plainToInstance(AddGuardianToStudentDto, { firstName: 'Ann', lastName: 'Kato', ...body });
    return { dto, errors: validateSync(dto).flatMap((e) => Object.values(e.constraints ?? {})) };
  };

  it('email is optional; a blank email box counts as none', () => {
    expect(check({ phone: '0701234567' }).errors).toEqual([]);
    const { dto, errors } = check({ phone: '0701234567', email: '  ' });
    expect(errors).toEqual([]);
    expect(dto.email).toBeUndefined();
  });

  it('phones are stored as +256..., however they are typed', () => {
    const { dto, errors } = check({ phone: '+256 701-234 567' });
    expect(errors).toEqual([]);
    expect(dto.phone).toBe('+256701234567');
    expect(check({ phone: '0701 234567' }).dto.phone).toBe('+256701234567');
    expect(check({ phone: '12345' }).errors[0]).toMatch(/like 0701234567/);
    expect(check({ email: 'not-an-email' }).errors[0]).toMatch(/valid email/);
  });
});

describe('GuardiansService: primary contact and removal', () => {
  const setup = (links: { id: string; is_primary: boolean; created_at: Date }[] = []) => {
    const tx = {
      guardian: { create: jest.fn().mockResolvedValue({ id: 'g-new' }) },
      studentGuardian: {
        count: jest.fn(async () => links.filter((l) => l.is_primary).length),
        updateMany: jest.fn(),
        create: jest.fn(),
        delete: jest.fn(),
        findFirst: jest.fn(async () => [...links].sort((a, b) => +a.created_at - +b.created_at)[0] ?? null),
        update: jest.fn(),
      },
    };
    const prisma: any = {
      student: { findUnique: jest.fn().mockResolvedValue({ id: 's1', school_id: 'sch', deleted_at: null }) },
      studentGuardian: { findUnique: jest.fn() },
      $transaction: (fn: (t: typeof tx) => unknown) => fn(tx),
    };
    const service = new GuardiansService(prisma);
    jest.spyOn(service as any, 'assertIsAdminOfSchool').mockResolvedValue(undefined);
    return { service, prisma, tx };
  };
  const base = { firstName: 'Ann', lastName: 'Kato', relation: 'Mother' };

  it('needs a phone or an email', async () => {
    await expect(setup().service.addGuardianToStudent('s1', 'admin', base)).rejects.toThrow(/phone number or an email/);
  });

  it("a student's first guardian becomes the primary contact; later ones don't", async () => {
    const first = setup();
    await first.service.addGuardianToStudent('s1', 'admin', { ...base, phone: '0701234567' });
    expect(first.tx.studentGuardian.create.mock.calls[0][0].data.is_primary).toBe(true);

    const second = setup([{ id: 'l1', is_primary: true, created_at: new Date('2026-01-01') }]);
    await second.service.addGuardianToStudent('s1', 'admin', { ...base, phone: '0701234567' });
    expect(second.tx.studentGuardian.create.mock.calls[0][0].data.is_primary).toBe(false);
  });

  it('removing the primary hands it to the longest-linked remaining guardian', async () => {
    const { service, prisma, tx } = setup([
      { id: 'newer', is_primary: false, created_at: new Date('2026-05-01') },
      { id: 'older', is_primary: false, created_at: new Date('2026-02-01') },
    ]);
    prisma.studentGuardian.findUnique.mockResolvedValue({ id: 'gone', is_primary: true });
    await service.removeFromStudent('s1', 'g1', 'admin');
    expect(tx.studentGuardian.delete).toHaveBeenCalled();
    expect(tx.studentGuardian.update).toHaveBeenCalledWith({ where: { id: 'older' }, data: { is_primary: true } });
  });

  it('an edit can clear the email, but not leave the guardian unreachable', async () => {
    const prisma: any = {
      guardian: { findUnique: jest.fn().mockResolvedValue({ id: 'g1', school_id: 'sch', email: 'a@b.co', phone: '0701234567' }), update: jest.fn() },
    };
    const service = new GuardiansService(prisma);
    jest.spyOn(service as any, 'assertIsAdminOfSchool').mockResolvedValue(undefined);
    await service.update('g1', { email: null }, 'admin');
    expect(prisma.guardian.update.mock.calls[0][0].data).toMatchObject({ email: null, phone: '0701234567' });
    await expect(service.update('g1', { email: null, phone: null }, 'admin')).rejects.toThrow(/Keep a phone number/);
  });
});

describe("changing a guardian's relation", () => {
  const setup = (link: unknown) => {
    const prisma: any = {
      student: { findUnique: jest.fn().mockResolvedValue({ id: 's1', school_id: 'sch', deleted_at: null }) },
      studentGuardian: { findUnique: jest.fn().mockResolvedValue(link), update: jest.fn(async ({ data }) => data) },
    };
    const service = new GuardiansService(prisma);
    jest.spyOn(service as any, 'assertIsAdminOfSchool').mockResolvedValue(undefined);
    return { service, prisma };
  };

  it('updates the relation for this student only', async () => {
    const { service, prisma } = setup({ id: 'l1' });
    await service.updateRelation('s1', 'g1', ' Father ', 'admin');
    expect(prisma.studentGuardian.update).toHaveBeenCalledWith({
      where: { student_id_guardian_id: { student_id: 's1', guardian_id: 'g1' } },
      data: { relation: 'Father' },
    });
  });

  it('refuses a blank relation or a guardian not linked to the student', async () => {
    await expect(setup({ id: 'l1' }).service.updateRelation('s1', 'g1', ' ', 'admin')).rejects.toThrow(/Choose a relation/);
    await expect(setup(null).service.updateRelation('s1', 'g9', 'Mother', 'admin')).rejects.toThrow(/not linked/);
  });

  it('PATCH smsOptOut turns SMS off (with the time) and back on', async () => {
    const make = (sms_opt_out: boolean) => {
      const prisma: any = {
        schoolAdmin: { findUnique: jest.fn().mockResolvedValue({}) },
        guardian: {
          findUnique: jest.fn().mockResolvedValue({ id: 'g1', school_id: 'sch', email: null, phone: '+256701234567', sms_opt_out }),
          update: jest.fn(),
        },
      };
      return { prisma, service: new GuardiansService(prisma) };
    };
    const off = make(false);
    await off.service.update('g1', { smsOptOut: true }, 'admin');
    expect(off.prisma.guardian.update.mock.calls[0][0].data).toMatchObject({ sms_opt_out: true, sms_opt_out_at: expect.any(Date) });
    const on = make(true);
    await on.service.update('g1', { smsOptOut: false }, 'admin');
    expect(on.prisma.guardian.update.mock.calls[0][0].data).toMatchObject({ sms_opt_out: false, sms_opt_out_at: null });
    const same = make(true);
    await same.service.update('g1', { smsOptOut: true }, 'admin');
    expect(same.prisma.guardian.update.mock.calls[0][0].data).not.toHaveProperty('sms_opt_out');
  });
});

describe('editing a guardian: blank contact fields', () => {
  const dto = (body: object) => plainToInstance(UpdateGuardianDto, body);
  it('turns a blank email or phone into a removal (null)', () => {
    const d = dto({ email: '  ', phone: '' });
    expect(validateSync(d)).toEqual([]);
    expect(d.email).toBeNull();
    expect(d.phone).toBeNull();
  });
  it('leaves fields that were not sent alone', () => {
    const d = dto({ firstName: 'Ann' });
    expect(d.email).toBeUndefined();
    expect(d.phone).toBeUndefined();
  });
  it('still checks a real value', () => {
    expect(validateSync(dto({ email: 'nope' })).map((e) => e.property)).toEqual(['email']);
    expect(dto({ phone: '0701 234 567' }).phone).toBe('+256701234567');
  });
});
