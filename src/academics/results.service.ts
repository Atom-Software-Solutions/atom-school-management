import { ATTENDED_STATUSES, attendedFilter } from './enrollment-scope';
import { loadYearTerm } from './year-terms';
import { safeErrorMessage } from '../common/errors/db-errors';
import { assertActingSchool } from '../common/request-context';
import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import type { ComponentType } from '@prisma/client';
import type { AuthenticatedUser } from '../auth/interfaces/authenticated-user.interface';
import { PrismaService } from '../prisma/prisma.service';
import { BulkCreateGradesDto } from './dto/bulk-create-grades.dto';
import type { SaveMarksDto } from './dto/save-marks.dto';
import { letterGrade } from './grading-scale';
import { CreateAssessmentDto } from './dto/create-assessment.dto';
import { CreateGradeDto } from './dto/create-grade.dto';
import { CreateSubjectDto } from './dto/create-subject.dto';
import { GenerateReportCardDto } from './dto/generate-report-card.dto';
import { UpdateAssessmentDto } from './dto/update-assessment.dto';
import { UpdateGradeDto } from './dto/update-grade.dto';
import { UpdateSubjectDto } from './dto/update-subject.dto';
import { PdfGenerationService } from './pdf-generation.service';

@Injectable()
export class ResultsService {
  private readonly logger = new Logger(ResultsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly pdfGenerationService: PdfGenerationService,
  ) { }

  /** The year's dates for a term; null without a term (the whole year applies). */
  private termOf(yearId: string, termId?: string | null) {
    return termId ? loadYearTerm(this.prisma, yearId, termId) : Promise.resolve(null);
  }

  private async assertIsAdminOfSchool(schoolId: string, userId: string) {
    assertActingSchool(schoolId);
    const rel = await this.prisma.schoolAdmin.findUnique({
      where: { school_id_user_id: { school_id: schoolId, user_id: userId } },
    });
    if (!rel)
      throw new ForbiddenException('Insufficient permissions for this school');
  }

  private async assertCanViewStudent(
    studentId: string,
    user: AuthenticatedUser,
  ) {
    const student = await this.prisma.student.findUnique({
      where: { id: studentId },
    });
    if (!student) {
      throw new NotFoundException('Student not found');
    }

    // School staff must be members of the student's school
    if (user.role === 'SCHOOL_ADMIN' || user.role === 'TEACHER') {
      await this.assertIsAdminOfSchool(student.school_id, user.id);
      return student;
    }

    // Parents can only view their own children within the same school
    if (user.role === 'PARENT') {
      if (!user.school_id || user.school_id !== student.school_id) {
        throw new ForbiddenException(
          'Insufficient permissions for this student',
        );
      }

      const guardians = await this.prisma.guardian.findMany({
        where: {
          school_id: student.school_id,
          email: user.email,
        },
        include: {
          students: {
            select: { student_id: true },
          },
        },
      });

      const canView = guardians.some((g: any) =>
        g.students?.some((sg: any) => sg.student_id === student.id),
      );

      if (!canView) {
        throw new ForbiddenException(
          'Insufficient permissions for this student',
        );
      }

      return student;
    }

    throw new ForbiddenException('Insufficient permissions');
  }

  private calculatePercentage(score: number, maxScore: number): number {
    if (maxScore === 0) return 0;
    return (score / maxScore) * 100;
  }

  /** Same scale as the report card (grading-scale.ts) */
  private calculateLetterGrade(percentage: number): string {
    return letterGrade(percentage);
  }

  // ==========================================
  // SUBJECT MANAGEMENT
  // ==========================================

  async listSubjects(
    schoolId: string,
    adminUserId: string,
    includeInactive = false,
  ) {
    await this.assertIsAdminOfSchool(schoolId, adminUserId);
    const subjectsRaw = await this.prisma.subject.findMany({
      where: {
        school_id: schoolId,
        ...(includeInactive ? {} : { is_active: true }),
      },
      include: { components: true },
      orderBy: { name: 'asc' },
    });

    // Put O-Level subjects first, then by name
    return subjectsRaw.sort((a, b) => {
      const aIsO = a.level === 'O-Level';
      const bIsO = b.level === 'O-Level';
      if (aIsO && !bIsO) return -1;
      if (!aIsO && bIsO) return 1;
      return (a.name || '').localeCompare(b.name || '');
    });
  }

  async createSubject(
    schoolId: string,
    adminUserId: string,
    data: CreateSubjectDto,
  ) {
    await this.assertIsAdminOfSchool(schoolId, adminUserId);

    try {
      const subject = await this.prisma.$transaction(async (tx) => {
        const createdSubject = await tx.subject.create({
          data: {
            school_id: schoolId,
            name: data.name.trim(),
            code: data.code?.trim() || null,
            description: data.description?.trim() || null,
            level: data.level?.trim() || null,
            is_active: data.isActive !== undefined ? data.isActive : true,
          },
        });

        // Create components if provided (assessmentComponent no longer stores max_score)
        if (data.components && data.components.length > 0) {
          await tx.assessmentComponent.createMany({
            data: data.components.map((component) => ({
              subject_id: createdSubject.id,
              name: component.name.trim(),
              code: component.code?.trim() || null,
              type: component.type,
              is_active: component.isActive !== undefined ? component.isActive : true,
            })),
          });
        }

        return createdSubject;
      });

      return await this.prisma.subject.findUnique({
        where: { id: subject.id },
        include: { components: true },
      });
    } catch (e: any) {
      throw e;
    }
  }

  async createSubjects(
    schoolId: string,
    adminUserId: string,
    dataArray: CreateSubjectDto[],
  ) {
    await this.assertIsAdminOfSchool(schoolId, adminUserId);

    if (!Array.isArray(dataArray) || dataArray.length === 0) {
      throw new BadRequestException('Array of subjects is required');
    }

    const results: any[] = [];
    const errors: string[] = [];

    for (let i = 0; i < dataArray.length; i++) {
      const data = dataArray[i];
      if (!data.name || !data.name.trim()) {
        errors.push(`Subject ${i + 1}: name is required`);
        continue;
      }
      try {
        const subject = await this.prisma.$transaction(async (tx) => {
          const createdSubject = await tx.subject.create({
            data: {
              school_id: schoolId,
              name: data.name.trim(),
              code: data.code?.trim() || null,
              description: data.description?.trim() || null,
              level: data.level?.trim() || null,
              is_active: data.isActive !== undefined ? data.isActive : true,
            },
          });

          if (data.components && data.components.length > 0) {
            await tx.assessmentComponent.createMany({
              data: data.components.map((component) => ({
                subject_id: createdSubject.id,
                name: component.name.trim(),
                code: component.code?.trim() || null,
                type: component.type,
                is_active: component.isActive !== undefined ? component.isActive : true,
              })),
            });
          }

          return createdSubject;
        });
        results.push(subject);
      } catch (e: any) {
        errors.push(
          `Subject ${i + 1} (${data.name}): ${e?.message || 'Failed to create'}`,
        );
      }
    }

    return {
      created: results.length,
      failed: errors.length,
      subjects: results,
      errors: errors.length > 0 ? errors : undefined,
    };
  }

  async getSubject(subjectId: string, adminUserId: string) {
    const subject = await this.prisma.subject.findUnique({
      where: { id: subjectId },
    });
    if (!subject) throw new NotFoundException('Subject not found');

    await this.assertIsAdminOfSchool(subject.school_id, adminUserId);
    return subject;
  }

  async updateSubject(
    subjectId: string,
    adminUserId: string,
    data: UpdateSubjectDto,
  ) {
    const subject = await this.prisma.subject.findUnique({
      where: { id: subjectId },
    });
    if (!subject) throw new NotFoundException('Subject not found');

    await this.assertIsAdminOfSchool(subject.school_id, adminUserId);

    const updateData: any = {};
    if (data.name !== undefined) updateData.name = data.name.trim();
    if (data.code !== undefined) updateData.code = data.code?.trim() || null;
    if (data.description !== undefined)
      updateData.description = data.description?.trim() || null;
    if (data.level !== undefined) updateData.level = data.level?.trim() || null;
    if (data.isActive !== undefined) updateData.is_active = data.isActive;

    if (Object.keys(updateData).length === 0) {
      throw new BadRequestException('No fields to update');
    }

    try {
      return await this.prisma.subject.update({
        where: { id: subjectId },
        data: updateData,
      });
    } catch (e: any) {
      if (e?.code === 'P2002') {
        throw new BadRequestException(
          'A subject with this name already exists for this school',
        );
      }
      throw e;
    }
  }

