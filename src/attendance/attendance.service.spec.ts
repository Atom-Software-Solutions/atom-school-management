import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { formatDay, schoolToday } from './attendance-rules';
import { AttendanceService } from './attendance.service';

const DAY = 24 * 3600 * 1000;
const today = schoolToday();
const daysAgo = (n: number) => formatDay(new Date(today.getTime() - n * DAY));

function makePrisma(over: { streams?: { id: string }[]; enrolled?: string[] } = {}) {
  const records: any[] = [];
  const prisma: any = {
    classroomDefinition: {
      findFirst: jest.fn(async () => ({ id: 'C1', name: 'S1 East', is_archived: false, streams: over.streams ?? [] })),
    },
    academicYearTerm: {
      findMany: jest.fn(async () => [
        {
          academic_year_id: 'Y1',
          term_template_item_id: 'T1',
          start_date: new Date(today.getTime() - 60 * DAY),
          end_date: new Date(today.getTime() + 30 * DAY),
          term_template_item: { name: 'Term 1' },
        },
      ]),
    },
    studentEnrollment: {
      findMany: jest.fn(async () =>
        (over.enrolled ?? ['s1', 's2']).map((id) => ({
          student_id: id,
          student: { id, first_name: id.toUpperCase(), last_name: 'X', reg_no: null, student_no: `N-${id}` },
        })),
      ),
    },
    attendanceRegister: {
      findUnique: jest.fn(async () => null),
      upsert: jest.fn(async () => ({ id: 'R1' })),
    },
    attendanceRecord: {
      deleteMany: jest.fn(async () => ({})),
      createMany: jest.fn(async ({ data }) => records.push(...data)),
    },
    user: { findMany: jest.fn(async () => []) },
    student: { findMany: jest.fn(async () => []) },
  };
  prisma.$transaction = jest.fn(async (fn: any) => fn(prisma));
  return { prisma, records };
}

const admin = { id: 'u-admin', role: 'SCHOOL_ADMIN' };
const teacher = { id: 'u-teacher', role: 'TEACHER' };

describe('AttendanceService', () => {
  it('lists the class on that day, unmarked, sorted by name', async () => {
    const { prisma } = makePrisma({ enrolled: ['s2', 's1'] });
    const reg = await new AttendanceService(prisma).getRegister('S', 'C1', daysAgo(0), teacher);
    expect(reg.students.map((s) => s.studentId)).toEqual(['s1', 's2']);
    expect(reg.students[0].status).toBeNull();
    expect(reg.taken).toBeNull();
    expect(reg.term).toEqual({ id: 'T1', name: 'Term 1' });
  });

  it('refuses a class that has streams', async () => {
    const { prisma } = makePrisma({ streams: [{ id: 'C1a' }] });
    await expect(new AttendanceService(prisma).getRegister('S', 'C1', daysAgo(0), admin)).rejects.toThrow(/streams/);
  });

  it('refuses a future date', async () => {
    const { prisma } = makePrisma();
    await expect(new AttendanceService(prisma).getRegister('S', 'C1', daysAgo(-1), admin)).rejects.toThrow(BadRequestException);
  });

  it('saves the marks with the term and the person who took it', async () => {
    const { prisma, records } = makePrisma();
    await new AttendanceService(prisma).saveRegister(
      'S',
      { classId: 'C1', date: daysAgo(1), records: [{ studentId: 's1', status: 'PRESENT' }, { studentId: 's2', status: 'ABSENT', note: ' sick ' }] },
      teacher,
    );
    const upsert = prisma.attendanceRegister.upsert.mock.calls[0][0];
    expect(upsert.create).toMatchObject({ academic_year_id: 'Y1', term_template_item_id: 'T1', taken_by_id: 'u-teacher' });
    expect(upsert.update).toEqual({ updated_by_id: 'u-teacher' });
    expect(records).toEqual([
      { register_id: 'R1', student_id: 's1', status: 'PRESENT', note: null },
      { register_id: 'R1', student_id: 's2', status: 'ABSENT', note: 'sick' },
    ]);
  });

  it('refuses students who are not in the class that day', async () => {
    const { prisma } = makePrisma({ enrolled: ['s1'] });
    await expect(
      new AttendanceService(prisma).saveRegister('S', { classId: 'C1', date: daysAgo(0), records: [{ studentId: 's9', status: 'PRESENT' }] }, admin),
    ).rejects.toThrow(/aren't in this class/);
  });

  it('lets a teacher change a register for a week, and an admin always', async () => {
    const { prisma } = makePrisma();
    const svc = new AttendanceService(prisma);
    const input = { classId: 'C1', date: daysAgo(8), records: [
      { studentId: 's1', status: 'LATE' as const },
      { studentId: 's2', status: 'PRESENT' as const },
    ] };
    await expect(svc.saveRegister('S', input, teacher)).rejects.toThrow(ForbiddenException);
    await expect(svc.saveRegister('S', input, admin)).resolves.toBeDefined();
  });

  it('refuses a register that leaves a student unmarked', async () => {
    const { prisma } = makePrisma();
    await expect(
      new AttendanceService(prisma).saveRegister('S', { classId: 'C1', date: daysAgo(0), records: [{ studentId: 's1', status: 'PRESENT' }] }, admin),
    ).rejects.toThrow(/1 student has no mark/);
    await expect(new AttendanceService(prisma).saveRegister('S', { classId: 'C1', date: daysAgo(0), records: [] }, admin)).rejects.toThrow(
      /2 students have no mark/,
    );
  });

  it('leaves deleted students out of the class checked on save', async () => {
    const { prisma } = makePrisma();
    await new AttendanceService(prisma).saveRegister(
      'S',
      { classId: 'C1', date: daysAgo(0), records: [{ studentId: 's1', status: 'PRESENT' }, { studentId: 's2', status: 'PRESENT' }] },
      admin,
    );
    expect(prisma.studentEnrollment.findMany.mock.calls[0][0].where.student).toEqual({ deleted_at: null });
  });

  describe('overview', () => {
    function overviewPrisma(termCovers: boolean) {
      const { prisma } = makePrisma();
      prisma.classroomDefinition.findMany = jest.fn(async () => [{ id: 'C1', name: 'S1', ordinal: 1 }]);
      prisma.attendanceRegister.findMany = jest.fn(async () => []);
      prisma.academicYearTerm.findMany = jest.fn(async () => [
        {
          term_template_item_id: 'T1',
          start_date: new Date('2026-03-02T00:00:00Z'),
          end_date: new Date(termCovers ? '2026-04-30T00:00:00Z' : '2026-03-06T00:00:00Z'),
          term_template_item: { name: 'Term 1' },
        },
      ]);
      return new AttendanceService(prisma);
    }

    it('chases untaken registers on a school day', async () => {
      const o = await overviewPrisma(true).overview('S', '2026-03-11'); // Wednesday
      expect(o.registersExpected).toBe(true);
      expect(o.notTaken).toEqual([{ id: 'C1', name: 'S1' }]);
    });

    it('expects no register at a weekend or in a holiday', async () => {
      const sat = await overviewPrisma(true).overview('S', '2026-03-14');
      expect(sat).toMatchObject({ registersExpected: false, notTaken: [] });
      const holiday = await overviewPrisma(false).overview('S', '2026-03-11');
      expect(holiday).toMatchObject({ registersExpected: false, notTaken: [] });
    });
  });
});
