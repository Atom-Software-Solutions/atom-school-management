import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { StudentsService } from '../students/students.service';
import { ApplyPromotionsDto } from './promotions.dto';
import { decisionProblem, hasStreams, nextStep } from './promotions.logic';

export interface PromotionResult {
  studentId: string;
  name: string;
  action: 'PROMOTE' | 'RETAIN' | 'COMPLETE';
  ok: boolean;
  /** What happened, or why it didn't */
  message: string;
  /** For undo: the placement that was closed, and the one opened (none for "complete") */
  fromEnrollmentId?: string;
  toEnrollmentId?: string;
}

/** Students moved at once; keeps a class of 60 well inside the request time limit without flooding the database. */
const BATCH_SIZE = 6;
/** How long a batch can be undone */
export const UNDO_WINDOW_MS = 24 * 60 * 60 * 1000;
const fmt = (d: Date) => d.toISOString().slice(0, 10);

/** Year-end promotion of a whole class: everyone moves up, repeats, or completes, in one go. */
@Injectable()
export class PromotionsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly students: StudentsService,
  ) {}

  private async context(schoolId: string, fromYearId: string, fromDefinitionId: string) {
    const [fromYear, classes] = await Promise.all([
      this.prisma.academicYear.findUnique({ where: { id: fromYearId } }),
      this.prisma.classroomDefinition.findMany({
        where: { school_id: schoolId },
        select: { id: true, name: true, ordinal: true, level: true, is_archived: true, parent_id: true, stream_name: true },
      }),
    ]);
    if (!fromYear || fromYear.school_id !== schoolId) throw new NotFoundException('Academic year not found');
    const fromClass = classes.find((c) => c.id === fromDefinitionId);
    if (!fromClass) throw new NotFoundException('Class not found');
    return { fromYear, fromClass, step: nextStep(classes, fromDefinitionId) };
  }

  /** The class as it stands, what finishing it leads to, and the years students can move into. */
  async preview(schoolId: string, adminUserId: string, fromYearId: string, fromDefinitionId: string) {
    await this.students.verifyAdminOfSchool(schoolId, adminUserId);
    const { fromYear, fromClass, step } = await this.context(schoolId, fromYearId, fromDefinitionId);

    const [targetYears, enrollments] = await Promise.all([
      this.prisma.academicYear.findMany({
        where: { school_id: schoolId, start_date: { gt: fromYear.start_date } },
        orderBy: { start_date: 'asc' },
        select: { id: true, name: true, start_date: true, end_date: true },
      }),
      this.prisma.studentEnrollment.findMany({
        where: { academic_year_id: fromYearId, classroom_definition_id: fromDefinitionId, status: 'active', end_date: null, deleted_at: null },
        select: {
          id: true,
          student: { select: { id: true, student_no: true, reg_no: true, first_name: true, last_name: true, avatar_url: true, deleted_at: true } },
        },
        orderBy: [{ student: { first_name: 'asc' } }, { student: { last_name: 'asc' } }],
      }),
    ]);
    const active = enrollments.filter((e) => !e.student.deleted_at);

    // Students already placed in a later year (e.g. promoted one by one): shown, not moved again
    const placed = await this.prisma.studentEnrollment.findMany({
      where: {
        student_id: { in: active.map((e) => e.student.id) },
        academic_year_id: { in: targetYears.map((y) => y.id) },
        end_date: null,
        deleted_at: null,
      },
      select: { student_id: true, academic_year_id: true, classroom_definition: { select: { name: true } } },
    });

    const averages = await this.averages(
      active.map((e) => e.student.id),
      fromYearId,
    );

    return {
      fromYear: { id: fromYear.id, name: fromYear.name, start_date: fromYear.start_date, end_date: fromYear.end_date },
      fromClass: { id: fromClass.id, name: fromClass.name, level: fromClass.level },
      outcome: step.outcome,
      nextClass: step.next ? { id: step.next.id, name: step.next.name } : null,
      /** Where promoted students can go: the next class's streams, or the class itself */
      targets: step.targets.map((t) => ({ id: t.id, name: t.name, streamName: t.stream_name ?? null })),
      /** Pre-chosen for everyone (same-named stream, or the class without streams); null = choose per student */
      defaultTargetId: step.defaultTarget?.id ?? null,
      targetYears,
      students: active.map((e) => ({
        studentId: e.student.id,
        enrollmentId: e.id,
        studentNo: e.student.student_no,
        regNo: e.student.reg_no,
        firstName: e.student.first_name,
        lastName: e.student.last_name,
        avatarUrl: e.student.avatar_url,
        /** Average mark (%) across all of this year's assessments; null when no marks yet */
        average: averages.get(e.student.id)?.average ?? null,
        marksCount: averages.get(e.student.id)?.count ?? 0,
        placedIn: placed.filter((p) => p.student_id === e.student.id).map((p) => ({ yearId: p.academic_year_id, className: p.classroom_definition.name })),
      })),
    };
  }

  /**
   * Applies each student's decision on its own: one student's problem (e.g. already placed)
   * doesn't stop the rest. Returns what happened to each.
   */
  async apply(schoolId: string, adminUserId: string, dto: ApplyPromotionsDto) {
    await this.students.verifyAdminOfSchool(schoolId, adminUserId);
    const { fromYear, fromClass, step } = await this.context(schoolId, dto.fromYearId, dto.fromDefinitionId);

    const needsYear = dto.decisions.some((d) => d.action !== 'COMPLETE');
    const actionDate = new Date(dto.actionDate);
    if (Number.isNaN(actionDate.getTime())) throw new BadRequestException('Choose a valid date');
    // Check the date once, up front: a wrong one would otherwise fail every student the same way
    if (needsYear) {
      if (!dto.toYearId) throw new BadRequestException('Choose the academic year students move into');
      const toYear = await this.prisma.academicYear.findUnique({ where: { id: dto.toYearId } });
      if (!toYear || toYear.school_id !== schoolId) throw new ForbiddenException('That academic year is not in this school');
      if (!(toYear.start_date > fromYear.start_date)) throw new BadRequestException('Students can only move into a later academic year');
      if (actionDate < toYear.start_date || actionDate > toYear.end_date) {
        throw new BadRequestException(`The date must be within ${toYear.name} (${fmt(toYear.start_date)} to ${fmt(toYear.end_date)}).`);
      }
    } else if (actionDate < fromYear.start_date) {
      throw new BadRequestException(`The completion date can't be before ${fromYear.name} started (${fmt(fromYear.start_date)}).`);
    }

    const enrollments = await this.prisma.studentEnrollment.findMany({
      where: { academic_year_id: dto.fromYearId, classroom_definition_id: dto.fromDefinitionId, status: 'active', end_date: null, deleted_at: null },
      select: { id: true, student: { select: { id: true, first_name: true, last_name: true } } },
    });
    const byStudent = new Map(enrollments.map((e) => [e.student.id, e]));

    const one = async (d: (typeof dto.decisions)[number]): Promise<PromotionResult> => {
      const e = byStudent.get(d.studentId);
      const name = e ? `${e.student.first_name} ${e.student.last_name}` : 'Unknown student';
      const fail = (message: string): PromotionResult => ({ studentId: d.studentId, name, action: d.action, ok: false, message });
      if (!e) return fail(`Not in ${fromClass.name} (${fromYear.name}) any more`);
      const problem = decisionProblem(d.action, step.outcome, fromClass.name);
      if (problem) return fail(problem);
      const ok = (message: string, toEnrollmentId?: string): PromotionResult => ({
        studentId: d.studentId,
        name,
        action: d.action,
        ok: true,
        message,
        fromEnrollmentId: e.id,
        toEnrollmentId,
      });
      try {
        const base = { fromEnrollmentId: e.id, actionDate };
        if (d.action === 'COMPLETE') {
          await this.students.completeEnrollment(d.studentId, adminUserId, schoolId, base);
          return ok(`Completed ${fromClass.name}`);
        }
        if (d.action === 'RETAIN') {
          const r: any = await this.students.retainStudent(d.studentId, adminUserId, schoolId, {
            ...base,
            toYearId: dto.toYearId!,
            toDefinitionId: fromClass.id,
          });
          return ok(`Repeats ${fromClass.name}`, r?.retainedTo?.id);
        }
        // Into the stream chosen for this student, else the default (same-named stream, or a class without streams)
        const target = step.targets.find((t) => t.id === (d.toDefinitionId ?? step.defaultTarget?.id));
        if (!target) {
          return fail(
            d.toDefinitionId ? `That class isn't one of ${step.next!.name}'s streams` : `Choose which stream of ${step.next!.name} this student goes into`,
          );
        }
        const r: any = await this.students.promoteStudentWithOrdinalCheck(d.studentId, adminUserId, schoolId, {
          ...base,
          toYearId: dto.toYearId!,
          toDefinitionId: target.id,
        });
        return ok(`Promoted to ${target.name}`, r?.promotedTo?.id);
      } catch (err) {
        return fail(err instanceof Error ? err.message : 'Something went wrong');
      }
    };

    // A student listed twice is handled once
    const seen = new Set<string>();
    const decisions = dto.decisions.filter((d) => (seen.has(d.studentId) ? false : (seen.add(d.studentId), true)));
    const results: PromotionResult[] = [];
    for (let i = 0; i < decisions.length; i += BATCH_SIZE) {
      results.push(...(await Promise.all(decisions.slice(i, i + BATCH_SIZE).map(one))));
    }
    return {
      done: results.filter((r) => r.ok).length,
      failed: results.filter((r) => !r.ok).length,
      results,
    };
  }

  /**
   * Reverses moves made by apply (from its results): removes the new placement and reopens the old
   * one. Only within 24 hours, and only if nothing has changed since (the new placement is still
   * open, and the old one is still closed as promoted/retained/completed).
   */
  async undo(schoolId: string, adminUserId: string, moves: { fromEnrollmentId: string; toEnrollmentId?: string }[], now = new Date()) {
    await this.students.verifyAdminOfSchool(schoolId, adminUserId);
    const results: { fromEnrollmentId: string; ok: boolean; name: string; message: string }[] = [];
    for (const m of moves) {
      const from = await this.prisma.studentEnrollment.findUnique({
        where: { id: m.fromEnrollmentId },
        include: { student: { select: { school_id: true, first_name: true, last_name: true } } },
      });
      const name = from ? `${from.student.first_name} ${from.student.last_name}` : 'Unknown student';
      const fail = (message: string) => results.push({ fromEnrollmentId: m.fromEnrollmentId, ok: false, name, message });
      if (!from || from.student.school_id !== schoolId) {
        fail('Not found');
        continue;
      }
      if (!from.end_date || !['promoted', 'retained', 'completed'].includes(from.status)) {
        fail('Already back in their old class');
        continue;
      }
      if (now.getTime() - from.updated_at.getTime() > UNDO_WINDOW_MS) {
        fail('Too long ago to undo (24 hours)');
        continue;
      }
      let to: { id: string; student_id: string; end_date: Date | null } | null = null;
      if (m.toEnrollmentId) {
        to = await this.prisma.studentEnrollment.findUnique({ where: { id: m.toEnrollmentId }, select: { id: true, student_id: true, end_date: true } });
        if (!to || to.student_id !== from.student_id) {
          fail('Their new class placement was not found');
          continue;
        }
        if (to.end_date) {
          fail('They have moved on from the new class since, so this can no longer be undone');
          continue;
        }
      }
      // Reopening must not clash with another open placement in that year
      const clash = await this.prisma.studentEnrollment.findFirst({
        where: { student_id: from.student_id, academic_year_id: from.academic_year_id, end_date: null, deleted_at: null, id: { not: from.id } },
      });
      if (clash) {
        fail('They already have another class that year');
        continue;
      }
      await this.prisma.$transaction(async (tx) => {
        if (to) await tx.studentEnrollment.delete({ where: { id: to.id } });
        await tx.studentEnrollment.update({ where: { id: from.id }, data: { status: 'active', end_date: null } });
        // Keep the history: the move is marked undone, not deleted
        await tx.placementEvent.updateMany({
          where: { from_enrollment_id: from.id, undone_at: null },
          data: { undone_at: now, undone_by: adminUserId },
        });
      });
      results.push({ fromEnrollmentId: m.fromEnrollmentId, ok: true, name, message: 'Back in their old class' });
    }
    return { undone: results.filter((r) => r.ok).length, failed: results.filter((r) => !r.ok).length, results };
  }

  /** Average mark per student for a year: each grade as a percentage of its assessment's maximum. */
  private async averages(studentIds: string[], yearId: string) {
    const out = new Map<string, { average: number; count: number }>();
    if (!studentIds.length) return out;
    const grades = await this.prisma.grade.findMany({
      where: { student_id: { in: studentIds }, assessment: { academic_year_id: yearId } },
      select: { student_id: true, score: true, percentage: true, assessment: { select: { max_score: true } } },
    });
    const sums = new Map<string, { total: number; count: number }>();
    for (const g of grades) {
      const max = Number(g.assessment.max_score) || 100;
      const pct = g.percentage !== null ? Number(g.percentage) : (Number(g.score) / max) * 100;
      if (!Number.isFinite(pct)) continue;
      const s = sums.get(g.student_id) ?? { total: 0, count: 0 };
      s.total += pct;
      s.count += 1;
      sums.set(g.student_id, s);
    }
    for (const [id, s] of sums) out.set(id, { average: Math.round((s.total / s.count) * 10) / 10, count: s.count });
    return out;
  }

  /** Year-end progress: for each class, students still to move and those already moved. */
  async overview(schoolId: string, adminUserId: string, fromYearId: string) {
    await this.students.verifyAdminOfSchool(schoolId, adminUserId);
    const [fromYear, classes, counts] = await Promise.all([
      this.prisma.academicYear.findUnique({ where: { id: fromYearId } }),
      this.prisma.classroomDefinition.findMany({
        where: { school_id: schoolId },
        select: { id: true, name: true, ordinal: true, level: true, is_archived: true, parent_id: true, stream_name: true },
        orderBy: [{ ordinal: 'asc' }, { name: 'asc' }],
      }),
      this.prisma.studentEnrollment.groupBy({
        by: ['classroom_definition_id', 'status'],
        where: { academic_year_id: fromYearId, deleted_at: null, student: { deleted_at: null } },
        _count: { _all: true },
      }),
    ]);
    if (!fromYear || fromYear.school_id !== schoolId) throw new NotFoundException('Academic year not found');
    const n = (classId: string, status: string) => counts.find((c) => c.classroom_definition_id === classId && c.status === status)?._count._all ?? 0;
    return {
      year: { id: fromYear.id, name: fromYear.name },
      classes: classes
        // A class split into streams has no students of its own: its streams are listed instead
        .filter((c) => !c.is_archived && !hasStreams(classes, c.id))
        .map((c) => {
          const step = nextStep(classes, c.id);
          return {
            id: c.id,
            name: c.name,
            level: c.level,
            outcome: step.outcome,
            // "Senior 3 East", or "Senior 3 (choose a stream)" when the next class has streams but none matches
            nextClass: step.next ? (step.defaultTarget ? step.defaultTarget.name : `${step.next.name} (choose a stream)`) : null,
            /** Still in the class (not yet promoted, repeated or completed) */
            remaining: n(c.id, 'active'),
            promoted: n(c.id, 'promoted'),
            retained: n(c.id, 'retained'),
            completed: n(c.id, 'completed'),
          };
        }),
    };
  }
}