  async deleteSubject(subjectId: string, adminUserId: string) {
    const subject = await this.prisma.subject.findUnique({
      where: { id: subjectId },
    });
    if (!subject) throw new NotFoundException('Subject not found');

    await this.assertIsAdminOfSchool(subject.school_id, adminUserId);

    // Check if there are assessments for this subject
    const assessmentCount = await this.prisma.assessment.count({
      where: { component: { subject_id: subjectId } },
    });

    if (assessmentCount > 0) {
      throw new BadRequestException(
        'Cannot delete subject with existing assessments',
      );
    }

    return this.prisma.subject.delete({
      where: { id: subjectId },
    });
  }

  // ==========================================
  // ASSESSMENT MANAGEMENT
  // ==========================================
  async listAssessments(
    schoolId: string,
    adminUserId: string,
    yearId: string,
    termTemplateItemId: string,
    componentId?: string,
  ) {
    await this.assertIsAdminOfSchool(schoolId, adminUserId);

    const where: any = {
      academic_year_id: yearId,
      term_template_item_id: termTemplateItemId,
    };

    if (componentId) {
      where.component_id = componentId;
    }

    const rows = await this.prisma.assessment.findMany({
      where,
      include: {
        component: true,
        classroom_definition: true,
        term_template_item: true,
      },
      orderBy: [{ date: 'asc' }, { name: 'asc' }],
    });
    return rows;
  }

  async listAssessmentsByDefinition(
    schoolId: string,
    adminUserId: string,
    yearId: string,
    termItemId: string,
    definitionId: string,
  ) {
    await this.assertIsAdminOfSchool(schoolId, adminUserId);

    const where: any = {
      academic_year_id: yearId,
      term_template_item_id: termItemId,
      classroom_definition_id: definitionId,
    };

    const assessments = await this.prisma.assessment.findMany({
      where,
      include: {
        component: {
          include: {
            subject: true,
          },
        },
        classroom_definition: {
          select: { id: true, name: true, level: true },
        },
        term_template_item: true,
      },
      orderBy: { date: 'desc' },
    });

    // Group by classroom definition (should be only one group)
    const groups: Record<string, any> = {};
    for (const a of assessments) {
      const defId = a.classroom_definition_id || '__unassigned__';
      if (!groups[defId]) {
        groups[defId] = {
          classroomDefinition: a.classroom_definition || null,
          termTemplateItem: a.term_template_item || null,
          assessments: [],
        };
      }
      groups[defId].assessments.push(a);
    }

    const result = Object.values(groups).sort((x: any, y: any) => {
      const nameA = x.classroomDefinition?.name || '';
      const nameB = y.classroomDefinition?.name || '';
      return nameA.localeCompare(nameB);
    });

    return result;
  }

  /**
   * The same assessment for several classes at once (typically every stream of one class): one
   * assessment per class, so each keeps its own marks and positions. Everything is checked before
   * anything is created, so it's all or nothing for the usual problems.
   */
  async createAssessmentForClasses(
    schoolId: string,
    adminUserId: string,
    data: CreateAssessmentDto,
    classIds: string[],
  ) {
    await this.assertIsAdminOfSchool(schoolId, adminUserId);
    const ids = [...new Set(classIds)];
    if (!ids.length) throw new BadRequestException('Choose at least one class');
    const classes = await this.prisma.classroomDefinition.findMany({
      where: { id: { in: ids }, school_id: schoolId, is_archived: false },
      select: { id: true, name: true, parent_id: true },
    });
    if (classes.length !== ids.length) throw new BadRequestException('Some of the chosen classes were not found');
    // Several at once only for streams of one class (they sit the same test); different classes don't
    if (ids.length > 1 && (!classes[0].parent_id || classes.some((c) => c.parent_id !== classes[0].parent_id))) {
      throw new BadRequestException('Choose one class, or streams of the same class.');
    }
    // A class split into streams has no students of its own: its streams take the assessment
    const split = await this.prisma.classroomDefinition.findMany({
      where: { parent_id: { in: ids }, is_archived: false },
      select: { parent_id: true },
      distinct: ['parent_id'],
    });
    if (split.length) {
      const names = classes.filter((c) => split.some((s) => s.parent_id === c.id)).map((c) => c.name);
      throw new BadRequestException(`${names.join(', ')} ${names.length > 1 ? 'are' : 'is'} split into streams: choose the streams instead.`);
    }
    const existing = await this.prisma.assessment.findMany({
      where: {
        academic_year_id: data.yearId,
        term_template_item_id: data.termTemplateItemId,
        component_id: data.componentId,
        classroom_definition_id: { in: ids },
        name: data.name.trim(),
        type: data.type,
      },
      select: { classroom_definition_id: true },
    });
    if (existing.length) {
      const names = classes.filter((c) => existing.some((e) => e.classroom_definition_id === c.id)).map((c) => c.name);
      throw new BadRequestException(`This assessment already exists for ${names.join(', ')}. Untick ${names.length > 1 ? 'them' : 'it'} and try again.`);
    }
    const created: Awaited<ReturnType<ResultsService["createAssessment"]>>[] = [];
    for (const id of ids) {
      created.push(await this.createAssessment(schoolId, adminUserId, { ...data, classroomDefinitionId: id }));
    }
    return created;
  }

  async createAssessment(
    schoolId: string,
    adminUserId: string,
    data: CreateAssessmentDto,
  ) {
    await this.assertIsAdminOfSchool(schoolId, adminUserId);

    // Verify academic year exists and belongs to school
    const year = await this.prisma.academicYear.findUnique({
      where: { id: data.yearId },
    });
    if (!year) throw new NotFoundException('Academic year not found');
    if (year.school_id !== schoolId) {
      throw new ForbiddenException('Academic year does not belong to this school');
    }

    // Verify term item exists and belongs to the academic year's term template
    const termItem = await this.prisma.termTemplateItem.findUnique({
      where: { id: (data as any).termTemplateItemId },
    });
    if (!termItem) throw new NotFoundException('Term template item not found');
    if (termItem.term_template_id !== year.term_template_id) {
      throw new BadRequestException(
        'Term item does not belong to the academic year term template',
      );
    }

    // Verify component exists and belongs to a subject in this school
    const component = await this.prisma.assessmentComponent.findUnique({
      where: { id: data.componentId },
      include: { subject: true },
    });
    if (!component) throw new NotFoundException('Assessment component not found');
    if (component.subject.school_id !== schoolId) {
      throw new ForbiddenException('Component does not belong to this school');
    }

    if (!data.classroomDefinitionId) throw new BadRequestException('Choose a class');
    // Verify classroom definition exists and belongs to school
    const classroomDef = await this.prisma.classroomDefinition.findUnique({
      where: { id: (data as any).classroomDefinitionId },
    });
    if (!classroomDef)
      throw new NotFoundException('Classroom definition not found');
    if (classroomDef.school_id !== schoolId) {
      throw new ForbiddenException(
        'Classroom definition does not belong to this school',
      );
    }

    // Check for duplicate assessment (same year, term item, component, classroom, name, and type)
    const existing = await this.prisma.assessment.findFirst({
      where: {
        academic_year_id: data.yearId,
        term_template_item_id: (data as any).termTemplateItemId,
        component_id: data.componentId,
        classroom_definition_id: (data as any).classroomDefinitionId,
        name: data.name.trim(),
        type: data.type,
      },
    });
    if (existing) {
      throw new BadRequestException(
        'An assessment with this name and type already exists for this component and term',
      );
    }

    return this.prisma.assessment.create({
      data: {
        academic_year_id: data.yearId,
        term_template_item_id: (data as any).termTemplateItemId,
        component_id: data.componentId,
        classroom_definition_id: (data as any).classroomDefinitionId,
        name: data.name.trim(),
        type: data.type,
        weight: data.weight,
        max_score: data.maxScore ?? 100,
        date: data.date ? new Date(data.date) : null,
      },
      include: {
        component: {
          include: {
            subject: true,
          },
        },
      },
    });
  }

  async getAssessment(assessmentId: string, adminUserId: string) {
    const assessment = await this.prisma.assessment.findUnique({
      where: { id: assessmentId },
      include: {
        component: {
          include: {
            subject: true,
          },
        },
        academic_year: { select: { school_id: true } },
      },
    });
    if (!assessment) throw new NotFoundException('Assessment not found');

    const schoolId = assessment.academic_year.school_id;
    await this.assertIsAdminOfSchool(schoolId, adminUserId);
    return assessment;
  }

