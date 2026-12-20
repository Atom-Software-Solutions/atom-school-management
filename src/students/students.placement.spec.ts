import { StudentsService } from './students.service';

const y2026 = { id: 'y26', name: 'y26', school_id: 'sch', start_date: new Date('2026-01-01'), end_date: new Date('2026-12-31') };
const y2027 = { id: 'y27', name: 'y27', school_id: 'sch', start_date: new Date('2027-01-01'), end_date: new Date('2027-12-31') };
const s1 = { id: 'd1', school_id: 'sch', name: 'Senior 1', ordinal: 10 };
const s2 = { id: 'd2', school_id: 'sch', name: 'Senior 2', ordinal: 20 };
const s3 = { id: 'd3', school_id: 'sch', name: 'Senior 3', ordinal: 30 };

const setup = () => {
  const from = {
    id: 'e1',
    student_id: 'st1',
    classroom_definition_id: 'd1',
    start_date: new Date('2026-01-10'),
    end_date: null,
    academic_year: y2026,
    classroom_definition: s1,
  };
  const defs: Record<string, typeof s1> = { d1: s1, d2: s2, d3: s3 };
  const tx: any = {
    studentEnrollment: {
      findUnique: jest.fn().mockResolvedValue(from),
      findFirst: jest.fn().mockResolvedValue(null),
      update: jest.fn().mockResolvedValue({}),
      create: jest.fn(async ({ data }) => data),
    },
    academicYear: { findUnique: jest.fn(async ({ where }) => (where.id === 'y27' ? y2027 : y2026)) },
    classroomDefinition: { findUnique: jest.fn(async ({ where }) => defs[where.id]) },
    placementEvent: { create: jest.fn() },
  };
  const prisma: any = {
    ...tx,
    classroomDefinition: {
      findUnique: tx.classroomDefinition.findUnique,
      // next class by order, with gaps in the numbers
      findFirst: jest.fn(
        async ({ where }) =>
          Object.values(defs)
            .filter((d) => d.ordinal > where.ordinal.gt)
            .sort((a, b) => a.ordinal - b.ordinal)[0] ?? null,
      ),
      findMany: jest.fn(async () => []),
    },
    student: { update: jest.fn(async ({ data }) => data) },
    $transaction: (fn: (t: any) => unknown) => fn(tx),
  };
  const service = new StudentsService(prisma);
  jest.spyOn(service as any, 'findOwned').mockResolvedValue({ id: 'st1', school_id: 'sch' });
  return { service, tx, prisma };
};
const params = (toDefinitionId: string) => ({ fromEnrollmentId: 'e1', toYearId: 'y27', toDefinitionId, actionDate: new Date('2027-01-15') });

describe('promote and retain', () => {
  it('promotes to the next class by order even when order numbers have gaps; the new placement is active', async () => {
    const { service, tx } = setup();
    const r: any = await service.promoteStudentWithOrdinalCheck('st1', 'admin', 'sch', params('d2'));
    expect(r.promotedTo).toMatchObject({ classroom_definition_id: 'd2', academic_year_id: 'y27', status: 'active', type: 'promotion' });
    expect(tx.studentEnrollment.update).toHaveBeenCalledWith({ where: { id: 'e1' }, data: expect.objectContaining({ status: 'promoted' }) });
    // ...and who did it is recorded
    expect(tx.placementEvent.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ action: 'PROMOTE', from_class: 'Senior 1', from_year: 'y26', to_class: 'Senior 2', to_year: 'y27', actor_id: 'admin' }),
    });
  });

  it('refuses to skip a class, naming the right one', async () => {
    await expect(setup().service.promoteStudentWithOrdinalCheck('st1', 'admin', 'sch', params('d3'))).rejects.toThrow('promoted to Senior 2');
  });

  it('retaining repeats the same class in a later year (active); another class is refused', async () => {
    const { service } = setup();
    const r: any = await service.retainStudent('st1', 'admin', 'sch', params('d1'));
    expect(r.retainedTo).toMatchObject({ classroom_definition_id: 'd1', academic_year_id: 'y27', status: 'active', type: 'retention' });
    await expect(setup().service.retainStudent('st1', 'admin', 'sch', params('d2'))).rejects.toThrow(/repeats the same class/);
  });
});

describe('editing a student', () => {
  it('reads date of birth as day-month-year and stores blanks as none', async () => {
    const { service, prisma } = setup();
    await service.update('st1', 'admin', { dateOfBirth: '03-04-2012', email: '  ', phone: '', religion: '', address: ' Kira ' });
    const data = prisma.student.update.mock.calls[0][0].data;
    expect(data.date_of_birth.toISOString().slice(0, 10)).toBe('2012-04-03');
    expect(data).toMatchObject({ email: null, phone: null, religion: null, address: 'Kira' });
  });

  it('a date of birth cannot be cleared', async () => {
    await expect(setup().service.update('st1', 'admin', { dateOfBirth: '' })).rejects.toThrow(/valid date of birth/);
  });
});
