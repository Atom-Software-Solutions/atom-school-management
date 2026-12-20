import { PromotionsService } from './promotions.service';

const year = (id: string, start: string) => ({
  id,
  school_id: 'sch',
  name: id,
  start_date: new Date(start),
  end_date: new Date(start.replace('-01-', '-12-')),
});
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
  it('completes the class; promoting is refused for that student only', async () => {
    const { service, students } = setup();
    const r = await service.apply('sch', 'admin', {
      fromYearId: 'y26',
      fromDefinitionId: 'S4',
      toYearId: 'y27',
      actionDate: '2027-01-15T00:00:00Z',
      decisions: [
        { studentId: 'st1', action: 'COMPLETE' },
        { studentId: 'st2', action: 'PROMOTE' },
      ],
    });
    expect(students.completeEnrollment).toHaveBeenCalledWith('st1', 'admin', 'sch', expect.objectContaining({ fromEnrollmentId: 'e1' }));
    expect(students.promoteStudentWithOrdinalCheck).not.toHaveBeenCalled();
    expect(r.done).toBe(1);
    expect(r.results[1]).toMatchObject({ ok: false, message: expect.stringMatching(/last class of its level/) });
  });

  it('a class where everyone completes needs no new year', async () => {
    const { service } = setup();
    const r = await service.apply('sch', 'admin', {
      fromYearId: 'y26',
      fromDefinitionId: 'S4',
      actionDate: '2026-12-15T00:00:00Z',
      decisions: [{ studentId: 'st1', action: 'COMPLETE' }],
    });
    expect(r.done).toBe(1);
  });

  it('promoting or retaining needs a later year', async () => {
    const { service } = setup();
    await expect(
      service.apply('sch', 'admin', {
        fromYearId: 'y26',
        fromDefinitionId: 'S4',
        actionDate: '2026-12-15T00:00:00Z',
        decisions: [{ studentId: 'st2', action: 'RETAIN' }],
      }),
    ).rejects.toThrow(/Choose the academic year/);
  });
});

describe('safety: dates, batches and undo', () => {
  it('a date outside the new year is refused once, before anyone is moved', async () => {
    const { service, students } = setup();
    await expect(
      service.apply('sch', 'admin', {
        fromYearId: 'y26',
        fromDefinitionId: 'S4',
        toYearId: 'y27',
        actionDate: '2026-12-15T00:00:00Z',
        decisions: [{ studentId: 'st2', action: 'RETAIN' }],
      }),
    ).rejects.toThrow(/must be within y27/);
    expect(students.retainStudent).not.toHaveBeenCalled();
  });

  it('a whole class is processed (in batches), each student once, with the ids needed to undo', async () => {
    const { service, students } = setup();
    const many = Array.from({ length: 20 }, (_, i) => ({ id: `e${i}`, student: { id: `st${i}`, first_name: 'S', last_name: String(i) } }));
    (service as any).prisma.studentEnrollment.findMany.mockResolvedValue(many);
    students.retainStudent.mockImplementation(async (id: string) => ({ retainedTo: { id: `new-${id}` } }));
    const decisions = many.map((m) => ({ studentId: m.student.id, action: 'RETAIN' as const }));
    const r = await service.apply('sch', 'admin', {
      fromYearId: 'y26',
      fromDefinitionId: 'S4',
      toYearId: 'y27',
      actionDate: '2027-01-15T00:00:00Z',
      decisions: [...decisions, decisions[0]],
    });
    expect(r.done).toBe(20);
    expect(students.retainStudent).toHaveBeenCalledTimes(20);
    expect(r.results[3]).toMatchObject({ fromEnrollmentId: 'e3', toEnrollmentId: 'new-st3' });
  });

  const undoSetup = (from: Record<string, unknown>, to: Record<string, unknown> | null, clash: unknown = null) => {
    const tx = { studentEnrollment: { delete: jest.fn(), update: jest.fn() }, placementEvent: { updateMany: jest.fn() } };
    const prisma: any = {
      studentEnrollment: {
        findUnique: jest.fn(async ({ where }) =>
          where.id === 'old'
            ? { id: 'old', student_id: 'st1', academic_year_id: 'y26', student: { school_id: 'sch', first_name: 'Ann', last_name: 'Kato' }, ...from }
            : to,
        ),
        findFirst: jest.fn().mockResolvedValue(clash),
      },
      $transaction: (fn: (t: typeof tx) => unknown) => fn(tx),
    };
    return { service: new PromotionsService(prisma, { verifyAdminOfSchool: jest.fn() } as any), tx };
  };
  const now = new Date('2027-01-15T12:00:00Z');
  const closed = { status: 'promoted', end_date: new Date('2027-01-15'), updated_at: new Date('2027-01-15T10:00:00Z') };

  it('undo removes the new placement and reopens the old one', async () => {
    const { service, tx } = undoSetup(closed, { id: 'new', student_id: 'st1', end_date: null });
    const r = await service.undo('sch', 'admin', [{ fromEnrollmentId: 'old', toEnrollmentId: 'new' }], now);
    expect(r.undone).toBe(1);
    expect(tx.studentEnrollment.delete).toHaveBeenCalledWith({ where: { id: 'new' } });
    expect(tx.studentEnrollment.update).toHaveBeenCalledWith({ where: { id: 'old' }, data: { status: 'active', end_date: null } });
    expect(tx.placementEvent.updateMany).toHaveBeenCalledWith({
      where: { from_enrollment_id: 'old', undone_at: null },
      data: { undone_at: now, undone_by: 'admin' },
    });
  });

  it('undo refuses after 24 hours, after the student has moved on, or twice', async () => {
    const late = undoSetup({ ...closed, updated_at: new Date('2027-01-14T11:00:00Z') }, { id: 'new', student_id: 'st1', end_date: null });
    expect((await late.service.undo('sch', 'admin', [{ fromEnrollmentId: 'old', toEnrollmentId: 'new' }], now)).results[0].message).toMatch(/24 hours/);
    const moved = undoSetup(closed, { id: 'new', student_id: 'st1', end_date: new Date('2027-06-01') });
    expect((await moved.service.undo('sch', 'admin', [{ fromEnrollmentId: 'old', toEnrollmentId: 'new' }], now)).results[0].message).toMatch(/moved on/);
    const twice = undoSetup({ status: 'active', end_date: null, updated_at: now }, null);
    expect((await twice.service.undo('sch', 'admin', [{ fromEnrollmentId: 'old' }], now)).results[0].message).toMatch(/Already back/);
  });
});