  async updateAssessment(
    assessmentId: string,
    adminUserId: string,
    data: UpdateAssessmentDto,
  ) {
    const assessment = await this.prisma.assessment.findUnique({
      where: { id: assessmentId },
      include: {
        academic_year: { select: { school_id: true } },
        component: { include: { subject: true } },
      },
    });
    if (!assessment) throw new NotFoundException('Assessment not found');
    await this.assertIsAdminOfSchool(assessment.academic_year.school_id, adminUserId);

    // Prevent updating immutable fields (yearId, termTemplateItemId, classroomDefinitionId)
    const dataAsAny = data as any;
    if (
      dataAsAny.yearId !== undefined ||
      dataAsAny.termTemplateItemId !== undefined ||
      dataAsAny.termItemId !== undefined
    ) {
      throw new BadRequestException(
        'yearId and termTemplateItemId are immutable after creation. Delete and recreate the assessment if term context must change.',
      );
    }
    if (dataAsAny.classroomDefinitionId !== undefined) {
      throw new BadRequestException(
        'classroomDefinitionId is immutable after creation. Delete and recreate the assessment to change classroom context.',
      );
    }

    const updateData: any = {};
    if (data.name !== undefined) updateData.name = data.name.trim();
    if (data.type !== undefined) updateData.type = data.type;
    if (data.maxScore !== undefined) updateData.max_score = data.maxScore;
    if (data.weight !== undefined) updateData.weight = data.weight;
    if (data.assessmentDate !== undefined)
      updateData.date = data.assessmentDate
        ? new Date(data.assessmentDate)
        : null;
    if (data.dueDate !== undefined)
      updateData.due_date = data.dueDate ? new Date(data.dueDate) : null;

    if (Object.keys(updateData).length === 0) {
      throw new BadRequestException('No fields to update');
    }

    // Check for duplicate assessment if name or type is being updated
    if (data.name !== undefined || data.type !== undefined) {
      const checkName =
        data.name !== undefined ? data.name.trim() : assessment.name;
      const checkType = data.type !== undefined ? data.type : assessment.type;
      const existing = await this.prisma.assessment.findFirst({
        where: {
          academic_year_id: assessment.academic_year_id,
          term_template_item_id: assessment.term_template_item_id,
          component_id: assessment.component_id,
          name: checkName,
          type: checkType,
          id: { not: assessmentId }, // Exclude current assessment
        },
      });
      if (existing) {
        throw new BadRequestException(
          'An assessment with this name and type already exists for this subject and term',
        );
      }
    }

    const updated = await this.prisma.assessment.update({
      where: { id: assessmentId },
      data: updateData,
      include: {
        component: {
          include: { subject: true },
        },
      },
    });
    return updated;
  }

  async deleteAssessment(assessmentId: string, adminUserId: string) {
    const assessment = await this.prisma.assessment.findUnique({
      where: { id: assessmentId },
      include: {
        academic_year: { select: { school_id: true } },
        component: { include: { subject: true } },
      },
    });
    if (!assessment) throw new NotFoundException('Assessment not found');

    await this.assertIsAdminOfSchool(assessment.academic_year.school_id, adminUserId);

    // Check if there are grades for this assessment
    const gradeCount = await this.prisma.grade.count({
      where: { assessment_id: assessmentId },
    });

    if (gradeCount > 0) {
      throw new BadRequestException(
        'Cannot delete assessment with existing grades',
      );
    }

    return this.prisma.assessment.delete({
      where: { id: assessmentId },
    });
  }

  async getEnrolledStudentsForAssessment(
    assessmentId: string,
    adminUserId: string,
  ) {
    // 1. Lookup assessment
    const assessment = await this.prisma.assessment.findUnique({
      where: { id: assessmentId },
      include: {
        academic_year: { select: { school_id: true } },
        component: { include: { subject: true } },
      },
    });
    if (!assessment) throw new NotFoundException('Assessment not found');
    await this.assertIsAdminOfSchool(assessment.academic_year.school_id, adminUserId);

    // 2. Get all students already graded for this assessment
    const gradedStudentIds = (
      await this.prisma.grade.findMany({
        where: { assessment_id: assessmentId },
        select: { student_id: true },
      })
    ).map((g: any) => g.student_id);

    // 3. Query enrollments for that year and classroom, filter out graded students
    const enrollmentWhere: any = {
      academic_year_id: assessment.academic_year_id,
      // Students in the class during the assessment's term
      ...attendedFilter(await this.termOf(assessment.academic_year_id, assessment.term_template_item_id)),
      student_id:
        gradedStudentIds.length > 0 ? { notIn: gradedStudentIds } : undefined,
    };

    if (assessment.classroom_definition_id) {
      enrollmentWhere.classroom_definition_id = assessment.classroom_definition_id;
    }

    const enrollments = await this.prisma.studentEnrollment.findMany({
      where: enrollmentWhere,
      include: {
        student: true,
      },
      orderBy: { created_at: 'asc' },
    });
    // 4. Return student details
    return enrollments.map((e: any) => e.student);
  }

  /** An assessment in this school, with what the mark sheet shows about it */
  private async assessmentInSchool(schoolId: string, assessmentId: string) {
    const assessment = await this.prisma.assessment.findUnique({
      where: { id: assessmentId },
      include: {
        academic_year: { select: { school_id: true } },
        component: { include: { subject: true } },
        classroom_definition: { select: { id: true, name: true, stream_name: true } },
      },
    });
    if (!assessment || assessment.academic_year.school_id !== schoolId) {
      throw new NotFoundException('Assessment not found');
    }
    return assessment;
  }

  /**
   * Every student who was in the assessment's class that year, with their mark if they have one,
   * plus anyone marked who has since left the class. Used to enter and to correct marks.
   */
  async getMarkSheet(schoolId: string, userId: string, assessmentId: string) {
    await this.assertIsAdminOfSchool(schoolId, userId);
    const assessment = await this.assessmentInSchool(schoolId, assessmentId);

    const [enrollments, grades] = await Promise.all([
      assessment.classroom_definition_id
        ? this.prisma.studentEnrollment.findMany({
            where: {
              ...attendedFilter(await this.termOf(assessment.academic_year_id, assessment.term_template_item_id)),
              academic_year_id: assessment.academic_year_id,
              classroom_definition_id: assessment.classroom_definition_id,
            },
            include: { student: true },
          })
        : Promise.resolve([] as any[]),
      this.prisma.grade.findMany({ where: { school_id: schoolId, assessment_id: assessmentId }, include: { student: true } }),
    ]);

    const gradeOf = new Map(grades.map((g) => [g.student_id, g]));
    const students = new Map<string, any>();
    for (const e of enrollments) students.set(e.student_id, e.student);
    for (const g of grades) if (!students.has(g.student_id)) students.set(g.student_id, g.student);

    const rows = [...students.values()]
      .map((s) => {
        const g = gradeOf.get(s.id);
        return {
          studentId: s.id,
          name: `${s.first_name ?? ''} ${s.last_name ?? ''}`.trim(),
          studentNo: s.student_no ?? null,
          regNo: s.reg_no ?? null,
          gradeId: g?.id ?? null,
          score: g ? Number(g.score) : null,
          percentage: g ? Number(g.percentage) : null,
          letterGrade: g?.letter_grade ?? null,
          remarks: g?.remarks ?? null,
        };
      })
      .sort((a, b) => a.name.localeCompare(b.name));

    return {
      assessment: {
        id: assessment.id,
        name: assessment.name,
        type: assessment.type,
        maxScore: Number(assessment.max_score ?? 100),
        subject: assessment.component.subject.name,
        paper: assessment.component.name,
        className: assessment.classroom_definition?.name ?? null,
        stream: assessment.classroom_definition?.stream_name ?? null,
      },
      rows,
    };
  }

