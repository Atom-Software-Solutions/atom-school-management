import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { AttendanceStatus } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import {
  DatedTerm,
  formatDay,
  inClassOnDay,
  isWeekend,
  planMarkChanges,
  parseDay,
  registerDayProblem,
  schoolToday,
  summarise,
  TEACHER_EDIT_DAYS,
  teacherCanEdit,
  termOnDay,
} from './attendance-rules';

export const ATTENDANCE_STATUSES = Object.values(AttendanceStatus);

export interface SaveRegisterInput {
  classId: string;
  date: string;
  records: Array<{ studentId: string; status: AttendanceStatus; note?: string | null }>;
  /** The register's `version` when it was loaded (null: not taken yet). Absent: no check. */
  version?: string | null;
}

export const STALE_REGISTER = 'Someone else saved this register after you opened it. Reload to see their marks, then make your changes again.';

type Actor = { id: string; role: string };

const fullName = (p: { first_name: string; last_name: string }) => `${p.first_name} ${p.last_name}`.trim();

@Injectable()
export class AttendanceService {
  constructor(private readonly prisma: PrismaService) {}

  // ---- lookups ------------------------------------------------------------

  private requireDay(date: string) {
    const day = parseDay(date);
    if (!day) throw new BadRequestException('Give the date as YYYY-MM-DD');
    return day;
  }

  /** A class of this school that takes its own register: not archived, and not split into streams. */
  private async registerClass(schoolId: string, classId: string) {
    const cls = await this.prisma.classroomDefinition.findFirst({
      where: { id: classId, school_id: schoolId },
      select: { id: true, name: true, is_archived: true, streams: { where: { is_archived: false }, select: { id: true } } },
    });
    if (!cls) throw new NotFoundException('Class not found');
    if (cls.is_archived) throw new BadRequestException('This class is archived');
    if (cls.streams.length) throw new BadRequestException('This class has streams: take the register for each stream');
    return cls;
  }

  /** The school's academic year and term that a day falls in, or a reason it has none. */
  private async yearAndTermOn(schoolId: string, day: Date) {
    const rows = await this.prisma.academicYearTerm.findMany({
      where: { academic_year: { school_id: schoolId } },
      select: {
        academic_year_id: true,
        term_template_item_id: true,
        start_date: true,
        end_date: true,
        term_template_item: { select: { name: true } },
      },
      orderBy: { start_date: 'asc' },
    });
    const terms = rows.map((r) => ({ ...r, name: r.term_template_item.name }));
    const problem = registerDayProblem(terms as DatedTerm[], day);
    if (problem) throw new BadRequestException(problem);
    return termOnDay(terms, day)!;
  }

  // ---- registers ------------------------------------------------------------

  /** The class's register for a day: everyone in the class that day, with any marks already saved. */
  async getRegister(schoolId: string, classId: string, date: string, actor: Actor) {
    const day = this.requireDay(date);
    const cls = await this.registerClass(schoolId, classId);
    const term = await this.yearAndTermOn(schoolId, day);

    const [enrollments, register] = await Promise.all([
      this.prisma.studentEnrollment.findMany({
        where: { classroom_definition_id: classId, academic_year_id: term.academic_year_id, ...inClassOnDay(day), student: { deleted_at: null } },
        select: { student: { select: { id: true, first_name: true, last_name: true, reg_no: true, student_no: true } } },
      }),
      this.prisma.attendanceRegister.findUnique({
        where: { classroom_definition_id_date: { classroom_definition_id: classId, date: day } },
        include: { records: { select: { student_id: true, status: true, note: true } } },
      }),
    ]);

    const marks = new Map((register?.records ?? []).map((r) => [r.student_id, r]));
    const people = await this.userNames([register?.taken_by_id, register?.updated_by_id]);
    const seen = new Set<string>();
    const students = enrollments
      .map((e) => e.student)
      .filter((s) => !seen.has(s.id) && seen.add(s.id))
      .sort((a, b) => fullName(a).localeCompare(fullName(b)))
      .map((s) => ({
        studentId: s.id,
        name: fullName(s),
        regNo: s.reg_no ?? s.student_no,
        status: marks.get(s.id)?.status ?? null,
        note: marks.get(s.id)?.note ?? null,
      }));

    return {
      classId: cls.id,
      className: cls.name,
      date: formatDay(day),
      /** Send back on save; changes whenever the register is saved */
      version: register?.updated_at.toISOString() ?? null,
      yearId: term.academic_year_id,
      term: { id: term.term_template_item_id, name: term.name },
      taken: register
        ? {
            by: people.get(register.taken_by_id) ?? null,
            at: register.created_at,
            updatedBy: register.updated_by_id ? (people.get(register.updated_by_id) ?? null) : null,
            updatedAt: register.updated_by_id ? register.updated_at : null,
          }
        : null,
      canEdit: actor.role !== 'TEACHER' || teacherCanEdit(day),
      students,
    };
  }

