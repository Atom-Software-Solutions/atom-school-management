import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { StudentsService } from '../students/students.service';
import { ApplyPromotionsDto } from './promotions.dto';
import { decisionProblem, nextStep } from './promotions.logic';

export interface PromotionResult {
  studentId: string;
  name: string;
  action: 'PROMOTE' | 'RETAIN' | 'COMPLETE';
  ok: boolean;
  /** What happened, or why it didn't */
  message: string;
}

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
        select: { id: true, name: true, ordinal: true, level: true, is_archived: true },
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

    return {
      fromYear: { id: fromYear.id, name: fromYear.name, start_date: fromYear.start_date, end_date: fromYear.end_date },
      fromClass: { id: fromClass.id, name: fromClass.name, level: fromClass.level },
      outcome: step.outcome,
      nextClass: step.next ? { id: step.next.id, name: step.next.name } : null,
      targetYears,
      students: active.map((e) => ({
        studentId: e.student.id,
        enrollmentId: e.id,
        studentNo: e.student.student_no,
        regNo: e.student.reg_no,
        firstName: e.student.first_name,
        lastName: e.student.last_name,
        avatarUrl: e.student.avatar_url,
        placedIn: placed
          .filter((p) => p.student_id === e.student.id)
          .map((p) => ({ yearId: p.academic_year_id, className: p.classroom_definition.name })),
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
    if (needsYear) {
      if (!dto.toYearId) throw new BadRequestException('Choose the academic year students move into');
      const toYear = await this.prisma.academicYear.findUnique({ where: { id: dto.toYearId } });
      if (!toYear || toYear.school_id !== schoolId) throw new ForbiddenException('That academic year is not in this school');
      if (!(toYear.start_date > fromYear.start_date)) throw new BadRequestException('Students can only move into a later academic year');
    }
    const actionDate = new Date(dto.actionDate);

    const enrollments = await this.prisma.studentEnrollment.findMany({
      where: { academic_year_id: dto.fromYearId, classroom_definition_id: dto.fromDefinitionId, status: 'active', end_date: null, deleted_at: null },
      select: { id: true, student: { select: { id: true, first_name: true, last_name: true } } },
    });
    const byStudent = new Map(enrollments.map((e) => [e.student.id, e]));

    const results: PromotionResult[] = [];
    for (const d of dto.decisions) {
      const e = byStudent.get(d.studentId);
      const name = e ? `${e.student.first_name} ${e.student.last_name}` : 'Unknown student';
      const fail = (message: string) => results.push({ studentId: d.studentId, name, action: d.action, ok: false, message });
      if (!e) {
        fail(`Not in ${fromClass.name} (${fromYear.name}) any more`);
        continue;
      }
      const problem = decisionProblem(d.action, step.outcome, fromClass.name);
      if (problem) {
        fail(problem);
        continue;
      }
      try {
        const base = { fromEnrollmentId: e.id, actionDate };
        if (d.action === 'COMPLETE') {
          await this.students.completeEnrollment(d.studentId, adminUserId, schoolId, base);
          results.push({ studentId: d.studentId, name, action: d.action, ok: true, message: `Completed ${fromClass.name}` });
        } else if (d.action === 'RETAIN') {
          await this.students.retainStudent(d.studentId, adminUserId, schoolId, { ...base, toYearId: dto.toYearId!, toDefinitionId: fromClass.id });
          results.push({ studentId: d.studentId, name, action: d.action, ok: true, message: `Repeats ${fromClass.name}` });
        } else {
          await this.students.promoteStudentWithOrdinalCheck(d.studentId, adminUserId, schoolId, { ...base, toYearId: dto.toYearId!, toDefinitionId: step.next!.id });
          results.push({ studentId: d.studentId, name, action: d.action, ok: true, message: `Promoted to ${step.next!.name}` });
        }
      } catch (err) {
        fail(err instanceof Error ? err.message : 'Something went wrong');
      }
    }
    return {
      done: results.filter((r) => r.ok).length,
      failed: results.filter((r) => !r.ok).length,
      results,
    };
  }
}