  /**
   * Enter or correct marks for one assessment in one go: a score creates or updates the mark, null
   * clears it. Every score is checked first, so either all the changes are saved or none.
   */
  async saveMarks(schoolId: string, userId: string, data: SaveMarksDto) {
    await this.assertIsAdminOfSchool(schoolId, userId);
    const assessment = await this.assessmentInSchool(schoolId, data.assessmentId);
    const maxScore = Number(assessment.max_score ?? 100);

    const ids = [...new Set(data.marks.map((m) => m.studentId))];
    if (ids.length !== data.marks.length) throw new BadRequestException('A student appears twice in the marks.');
    const students = await this.prisma.student.findMany({ where: { id: { in: ids }, school_id: schoolId }, select: { id: true, first_name: true, last_name: true } });
    if (students.length !== ids.length) throw new BadRequestException('One or more students are not in this school.');
    const nameOf = new Map(students.map((s) => [s.id, `${s.first_name ?? ''} ${s.last_name ?? ''}`.trim()]));

    const over = data.marks.filter((m) => m.score !== null && m.score > maxScore);
    if (over.length) {
      const who = over.slice(0, 3).map((m) => `${nameOf.get(m.studentId)} (${m.score})`).join(', ');
      throw new BadRequestException(`The most this assessment allows is ${maxScore}. Check: ${who}${over.length > 3 ? ` and ${over.length - 3} more` : ''}.`);
    }

    const existing = await this.prisma.grade.findMany({ where: { assessment_id: data.assessmentId, student_id: { in: ids } }, select: { id: true, student_id: true } });
    const existingOf = new Map(existing.map((g) => [g.student_id, g.id]));

    let saved = 0;
    let cleared = 0;
    const ops: any[] = [];
    for (const m of data.marks) {
      const gradeId = existingOf.get(m.studentId);
      if (m.score === null) {
        if (gradeId) {
          ops.push(this.prisma.grade.delete({ where: { id: gradeId } }));
          cleared++;
        }
        continue;
      }
      const percentage = this.calculatePercentage(m.score, maxScore);
      const fields = {
        score: m.score,
        percentage,
        letter_grade: this.calculateLetterGrade(percentage),
        remarks: m.remarks?.trim() || null,
      };
      ops.push(
        gradeId
          ? this.prisma.grade.update({ where: { id: gradeId }, data: fields })
          : this.prisma.grade.create({
              data: {
                ...fields,
                school_id: schoolId,
                student_id: m.studentId,
                assessment_id: data.assessmentId,
                subject_id: assessment.component.subject_id,
                created_by: userId,
              },
            }),
      );
      saved++;
    }
    if (ops.length) await this.prisma.$transaction(ops);
    return { saved, cleared };
  }

  // ==========================================
  // GRADE MANAGEMENT
  // ==========================================

  async createGrade(
    schoolId: string,
    adminUserId: string,
    data: CreateGradeDto,
  ) {
    await this.assertIsAdminOfSchool(schoolId, adminUserId);

    // Verify student exists and belongs to school
    const student = await this.prisma.student.findUnique({
      where: { id: data.studentId },
    });
    if (!student) throw new NotFoundException('Student not found');
    if (student.school_id !== schoolId) {
      throw new ForbiddenException('Student does not belong to this school');
    }

    // Verify assessment exists and belongs to school
    const assessment = await this.prisma.assessment.findUnique({
      where: { id: data.assessmentId },
      include: {
        academic_year: { select: { school_id: true } },
        component: { include: { subject: true } },
      },
    });
    if (!assessment) throw new NotFoundException('Assessment not found');
    if (assessment.academic_year.school_id !== schoolId) {
      throw new ForbiddenException('Assessment does not belong to this school');
    }

    // Validate score doesn't exceed max score from assessment
    const maxScore = Number(assessment.max_score ?? 100);
    if (data.score > maxScore) {
      throw new BadRequestException(
        `Score cannot exceed maximum score of ${maxScore}`,
      );
    }

    const percentage = this.calculatePercentage(data.score, maxScore);
    const letterGrade =
      data.letterGrade || this.calculateLetterGrade(percentage);

    try {
      return await this.prisma.grade.create({
        data: {
          school_id: schoolId,
          student_id: data.studentId,
          assessment_id: data.assessmentId,
          subject_id: assessment.component.subject_id,
          score: data.score,
          percentage: percentage,
          letter_grade: letterGrade,
          remarks: data.remarks?.trim() || null,
          created_by: adminUserId,
        },
      });
    } catch (e: any) {
      if (e?.code === 'P2002') {
        throw new BadRequestException(
          'Grade already exists for this student and assessment',
        );
      }
      throw e;
    }
  }

  async bulkCreateGrades(
    schoolId: string,
    adminUserId: string,
    data: BulkCreateGradesDto,
  ) {
    await this.assertIsAdminOfSchool(schoolId, adminUserId);

    // Verify assessment exists
    const assessment = await this.prisma.assessment.findUnique({
      where: { id: data.assessmentId },
      include: {
        academic_year: { select: { school_id: true } },
        component: { include: { subject: true } },
      },
    });
    if (!assessment) throw new NotFoundException('Assessment not found');
    if (assessment.academic_year.school_id !== schoolId) {
      throw new ForbiddenException('Assessment does not belong to this school');
    }

    // Verify all students belong to school
    const studentIds = data.grades.map((g) => g.studentId);
    const students = await this.prisma.student.findMany({
      where: {
        id: { in: studentIds },
        school_id: schoolId,
      },
    });

    if (students.length !== studentIds.length) {
      throw new BadRequestException(
        'One or more students not found or do not belong to this school',
      );
    }

    const results: any[] = [];
    const errorDetails: Array<{
      studentId: string;
      message: string;
      statusCode: number;
    }> = [];
    const maxScore = Number(assessment.max_score ?? 100);
    const startTime = Date.now();

    this.logger.log(
      `Starting bulk grade creation for assessment ${data.assessmentId} with ${data.grades.length} grades`,
    );

    // Create grades with transaction support
    try {
      const gradesToCreate = data.grades.map((gradeData) => {
        if (gradeData.score > maxScore) {
          throw new BadRequestException(
            `Student ${gradeData.studentId}: Score ${gradeData.score} exceeds maximum score of ${maxScore}`,
          );
        }

        const percentage = this.calculatePercentage(gradeData.score, maxScore);
        const letterGrade =
          gradeData.letterGrade || this.calculateLetterGrade(percentage);

        return {
          school_id: schoolId,
          student_id: gradeData.studentId,
          assessment_id: data.assessmentId,
          subject_id: assessment.component.subject_id,
          score: gradeData.score,
          percentage: percentage,
          letter_grade: letterGrade,
          remarks: gradeData.remarks?.trim() || null,
          created_by: adminUserId,
        };
      });

      // Use transaction for atomic operations
      const createdGrades = await this.prisma.$transaction(
        gradesToCreate.map((gradeData) =>
          this.prisma.grade.create({ data: gradeData }),
        ),
      );

      results.push(...createdGrades);
      const duration = Date.now() - startTime;
      this.logger.log(
        `Bulk grade creation completed successfully. Created ${results.length} grades in ${duration}ms`,
      );
    } catch (e: any) {
      // If transaction fails, attempt individual creation to identify specific failures
      this.logger.warn(
        `Bulk transaction failed (${e?.message}), attempting individual grade creation for error tracking`,
      );

      for (const gradeData of data.grades) {
        try {
          if (gradeData.score > maxScore) {
            errorDetails.push({
              studentId: gradeData.studentId,
              message: `Score ${gradeData.score} exceeds maximum score of ${maxScore}`,
              statusCode: 400,
            });
            continue;
          }

          const percentage = this.calculatePercentage(
            gradeData.score,
            maxScore,
          );
          const letterGrade =
            gradeData.letterGrade || this.calculateLetterGrade(percentage);

          const grade = await this.prisma.grade.create({
            data: {
              school_id: schoolId,
              student_id: gradeData.studentId,
              assessment_id: data.assessmentId,
              subject_id: assessment.component.subject_id,
              score: gradeData.score,
              percentage: percentage,
              letter_grade: letterGrade,
              remarks: gradeData.remarks?.trim() || null,
              created_by: adminUserId,
            },
          });
          results.push(grade);
        } catch (innerE: any) {
          const errorInfo = this.formatGradeErrorMessage(
            gradeData.studentId,
            innerE,
          );
          errorDetails.push(errorInfo);
          this.logger.warn(
            `Failed to create grade for student
             ${gradeData.studentId}: 
             ${errorInfo.message} (${errorInfo.statusCode})`,
          );
        }
      }
    }

    return {
      created: results.length,
      failed: errorDetails.length,
      grades: results,
      errors: errorDetails.length > 0 ? errorDetails : undefined,
    };
  }