  /**
   * Saves the whole register for a day. Refused (409) when it was saved by someone else since
   * the given version was loaded, so two people never silently overwrite each other.
   */
  async saveRegister(schoolId: string, input: SaveRegisterInput, actor: Actor) {
    const day = this.requireDay(input.date);
    await this.registerClass(schoolId, input.classId);
    const term = await this.yearAndTermOn(schoolId, day);
    if (actor.role === 'TEACHER' && !teacherCanEdit(day)) {
      throw new ForbiddenException(`Teachers can change a register up to ${TEACHER_EDIT_DAYS} days after its date. Ask a school admin.`);
    }

    const records = input.records ?? [];
    const bad = records.find((r) => !ATTENDANCE_STATUSES.includes(r.status));
    if (bad) throw new BadRequestException(`Unknown attendance status: ${bad.status}`);
    const ids = records.map((r) => r.studentId);
    if (new Set(ids).size !== ids.length) throw new BadRequestException('A student is listed twice');

    // The register covers exactly the (not deleted) students in this class on that day
    const enrolled = new Set(
      (
        await this.prisma.studentEnrollment.findMany({
          where: {
            classroom_definition_id: input.classId,
            academic_year_id: term.academic_year_id,
            ...inClassOnDay(day),
            student: { deleted_at: null },
          },
          select: { student_id: true },
        })
      ).map((e) => e.student_id),
    );
    const stranger = ids.find((id) => !enrolled.has(id));
    if (stranger) throw new BadRequestException("Some students on this register aren't in this class on that date. Reload and try again.");
    const unmarked = [...enrolled].filter((id) => !ids.includes(id)).length;
    if (unmarked) {
      throw new BadRequestException(`Mark every student before saving: ${unmarked} ${unmarked === 1 ? 'student has' : 'students have'} no mark.`);
    }

    const key = { classroom_definition_id: input.classId, date: day };
    await this.prisma.$transaction(
      async (tx) => {
        const existing = await tx.attendanceRegister.findUnique({
          where: { classroom_definition_id_date: key },
          select: { id: true, updated_at: true, records: { select: { id: true, student_id: true, status: true, note: true } } },
        });
        // The version the person loaded must still be the saved one (an old client sends none)
        if (input.version !== undefined && input.version !== (existing?.updated_at.toISOString() ?? null)) {
          throw new ConflictException(STALE_REGISTER);
        }

        let registerId: string;
        if (existing) {
          // Only if nobody saved since we read it; @updatedAt moves the version on
          const claimed = await tx.attendanceRegister.updateMany({
            where: { id: existing.id, updated_at: existing.updated_at },
            data: { updated_by_id: actor.id },
          });
          if (!claimed.count) throw new ConflictException(STALE_REGISTER);
          registerId = existing.id;
        } else {
          try {
            const created = await tx.attendanceRegister.create({
              data: {
                ...key,
                school_id: schoolId,
                academic_year_id: term.academic_year_id,
                term_template_item_id: term.term_template_item_id,
                taken_by_id: actor.id,
              },
              select: { id: true },
            });
            registerId = created.id;
          } catch (e) {
            // Someone else took this register first
            if ((e as { code?: string })?.code === 'P2002') throw new ConflictException(STALE_REGISTER);
            throw e;
          }
        }

        // Write only the marks that changed, so the audit trail shows each one's old and new value
        const plan = planMarkChanges(existing?.records ?? [], records);
        if (plan.remove.length) await tx.attendanceRecord.deleteMany({ where: { id: { in: plan.remove } } });
        for (const u of plan.update) {
          // The student's name comes back with it, to name the change in the audit trail
          await tx.attendanceRecord.update({
            where: { id: u.id },
            data: { status: u.status, note: u.note },
            include: { student: { select: { first_name: true, last_name: true } } },
          });
        }
        if (plan.create.length) {
          await tx.attendanceRecord.createMany({ data: plan.create.map((c) => ({ register_id: registerId, ...c })) });
        }
      },
      { timeout: 20_000 },
    );
    return this.getRegister(schoolId, input.classId, input.date, actor);
  }

  // ---- reports ------------------------------------------------------------

