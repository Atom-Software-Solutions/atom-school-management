import { PromotionsService } from './promotions.service';

const year = (id: string, start: string) => ({ id, school_id: 'sch', name: id, start_date: new Date(start), end_date: new Date(start.replace('-01-', '-12-')) });
const classes = [
  { id: 'S4', name: 'Senior 4', ordinal: 4, level: 'O-Level', is_archived: false },
  { id: 'S5', name: 'Senior 5', ordinal: 5, level: 'A-Level', is_archived: false },
];

const setup = () => {
  const prisma: any = {
    academicYear: { findUnique: jest.fn(async ({ where }) => (where.id === 'y26' ? year('y26', '2026-01-01') : year('y27', '2027-01-01'))) },
    classroomDefinition: { findMany: jest.fn().mockResolvedValue(classes) },
    studentEnrollment: {
      findMany: jest.fn().mockResolvedValue([
        { id: 'e1', student: { id: 'st1', first_name: 'Ann', last_name: 'Kato' } },
        { id: 'e2', student: { id: 'st2', first_name: 'Ben', last_name: 'Okello' } },
      ]),
    },
  };
  const students: any = {
    verifyAdminOfSchool: jest.fn(),
    completeEnrollment: jest.fn().mockResolvedValue({}),
    retainStudent: jest.fn().mockResolvedValue({}),
    promoteStudentWithOrdinalCheck: jest.fn(),
  };
  return { service: new PromotionsService(prisma, students), students };
};

describe('year-end promotion of Senior 4 (end of O-Level)', () => {
  it('completes the class; a repeater is retained; promoting is refused for that student only', async () => {
    const { service, students } = setup();
    const r = await service.apply('sch', 'admin', {
      fromYearId: 'y26',
      fromDefinitionId: 'S4',
      toYearId: 'y27',
      actionDate: '2026-12-15T00:00:00Z',
      decisions: [
        { studentId: 'st1', action: 'COMPLETE' },
        { studentId: 'st2', action: 'RETAIN' },
        { studentId: 'st2', action: 'PROMOTE' },
      ],
    });
    expect(students.completeEnrollment).toHaveBeenCalledWith('st1', 'admin', 'sch', expect.objectContaining({ fromEnrollmentId: 'e1' }));
    expect(students.retainStudent).toHaveBeenCalledWith('st2', 'admin', 'sch', expect.objectContaining({ toYearId: 'y27', toDefinitionId: 'S4' }));
    expect(students.promoteStudentWithOrdinalCheck).not.toHaveBeenCalled();
    expect(r.done).toBe(2);
    expect(r.results[2]).toMatchObject({ ok: false, message: expect.stringMatching(/last class of its level/) });
  });

  it('a class where everyone completes needs no new year', async () => {
    const { service } = setup();
    const r = await service.apply('sch', 'admin', { fromYearId: 'y26', fromDefinitionId: 'S4', actionDate: '2026-12-15T00:00:00Z', decisions: [{ studentId: 'st1', action: 'COMPLETE' }] });
    expect(r.done).toBe(1);
  });

  it('promoting or retaining needs a later year', async () => {
    const { service } = setup();
    await expect(
      service.apply('sch', 'admin', { fromYearId: 'y26', fromDefinitionId: 'S4', actionDate: '2026-12-15T00:00:00Z', decisions: [{ studentId: 'st2', action: 'RETAIN' }] }),
    ).rejects.toThrow(/Choose the academic year/);
  });
});