  private formatGradeErrorMessage(
    studentId: string,
    error: any,
  ): { studentId: string; message: string; statusCode: number } {
    let message: string;
    let statusCode: number;

    if (error?.code === 'P2002') {
      message = 'Grade already exists for this student and assessment';
      statusCode = 409; // Conflict
    } else if (error?.status === 400 || error?.code === 'INVALID_SCORE') {
      message = error?.message || 'Invalid score';
      statusCode = 400; // Bad Request
    } else if (error?.status === 404) {
      message = error?.message || 'Student not found';
      statusCode = 404; // Not Found
    } else if (error?.status === 403) {
      message = error?.message || 'Access forbidden';
      statusCode = 403; // Forbidden
    } else if (error?.message) {
      message = safeErrorMessage(error, 'Could not save this score');
      statusCode = 500; // Internal Server Error (generic database error)
    } else {
      message = 'Unknown error occurred';
      statusCode = 500;
    }

    return {
      studentId,
      message,
      statusCode,
    };
  }

  async getGrade(gradeId: string, adminUserId: string) {
    const grade = await this.prisma.grade.findUnique({
      where: { id: gradeId },
      include: {
        assessment: {
          include: {
            component: { include: { subject: true } },
          },
        },
      },
    });
    if (!grade) throw new NotFoundException('Grade not found');

    await this.assertIsAdminOfSchool(grade.school_id, adminUserId);
    return grade;
  }

  async updateGrade(
    gradeId: string,
    adminUserId: string,
    data: UpdateGradeDto,
  ) {
    const grade = await this.prisma.grade.findUnique({
      where: { id: gradeId },
      include: {
        assessment: {
          include: {
            component: true,
          },
        },
      },
    });
    if (!grade) throw new NotFoundException('Grade not found');

    await this.assertIsAdminOfSchool(grade.school_id, adminUserId);

    const updateData: any = {};

    if (data.score !== undefined) {
      const maxScore = Number(grade.assessment.max_score ?? 100);
      if (data.score > maxScore) {
        throw new BadRequestException(
          `Score cannot exceed maximum score of ${maxScore}`,
        );
      }
      updateData.score = data.score;
      updateData.percentage = this.calculatePercentage(data.score, maxScore);
      if (!data.letterGrade) {
        updateData.letter_grade = this.calculateLetterGrade(
          updateData.percentage,
        );
      }
    }

    if (data.letterGrade !== undefined) {
      updateData.letter_grade = data.letterGrade;
    }

    if (data.remarks !== undefined) {
      updateData.remarks = data.remarks?.trim() || null;
    }

    if (Object.keys(updateData).length === 0) {
      throw new BadRequestException('No fields to update');
    }

    return this.prisma.grade.update({
      where: { id: gradeId },
      data: updateData,
    });
  }

  async deleteGrade(gradeId: string, adminUserId: string) {
    const grade = await this.prisma.grade.findUnique({
      where: { id: gradeId },
    });
    if (!grade) throw new NotFoundException('Grade not found');

    await this.assertIsAdminOfSchool(grade.school_id, adminUserId);

    return this.prisma.grade.delete({
      where: { id: gradeId },
    });
  }

  // ==========================================
  // STUDENT ACADEMIC HISTORY
  // ==========================================

  async getStudentGrades(
    studentId: string,
    adminUserId: string,
    yearId?: string,
    termItemId?: string,
    subjectId?: string,
  ) {
    const student = await this.prisma.student.findUnique({
      where: { id: studentId },
    });
    if (!student) throw new NotFoundException('Student not found');

    await this.assertIsAdminOfSchool(student.school_id, adminUserId);

    return this.getStudentGradesInternal(
      student,
      yearId,
      termItemId,
      subjectId,
    );
  }

  async getStudentGradesForViewer(
    studentId: string,
    user: AuthenticatedUser,
    yearId?: string,
    termItemId?: string,
    subjectId?: string,
  ) {
    const student = await this.assertCanViewStudent(studentId, user);
    return this.getStudentGradesInternal(
      student,
      yearId,
      termItemId,
      subjectId,
    );
  }

  private async getStudentGradesInternal(
    student: any,
    yearId?: string,
    termItemId?: string,
    subjectId?: string,
  ) {
    const where: any = {
      student_id: student.id,
      school_id: student.school_id,
    };
    if (yearId && termItemId) {
      where.assessment = {
        academic_year_id: yearId,
        term_template_item_id: termItemId,
      };
    }
    if (subjectId) {
      where.subject_id = subjectId;
    }

    const grades = await this.prisma.grade.findMany({
      where: {
        student_id: student.id,
        assessment: {
          academic_year_id: yearId,
          term_template_item_id: termItemId,
        },
      },
      include: {
        assessment: {
          include: {
            component: { include: { subject: true } },
          },
        },
      },
    });

    // Sort by assessment date descending (manual sort since nested orderBy may not work)
    return grades.sort((a: any, b: any) => {
      const dateA = a.assessment?.date
        ? new Date(a.assessment.date).getTime()
        : 0;
      const dateB = b.assessment?.date
        ? new Date(b.assessment.date).getTime()
        : 0;
      return dateB - dateA;
    });
  }

  async getStudentAcademicSummary(
    studentId: string,
    adminUserId: string,
    yearId: string,
    termItemId: string,
  ) {
    const student = await this.prisma.student.findUnique({
      where: { id: studentId },
    });
    if (!student) throw new NotFoundException('Student not found');

    await this.assertIsAdminOfSchool(student.school_id, adminUserId);

    return this.getStudentAcademicSummaryInternal(student, yearId, termItemId);
  }

  async getStudentAcademicSummaryForViewer(
    studentId: string,
    user: AuthenticatedUser,
    yearId: string,
    termItemId: string,
  ) {
    const student = await this.assertCanViewStudent(studentId, user);
    return this.getStudentAcademicSummaryInternal(student, yearId, termItemId);
  }

  private async getStudentAcademicSummaryInternal(
    student: any,
    yearId: string,
    termItemId: string,
  ) {
    // Verify academic year exists
    const year = await this.prisma.academicYear.findUnique({
      where: { id: yearId },
    });
    if (!year) throw new NotFoundException('Academic year not found');
    if (year.school_id !== student.school_id) {
      throw new ForbiddenException(
        'Academic year does not belong to this school',
      );
    }

    // Verify term item exists and belongs to the academic year's term template
    const termItem = await this.prisma.termTemplateItem.findUnique({
      where: { id: termItemId },
    });
    if (!termItem)
      throw new NotFoundException('Term not found for given year and id');
    if (termItem.term_template_id !== year.term_template_id) {
      throw new NotFoundException(
        'Term item does not belong to the academic year template',
      );
    }

    // Get all grades for this student in this term (using assessment academic_year_id + term_template_item_id)
    const grades = await this.prisma.grade.findMany({
      where: {
        student_id: student.id,
        assessment: {
          academic_year_id: yearId,
          term_template_item_id: termItemId,
        },
      },
      include: {
        assessment: {
          include: {
            component: { include: { subject: true } },
          },
        },
      },
    });

    // Calculate subject averages
    const subjectAverages: Record<
      string,
      {
        subject: any;
        totalScore: number;
        totalWeight: number;
        average: number;
        grades: any[];
      }
    > = {};

    for (const grade of grades) {
      const subjectId = grade.subject_id;
      if (!subjectAverages[subjectId]) {
        subjectAverages[subjectId] = {
          subject: grade.assessment.component.subject,
          totalScore: 0,
          totalWeight: 0,
          average: 0,
          grades: [],
        };
      }

      const weightedScore =
        Number(grade.percentage) * Number(grade.assessment.weight);
      subjectAverages[subjectId].totalScore += weightedScore;
      subjectAverages[subjectId].totalWeight += Number(grade.assessment.weight);
      subjectAverages[subjectId].grades.push(grade);
    }

    // Calculate final averages
    const subjectResults = Object.values(subjectAverages).map((subj) => {
      const avg = subj.totalWeight > 0 ? subj.totalScore / subj.totalWeight : 0;
      const roundedAvg = Number(avg.toFixed(2));
      return {
        subject: subj.subject,
        average: roundedAvg,
        letterGrade:
          subj.totalWeight > 0 ? this.calculateLetterGrade(roundedAvg) : null,
        grades: subj.grades,
      };
    });

    // Calculate overall average
    const overallAverageRaw =
      subjectResults.length > 0
        ? subjectResults.reduce((sum, subj) => sum + subj.average, 0) /
        subjectResults.length
        : 0;

    const overallAverage = Number(overallAverageRaw.toFixed(2));

    return {
      student: {
        id: student.id,
        first_name: student.first_name,
        last_name: student.last_name,
        student_no: student.student_no,
      },
      term: {
        id: null,
        name: termItem.name,
        ordinal: termItem.ordinal || null,
      },
      academicYear: {
        id: year.id,
        name: year.name,
      },
      overallAverage,
      overallLetterGrade:
        subjectResults.length > 0
          ? this.calculateLetterGrade(overallAverage)
          : null,
      subjects: subjectResults,
      totalSubjects: subjectResults.length,
    };
  }