  /** Per-student totals for a class over a term (or the whole year when no term is given). */
  async classSummary(schoolId: string, yearId: string, classId: string, termId?: string) {
    const year = await this.prisma.academicYear.findFirst({ where: { id: yearId, school_id: schoolId }, select: { id: true } });
    if (!year) throw new NotFoundException('Academic year not found');
    const classIds = await this.classAndStreams(schoolId, classId);

    const registers = await this.prisma.attendanceRegister.findMany({
      where: { academic_year_id: yearId, classroom_definition_id: { in: classIds }, ...(termId ? { term_template_item_id: termId } : {}) },
      select: { records: { select: { student_id: true, status: true } } },
    });
    const byStudent = new Map<string, AttendanceStatus[]>();
    for (const r of registers.flatMap((g) => g.records)) {
      byStudent.set(r.student_id, [...(byStudent.get(r.student_id) ?? []), r.status]);
    }
    const students = await this.prisma.student.findMany({
      where: { id: { in: [...byStudent.keys()] } },
      select: { id: true, first_name: true, last_name: true, reg_no: true, student_no: true },
    });
    const rows = students
      .map((s) => ({ studentId: s.id, name: fullName(s), regNo: s.reg_no ?? s.student_no, ...summarise(byStudent.get(s.id)!) }))
      .sort((a, b) => (a.rate ?? 101) - (b.rate ?? 101) || a.name.localeCompare(b.name));
    return { registersTaken: registers.length, students: rows };
  }

  /** One student's marks over a term (or year), with totals. */
  async studentHistory(schoolId: string, studentId: string, yearId: string, termId?: string) {
    const student = await this.prisma.student.findFirst({ where: { id: studentId, school_id: schoolId }, select: { id: true } });
    if (!student) throw new NotFoundException('Student not found');
    const records = await this.prisma.attendanceRecord.findMany({
      where: {
        student_id: studentId,
        register: { school_id: schoolId, academic_year_id: yearId, ...(termId ? { term_template_item_id: termId } : {}) },
      },
      select: { status: true, note: true, register: { select: { date: true, classroom_definition: { select: { name: true } } } } },
      orderBy: { register: { date: 'desc' } },
    });
    return {
      ...summarise(records.map((r) => r.status)),
      days: records.length,
      marks: records.map((r) => ({ date: formatDay(r.register.date), className: r.register.classroom_definition.name, status: r.status, note: r.note })),
    };
  }

  /** For the dashboard: which registers are taken on a day, and that day's attendance rate. */
  async overview(schoolId: string, date?: string) {
    const day = date ? this.requireDay(date) : schoolToday();
    const classes = await this.prisma.classroomDefinition.findMany({
      where: { school_id: schoolId, is_archived: false, streams: { none: { is_archived: false } } },
      select: { id: true, name: true, ordinal: true },
      orderBy: [{ ordinal: 'asc' }, { name: 'asc' }],
    });
    const registers = await this.prisma.attendanceRegister.findMany({
      where: { school_id: schoolId, date: day },
      select: { classroom_definition_id: true, records: { select: { status: true } } },
    });
    // In a holiday (or outside every year) no register is expected
    const terms = await this.prisma.academicYearTerm.findMany({
      where: { academic_year: { school_id: schoolId } },
      select: { term_template_item_id: true, start_date: true, end_date: true, term_template_item: { select: { name: true } } },
    });
    const term = termOnDay(
      terms.map((t) => ({ ...t, name: t.term_template_item.name })),
      day,
    );
    const taken = new Set(registers.map((r) => r.classroom_definition_id));
    const totals = summarise(registers.flatMap((r) => r.records.map((x) => x.status)));
    // Registers can be taken at weekends (Saturday classes), but none is chased then or in a holiday
    const registersExpected = !!term && !isWeekend(day);
    return {
      date: formatDay(day),
      term: term ? { id: term.term_template_item_id, name: term.name } : null,
      registersExpected,
      classesTaken: taken.size,
      classesTotal: classes.length,
      notTaken: registersExpected ? classes.filter((c) => !taken.has(c.id)).map((c) => ({ id: c.id, name: c.name })) : [],
      ...totals,
    };
  }

  // ---- helpers ------------------------------------------------------------

  /** The class itself and its streams, so a parent class's report covers all its streams. */
  private async classAndStreams(schoolId: string, classId: string) {
    const cls = await this.prisma.classroomDefinition.findFirst({
      where: { id: classId, school_id: schoolId },
      select: { id: true, streams: { select: { id: true } } },
    });
    if (!cls) throw new NotFoundException('Class not found');
    return [cls.id, ...cls.streams.map((s) => s.id)];
  }

  private async userNames(ids: Array<string | null | undefined>) {
    const wanted = [...new Set(ids.filter((x): x is string => !!x))];
    if (!wanted.length) return new Map<string, string>();
    const users = await this.prisma.user.findMany({ where: { id: { in: wanted } }, select: { id: true, first_name: true, last_name: true } });
    return new Map(users.map((u) => [u.id, fullName(u)]));
  }
}