  // ==========================================
  // REPORT CARD GENERATION
  // ==========================================

  async generateReportCard(
    schoolId: string,
    adminUserId: string,
    data: GenerateReportCardDto,
  ) {
    await this.assertIsAdminOfSchool(schoolId, adminUserId);

    // Determine target students
    let targetStudentIds: string[] = [];

    if (data.studentId) {
      // Single student
      targetStudentIds = [data.studentId];
    } else if (data.studentIds) {
      // Multiple students
      targetStudentIds = data.studentIds;
    } else if (data.classroomDefinitionId) {
      // All students in classroom
      const enrollments = await this.prisma.studentEnrollment.findMany({
        where: {
          classroom_definition_id: data.classroomDefinitionId,
          academic_year_id: data.academicYearId,
          // Everyone in the class during the term, even if since promoted (report cards come after exams)
          ...attendedFilter(await this.termOf(data.academicYearId, data.termTemplateItemId)),
        },
        select: {
          student_id: true,
        },
      });
      targetStudentIds = enrollments.map((e: any) => e.student_id);
    }

    if (targetStudentIds.length === 0) {
      throw new BadRequestException('No students found for the specified criteria');
    }

    // Verify academic year and resolve term by name
    const year = await this.prisma.academicYear.findUnique({
      where: { id: data.academicYearId },
    });
    if (!year) throw new NotFoundException('Academic year not found');
    if (year.school_id !== schoolId) {
      throw new ForbiddenException(
        'Academic year does not belong to this school',
      );
    }

    // Verify term item exists and belongs to the year
    const termItem2 = await this.prisma.termTemplateItem.findUnique({
      where: { id: data.termTemplateItemId },
    });
    if (!termItem2)
      throw new NotFoundException('Term not found for given year and id');
    if (termItem2.term_template_id !== year.term_template_id) {
      throw new NotFoundException(
        'Term item does not belong to the academic year template',
      );
    }

    // Get school name
    const school = await this.prisma.school.findUnique({
      where: { id: schoolId },
      select: { name: true },
    });
    if (!school) throw new NotFoundException('School not found');

    // Generate report cards for all target students
    const results: any[] = [];
    const errors: Array<{ studentId: string; error: string }> = [];

    for (const studentId of targetStudentIds) {
      try {
        // Verify student
        const student = await this.prisma.student.findUnique({
          where: { id: studentId },
        });
        if (!student) {
          errors.push({
            studentId,
            error: 'Student not found',
          });
          continue;
        }
        if (student.school_id !== schoolId) {
          errors.push({
            studentId,
            error: 'Student does not belong to this school',
          });
          continue;
        }

        // Get academic summary
        const summary = await this.getStudentAcademicSummary(
          studentId,
          adminUserId,
          data.academicYearId,
          data.termTemplateItemId,
        );

        // Calculate rank if requested
        let rank: number | null = null;
        let totalStudents = 0;

        if (data.includeRank) {
          // Get all students in the same classroom definition for this term
          const enrollment = await this.prisma.studentEnrollment.findFirst(
            {
              where: {
                student_id: studentId,
                academic_year_id: data.academicYearId,
                ...attendedFilter(await this.termOf(data.academicYearId, data.termTemplateItemId)),
              },
              include: {
                classroom_definition: true,
              },
            },
          );

          if (enrollment) {
            // Get all active enrollments in the same classroom definition
            const classmates = await this.prisma.studentEnrollment.findMany({
              where: {
                classroom_definition_id: enrollment.classroom_definition_id,
                academic_year_id: data.academicYearId,
                ...attendedFilter(await this.termOf(data.academicYearId, data.termTemplateItemId)),
              },
              include: {
                student: true,
              },
            });

            totalStudents = classmates.length;

            // Calculate averages for all classmates
            const classAverages = await Promise.all(
              classmates.map(async (enr: any) => {
                const classSummary = await this.getStudentAcademicSummary(
                  enr.student_id,
                  adminUserId,
                  data.academicYearId,
                  data.termTemplateItemId,
                );
                return {
                  studentId: enr.student_id,
                  average: classSummary.overallAverage,
                };
              }),
            );

            // Sort by average descending
            classAverages.sort((a, b) => b.average - a.average);

            // Find rank
            const studentIndex = classAverages.findIndex(
              (c) => c.studentId === studentId,
            );
            rank = studentIndex >= 0 ? studentIndex + 1 : null;
          }
        }

        // Create report card record
        const reportCard = await this.prisma.reportCard.create({
          data: {
            school_id: schoolId,
            student_id: studentId,
            academic_year_id: data.academicYearId,
            term_template_item_id: data.termTemplateItemId,
            overall_average: summary.overallAverage,
            total_subjects: summary.totalSubjects,
            rank: rank,
            total_students: totalStudents,
            remarks: null,
            status: data.autoPublish ? 'published' : 'draft',
            generated_by: adminUserId,
            published_at: data.autoPublish ? new Date() : null,
          },
        });

        results.push({
          ...reportCard,
          summary,
        });
      } catch (error) {
        const errorMessage = error instanceof Error ? error.message : 'Unknown error';
        this.logger.error(`Failed to generate report card for student ${studentId}: ${errorMessage}`);
        errors.push({
          studentId,
          error: safeErrorMessage(error, 'Could not generate the report card'),
        });
      }
    }

    return {
      generated: results.length,
      errors: errors.length,
      reportCards: results,
      failed: errors,
    };
  }

  async getReportCard(reportCardId: string, adminUserId: string) {
    const reportCard = await this.prisma.reportCard.findUnique({
      where: { id: reportCardId },
      include: {
        student: {
          select: {
            id: true,
            first_name: true,
            last_name: true,
            student_no: true,
            avatar_url: true,
          },
        },
        school: {
          select: {
            name: true,
            logo_url: true,
          },
        },
      },
    });
    if (!reportCard) throw new NotFoundException('Report card not found');

    await this.assertIsAdminOfSchool(reportCard.school_id, adminUserId);

    // Get the academic summary using stored term template item id
    const summary = await this.getStudentAcademicSummary(
      reportCard.student_id,
      adminUserId,
      reportCard.academic_year_id,
      reportCard.term_template_item_id,
    );

    return {
      ...reportCard,
      summary,
    };
  }

  async listStudentReportCards(studentId: string, adminUserId: string) {
    const student = await this.prisma.student.findUnique({
      where: { id: studentId },
    });
    if (!student) throw new NotFoundException('Student not found');

    await this.assertIsAdminOfSchool(student.school_id, adminUserId);

    return this.listStudentReportCardsInternal(student);
  }

  async listStudentReportCardsForViewer(
    studentId: string,
    user: AuthenticatedUser,
  ) {
    const student = await this.assertCanViewStudent(studentId, user);
    return this.listStudentReportCardsInternal(student);
  }

  private async listStudentReportCardsInternal(student: any) {
    return this.prisma.reportCard.findMany({
      where: {
        student_id: student.id,
        school_id: student.school_id,
      },
      orderBy: {
        generated_at: 'desc',
      },
    });
  }

  async publishReportCard(reportCardId: string, adminUserId: string) {
    const reportCard = await this.prisma.reportCard.findUnique({
      where: { id: reportCardId },
    });
    if (!reportCard) throw new NotFoundException('Report card not found');

    await this.assertIsAdminOfSchool(reportCard.school_id, adminUserId);

    return this.prisma.reportCard.update({
      where: { id: reportCardId },
      data: {
        status: 'published',
        published_at: new Date(),
      },
    });
  }

  async listGradesForAssessmentAndClassroom(
    schoolId: string,
    adminUserId: string,
    assessmentId: string,
    classroomDefinitionId: string,
  ) {
    await this.assertIsAdminOfSchool(schoolId, adminUserId);

    // Find grades for the assessment and classroom
    return this.prisma.grade.findMany({
      where: {
        school_id: schoolId,
        assessment_id: assessmentId,
        student: {
          enrollments: {
            some: {
              classroom_definition_id: classroomDefinitionId,
              status: { in: ATTENDED_STATUSES },
            },
          },
        },
      },
      include: {
        assessment: true,
        student: true,
      },
      orderBy: { created_at: 'asc' },
    });
  }

  async listGradesForAssessment(
    schoolId: string,
    adminUserId: string,
    assessmentId: string,
  ) {
    await this.assertIsAdminOfSchool(schoolId, adminUserId);
    return this.prisma.grade.findMany({
      where: {
        school_id: schoolId,
        assessment_id: assessmentId,
      },
      include: {
        // assessment: true,
        student: true,
      },
      orderBy: { created_at: 'asc' },
    });
  }

  async getStudentResultsByIdentity(
    schoolId: string,
    adminUserId: string,
    yearId: string,
    termItemId: string,
    identity: string,
  ) {
    await this.assertIsAdminOfSchool(schoolId, adminUserId);

    if (!identity) {
      throw new BadRequestException(
        'Student identity (studentNo or regNo) is required',
      );
    }

    // Find student by student_no OR reg_no
    const student = await this.prisma.student.findFirst({
      where: {
        school_id: schoolId,
        OR: [{ student_no: identity }, { reg_no: identity }],
      },
    });
    if (!student) throw new NotFoundException('Student not found');

    // Get grades for this student in the specified year and term
    const grades = await this.getStudentGradesInternal(
      student,
      yearId,
      termItemId,
    );

    // Calculate subject-level weighted averages
    const subjectAverages: Record<
      string,
      { subject: any; totalScore: number; totalWeight: number }
    > = {};
    for (const g of grades) {
      const weight = Number(g.assessment?.weight ?? 1);
      const percentage = Number(g.percentage ?? 0);
      const subjectId = g.assessment?.component.subject?.id ?? 'unknown';
      if (!subjectAverages[subjectId]) {
        subjectAverages[subjectId] = {
          subject: g.assessment?.component.subject,
          totalScore: 0,
          totalWeight: 0,
        };
      }
      subjectAverages[subjectId].totalScore += percentage * weight;
      subjectAverages[subjectId].totalWeight += weight;
    }
    const subjectResults = Object.entries(subjectAverages).map(
      ([subjectId, agg]) => {
        const avg = agg.totalWeight > 0 ? agg.totalScore / agg.totalWeight : 0;
        return {
          subject: agg.subject,
          average: Number(avg.toFixed(2)),
          letterGrade: this.calculateLetterGrade(avg),
        };
      },
    );
    const overallAverageRaw =
      subjectResults.length > 0
        ? subjectResults.reduce((sum, subj) => sum + subj.average, 0) /
        subjectResults.length
        : 0;
    const overallAverage = Number(overallAverageRaw.toFixed(2));
    const overallLetterGrade =
      subjectResults.length > 0
        ? this.calculateLetterGrade(overallAverage)
        : null;

    return {
      student: {
        id: student.id,
        student_no: student.student_no,
        reg_no: student.reg_no,
        first_name: student.first_name,
        last_name: student.last_name,
      },
      academicYear: { id: yearId },
      term: { id: termItemId },
      grades: grades.map((g: any) => ({
        assessment: {
          id: g.assessment?.id,
          name: g.assessment?.name,
          type: g.assessment?.type,
          subject: g.assessment?.subject
            ? { id: g.assessment.subject.id, name: g.assessment.subject.name }
            : null,
          component: g.assessment?.component
            ? {
              id: g.assessment.component.id,
              name: g.assessment.component.name,
              subject: g.assessment.component.subject
                ? { id: g.assessment.component.subject.id, name: g.assessment.component.subject.name }
                : null,
              max_score: g.assessment?.max_score,
            }
            : null,
        },
        score: g.score,
        percentage: g.percentage,
        letter_grade: g.letter_grade,
        remarks: g.remarks,
      })),
      subjects: subjectResults,
      overallAverage,
      overallLetterGrade,
    };
  }

  async getResultsByClassroom(
    schoolId: string,
    adminUserId: string,
    yearId: string,
    termItemId: string,
    definitionId: string,
  ) {
    await this.assertIsAdminOfSchool(schoolId, adminUserId);

    // A class split into streams: the whole class, i.e. all its streams together
    const streams = await this.prisma.classroomDefinition.findMany({
      where: { parent_id: definitionId, school_id: schoolId },
      select: { id: true, name: true, stream_name: true },
    });
    const classIds = [definitionId, ...streams.map((st) => st.id)];
    const streamOf = new Map(streams.map((st) => [st.id, st.stream_name ?? st.name]));

    // 1. Everyone in the class during the term (marks can still be entered after promotion)
    const enrollments = await this.prisma.studentEnrollment.findMany({
      where: {
        academic_year_id: yearId,
        classroom_definition_id: { in: classIds },
        ...attendedFilter(await this.termOf(yearId, termItemId)),
      },
      include: {
        student: true,
      },
    });

    const studentIds = enrollments.map((e: any) => e.student_id);

    // 2. Get all grades for these students in the specified term/classroom
    const grades = await this.prisma.grade.findMany({
      where: {
        school_id: schoolId,
        student_id: { in: studentIds },
        assessment: {
          academic_year_id: yearId,
          term_template_item_id: termItemId,
          classroom_definition_id: { in: classIds },
        },
      },
      include: {
        student: true,
        assessment: {
          include: {
            component: {
              include: {
                subject: true,
              },
            },
          },
        },
      },
      orderBy: { created_at: 'asc' },
    });

    // 3. Group grades by student_id
    const gradesByStudent: Record<string, any[]> = {};
    for (const grade of grades) {
      if (!gradesByStudent[grade.student_id]) {
        gradesByStudent[grade.student_id] = [];
      }
      gradesByStudent[grade.student_id].push(grade);
    }

    // 5 (first). Assessments for this class (or all its streams) this term. Streams each have their
    // own copy of the same test; copies (same paper, name and type) become one column
    const allAssessments = await this.prisma.assessment.findMany({
      where: {
        academic_year_id: yearId,
        term_template_item_id: termItemId,
        classroom_definition_id: { in: classIds },
        component: {
          subject: {
            school_id: schoolId,
          },
        },
      },
      include: {
        component: {
          include: {
            subject: true,
          },
        },
      },
      orderBy: { date: 'desc' },
    });
    const columnOf = new Map<string, string>();
    const firstOfKind = new Map<string, string>();
    const assessments = allAssessments.filter((a) => {
      const kind = `${a.component_id}|${a.name}|${a.type}`;
      const first = firstOfKind.get(kind);
      columnOf.set(a.id, first ?? a.id);
      if (first) return false;
      firstOfKind.set(kind, a.id);
      return true;
    });

    // 4. Build result for every enrolled student (even if no grades)
    const results = enrollments.map((enrollment: any) => {
      const studentGrades = gradesByStudent[enrollment.student_id] || [];
      // Group by subject
      const subjectAverages: Record<
        string,
        { subject: any; totalScore: number; totalWeight: number }
      > = {};
      for (const g of studentGrades) {
        const weight = Number(g.assessment?.weight ?? 1);
        const percentage = Number(g.percentage ?? 0);
        // The subject is on the assessment's component (the assessment has none of its own)
        const subjectId = g.assessment?.component?.subject?.id ?? 'unknown';
        if (!subjectAverages[subjectId]) {
          subjectAverages[subjectId] = {
            subject: g.assessment?.component?.subject,
            totalScore: 0,
            totalWeight: 0,
          };
        }
        subjectAverages[subjectId].totalScore += percentage * weight;
        subjectAverages[subjectId].totalWeight += weight;
      }
      const subjectResults = Object.entries(subjectAverages).map(
        ([subjectId, agg]) => {
          const avg =
            agg.totalWeight > 0 ? agg.totalScore / agg.totalWeight : 0;
          return {
            subject: agg.subject,
            average: Number(avg.toFixed(2)),
            letterGrade: this.calculateLetterGrade(avg),
          };
        },
      );
      const overallAverageRaw =
        subjectResults.length > 0
          ? subjectResults.reduce((sum, subj) => sum + subj.average, 0) /
          subjectResults.length
          : 0;
      const overallAverage = Number(overallAverageRaw.toFixed(2));
      return {
        student: {
          id: enrollment.student.id,
          student_no: enrollment.student.student_no,
          reg_no: enrollment.student.reg_no,
          first_name: enrollment.student.first_name,
          last_name: enrollment.student.last_name,
        },
        /** Their stream, when the class is split into streams ("East") */
        stream: streamOf.get(enrollment.classroom_definition_id) ?? null,
        subjects: subjectResults,
        overallAverage,
        overallLetterGrade:
          subjectResults.length > 0
            ? this.calculateLetterGrade(overallAverage)
            : null,
        grades: studentGrades.map((g: any) => ({
          assessment: {
            // Each stream has its own copy of a test; they share one column (see below)
            id: columnOf.get(g.assessment?.id) ?? g.assessment?.id,
            name: g.assessment?.name,
            subject: g.assessment?.subject
              ? { id: g.assessment.subject.id, name: g.assessment.subject.name }
              : null,
            component: g.assessment?.component
              ? {
                id: g.assessment.component.id,
                name: g.assessment.component.name,
                subject: g.assessment.component.subject
                  ? { id: g.assessment.component.subject.id, name: g.assessment.component.subject.name }
                  : null,
              }
              : null,
          },
          score: g.score,
          percentage: g.percentage,
          letter_grade: g.letter_grade,
          remarks: g.remarks,
        })),
      };
    });

    return {
      assessments,
      results,
    };
  }

  // ==========================================
  // ASSESSMENT COMPONENT MANAGEMENT
  // ==========================================
  async createAssessmentComponent(
    schoolId: string,
    adminUserId: string,
    data: {
      subjectId: string;
      name: string;
      code?: string;
      type: ComponentType;
      weight: number;
      maxScore?: number;
      isActive?: boolean;
    },
  ) {
    await this.assertIsAdminOfSchool(schoolId, adminUserId);

    // Validate subject exists and belongs to school
    const subject = await this.prisma.subject.findUnique({
      where: { id: data.subjectId },
    });
    if (!subject) throw new NotFoundException('Subject not found');
    if (subject.school_id !== schoolId) {
      throw new ForbiddenException('Subject does not belong to this school');
    }

    // Check for duplicate component name/code for this subject
    const existing = await this.prisma.assessmentComponent.findFirst({
      where: {
        subject_id: data.subjectId,
        // Same name, or the same code when one is given (two papers without a code don't clash)
        OR: [
          { name: data.name.trim() },
          ...(data.code?.trim() ? [{ code: data.code.trim() }] : []),
        ],
        is_active: true,
      },
    });
    if (existing) {
      throw new BadRequestException(
        'A component with this name or code already exists for this subject',
      );
    }

    return this.prisma.assessmentComponent.create({
      data: {
        subject_id: data.subjectId,
        name: data.name.trim(),
        code: data.code?.trim() || null,
        type: data.type,
        is_active: data.isActive !== undefined ? data.isActive : true,
      },
    });
  }

  async listAssessmentComponents(
    subjectId: string,
    adminUserId: string,
  ) {
    // Verify subject exists and get school_id
    const subject = await this.prisma.subject.findUnique({
      where: { id: subjectId },
    });
    if (!subject) throw new NotFoundException('Subject not found');
    await this.assertIsAdminOfSchool(subject.school_id, adminUserId);

    return this.prisma.assessmentComponent.findMany({
      where: { subject_id: subjectId },
      orderBy: { name: 'asc' },
    });
  }

  async updateAssessmentComponent(
    componentId: string,
    adminUserId: string,
    data: {
      name?: string;
      code?: string;
      type?: ComponentType;
      weight?: number;
      maxScore?: number;
      isActive?: boolean;
    },
  ) {
    const component = await this.prisma.assessmentComponent.findUnique({
      where: { id: componentId },
      include: { subject: true },
    });
    if (!component) throw new NotFoundException('Assessment component not found');
    await this.assertIsAdminOfSchool(component.subject.school_id, adminUserId);

    const updateData: any = {};
    if (data.name !== undefined) updateData.name = data.name.trim();
    if (data.code !== undefined) updateData.code = data.code?.trim() || null;
    if (data.type !== undefined) updateData.type = data.type;
    if (data.isActive !== undefined) updateData.is_active = data.isActive;

    if (Object.keys(updateData).length === 0) {
      throw new BadRequestException('No fields to update');
    }

    return this.prisma.assessmentComponent.update({
      where: { id: componentId },
      data: updateData,
    });
  }

  /** The paper, checked to belong to this subject */
  private async paperOfSubject(subjectId: string, componentId: string) {
    const component = await this.prisma.assessmentComponent.findUnique({ where: { id: componentId } });
    if (!component || component.subject_id !== subjectId) throw new NotFoundException('Paper not found for this subject');
    return component;
  }

  async addSubjectPaper(
    schoolId: string,
    subjectId: string,
    adminUserId: string,
    data: { name: string; code?: string; type: ComponentType; isActive?: boolean },
  ) {
    const subject = await this.prisma.subject.findUnique({ where: { id: subjectId } });
    if (!subject || subject.school_id !== schoolId) throw new NotFoundException('Subject not found');
    if (!data.name?.trim()) throw new BadRequestException('Give the paper a name');
    // createAssessmentComponent checks membership and refuses a duplicate name or code
    return this.createAssessmentComponent(schoolId, adminUserId, {
      subjectId,
      name: data.name,
      code: data.code?.trim() || undefined,
      type: data.type,
      weight: 1,
      isActive: data.isActive,
    });
  }

  async updateSubjectPaper(
    subjectId: string,
    componentId: string,
    adminUserId: string,
    data: { name?: string; code?: string; type?: ComponentType },
  ) {
    await this.paperOfSubject(subjectId, componentId);
    if (data.name !== undefined && !data.name.trim()) throw new BadRequestException('Give the paper a name');
    if (data.name?.trim()) {
      const clash = await this.prisma.assessmentComponent.findFirst({
        where: { subject_id: subjectId, name: data.name.trim(), is_active: true, id: { not: componentId } },
      });
      if (clash) throw new BadRequestException(`This subject already has a paper called ${data.name.trim()}`);
    }
    return this.updateAssessmentComponent(componentId, adminUserId, { name: data.name, code: data.code, type: data.type });
  }

  async removeSubjectPaper(subjectId: string, componentId: string, adminUserId: string) {
    const paper = await this.paperOfSubject(subjectId, componentId);
    const others = await this.prisma.assessmentComponent.count({ where: { subject_id: subjectId, id: { not: componentId } } });
    if (others === 0) throw new BadRequestException('A subject needs at least one paper. Add another before removing this one.');
    const used = await this.prisma.assessment.count({ where: { component_id: componentId } });
    if (used > 0) {
      throw new BadRequestException(
        `${paper.name} has ${used} assessment${used === 1 ? '' : 's'}, so it can't be removed. Delete those assessments first.`,
      );
    }
    return this.deleteAssessmentComponent(componentId, adminUserId);
  }

  async deleteAssessmentComponent(
    componentId: string,
    adminUserId: string,
  ) {
    const component = await this.prisma.assessmentComponent.findUnique({
      where: { id: componentId },
      include: { subject: true },
    });
    if (!component) throw new NotFoundException('Assessment component not found');
    await this.assertIsAdminOfSchool(component.subject.school_id, adminUserId);

    // Check if there are assessments for this component
    const assessmentCount = await this.prisma.assessment.count({
      where: { component_id: componentId },
    });
    if (assessmentCount > 0) {
      throw new BadRequestException(
        'Cannot delete component with existing assessments',
      );
    }

    return this.prisma.assessmentComponent.delete({
      where: { id: componentId },
    });
  }

  async listAssessmentsByComponent(
    schoolId: string,
    adminUserId: string,
    componentId: string,
  ) {
    await this.assertIsAdminOfSchool(schoolId, adminUserId);

    // Verify component exists and belongs to a subject in this school
    const component = await this.prisma.assessmentComponent.findUnique({
      where: { id: componentId },
      include: { subject: true },
    });
    if (!component) throw new NotFoundException('Assessment component not found');
    if (component.subject.school_id !== schoolId) {
      throw new ForbiddenException('Component does not belong to this school');
    }

    const rows = await this.prisma.assessment.findMany({
      where: { component_id: componentId },
      include: {
        component: {
          include: {
            subject: {
              select: { id: true, name: true, code: true },
            },
          },
        },
        classroom_definition: {
          select: { id: true, name: true, level: true },
        },
        term_template_item: {
          select: { id: true, name: true, ordinal: true },
        },
      },
      orderBy: { date: 'desc' },
    });
    return rows;
  }
}
