import { cleanStreamName, enrollTargetProblem, streamFullName } from './streams.logic';
import { safeErrorMessage } from '../common/errors/db-errors';
import { assertActingSchool } from '../common/request-context';
import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';

@Injectable()
export class ClassroomsService {
  private readonly logger = new Logger(ClassroomsService.name);

  constructor(private readonly prisma: PrismaService) { }

  private async assertIsAdminOfSchool(schoolId: string, userId: string) {
    let normalizedSchoolId = (schoolId ?? '').trim();
    const normalizedUserId = (userId ?? '').trim();

    // Guard against malformed URLs where the Swagger-style placeholder "{schoolId}" wasn't replaced properly.
    // We've seen values like: "<uuid>schoolId}" (i.e. only "{" got replaced), which will always fail the lookup.
    if (normalizedSchoolId.toLowerCase().endsWith('schoolid}')) {
      const match = normalizedSchoolId.match(
        /^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\{?schoolId\}$/i,
      );

      if (match?.[1]) {
        this.logger.warn(
          `Malformed schoolId param detected (trailing "schoolId}"). Normalizing from ${normalizedSchoolId} -> ${match[1]}`,
        );
        normalizedSchoolId = match[1];
      } else {
        throw new BadRequestException(
          `Malformed schoolId parameter: ${normalizedSchoolId}. Your request URL likely still contains a "{schoolId}" placeholder that wasn't substituted correctly.`,
        );
      }
    }

    assertActingSchool(normalizedSchoolId);
    const rel = await this.prisma.schoolAdmin.findUnique({
      where: {
        school_id_user_id: {
          school_id: normalizedSchoolId,
          user_id: normalizedUserId,
        },
      },
    });

    if (!rel) {
      // Helpful debug info (prints to console) to diagnose why a valid SCHOOL_ADMIN is getting 403.
      // We log:
      // - schoolId passed in the route
      // - userId from JWT
      // - all school_ids this user is an admin of (per SchoolAdmin)
      const userSchoolAdmins = await this.prisma.schoolAdmin.findMany({
        where: { user_id: normalizedUserId },
        select: { school_id: true },
      });
      const userSchoolIds = userSchoolAdmins.map((r) => r.school_id);

      this.logger.warn(
        `Insufficient permissions for this school. schoolId(route)=${normalizedSchoolId} userId(jwt)=${normalizedUserId} userSchoolIds(SchoolAdmin)=${JSON.stringify(userSchoolIds)}`,
      );
      console.warn('Insufficient permissions for this school (debug)', {
        schoolIdRoute: normalizedSchoolId,
        userIdJwt: normalizedUserId,
        userSchoolIds,
      });

      throw new ForbiddenException('Insufficient permissions for this school');
    }
  }

  /**
   * Handles Prisma unique constraint errors and converts them to user-friendly messages
   */
  private handlePrismaUniqueError(error: any, fieldName: string): never {
    if (error?.code === 'P2002' && Array.isArray(error?.meta?.target)) {
      const target = error.meta.target as string[];
      if (target.includes(fieldName)) {
        throw new BadRequestException(
          `A classroom definition with this ${fieldName} already exists for this school`,
        );
      }
    }
    throw error;
  }

  // Definitions
  async listDefinitions(schoolId: string, adminUserId: string) {
    await this.assertIsAdminOfSchool(schoolId, adminUserId);
    return this.prisma.classroomDefinition.findMany({
      where: { school_id: schoolId, is_archived: false },
      orderBy: [{ ordinal: 'asc' }, { name: 'asc' }],
      include: { class_teacher: { select: { id: true, first_name: true, last_name: true } } },
    });
  }

  async createDefinition(
    schoolId: string,
    adminUserId: string,
    data: { name: string; level?: string | null; ordinal: number },
  ) {
    await this.assertIsAdminOfSchool(schoolId, adminUserId);
    // Ensure ordinal is unique within the school (ignore archived definitions)
    const existingOrdinal = await this.prisma.classroomDefinition.findFirst({
      where: { school_id: schoolId, ordinal: data.ordinal, is_archived: false, parent_id: null },
    });
    if (existingOrdinal) {
      throw new BadRequestException(
        'A classroom definition with this ordinal already exists for this school',
      );
    }
    try {
      return await this.prisma.classroomDefinition.create({
        data: {
          school_id: schoolId,
          name: data.name.trim(),
          level: data.level?.trim() || null,
          ordinal: data.ordinal,
        },
      });
    } catch (e: any) {
      // Check for Prisma unique constraint error on name
      if (
        e?.code === 'P2002' &&
        Array.isArray(e?.meta?.target) &&
        e.meta.target.includes('name')
      ) {
        // Find the existing definition by name
        const existing = await this.prisma.classroomDefinition.findUnique({
          where: {
            school_id_name: { school_id: schoolId, name: data.name.trim() },
          },
        });
        if (existing && existing.is_archived && !existing.parent_id) {
          // Unarchive and update fields
          return await this.prisma.classroomDefinition.update({
            where: { id: existing.id },
            data: {
              is_archived: false,
              level: data.level?.trim() || null,
              ordinal: data.ordinal,
            },
          });
        }
      }
      this.handlePrismaUniqueError(e, 'name');
    }
  }

  async getDefinitionById(id: string, adminUserId: string) {
    const definition = await this.prisma.classroomDefinition.findUnique({ where: { id } });
    if (!definition)
      throw new NotFoundException('Classroom definition not found');

    await this.assertIsAdminOfSchool(definition.school_id, adminUserId);

    return definition;
  }

  async updateDefinitionById(
    id: string,
    adminUserId: string,
    data: {
      name?: string;
      level?: string | null;
      isArchived?: boolean;
      ordinal?: number;
      streamName?: string;
    },
  ) {
    const definition = await this.prisma.classroomDefinition.findUnique({ where: { id } });
    if (!definition)
      throw new NotFoundException('Classroom definition not found');

    await this.assertIsAdminOfSchool(definition.school_id, adminUserId);

    if (definition.parent_id) {
      return this.updateStream(definition, data);
    }

    const updateData: any = {};
    if (data.name !== undefined) {
      // Check for duplicate name if name is changing
      if (data.name.trim() !== definition.name) {
        const existing = await this.prisma.classroomDefinition.findUnique({
          where: {
            school_id_name: {
              school_id: definition.school_id,
              name: data.name.trim(),
            },
          },
        });
        if (existing) {
          throw new BadRequestException(
            'A classroom definition with this name already exists for this school',
          );
        }
      }
      updateData.name = data.name.trim();
    }
    if (data.level !== undefined) {
      updateData.level = data.level?.trim() || null;
    }
    if (data.ordinal !== undefined) {
      // If ordinal is changing, ensure no other (non-archived) definition in the same school uses it
      if (data.ordinal !== definition.ordinal) {
        const conflict = await this.prisma.classroomDefinition.findFirst({
          where: {
            school_id: definition.school_id,
            ordinal: data.ordinal,
            is_archived: false,
            parent_id: null,
            NOT: { id },
          },
        });
        if (conflict) {
          throw new BadRequestException(
            'A classroom definition with this ordinal already exists for this school',
          );
        }
      }
      updateData.ordinal = data.ordinal;
    }
    if (data.isArchived !== undefined) {
      updateData.is_archived = data.isArchived;
    }

    if (Object.keys(updateData).length === 0) {
      throw new BadRequestException('No fields to update');
    }

    if (updateData.is_archived === true) {
      await this.assertNoActiveStreams(id, definition.name);
    }

    try {
      return await this.prisma.$transaction(async (tx) => {
        const updated = await tx.classroomDefinition.update({ where: { id }, data: updateData });
        // A class's streams follow its name, ordinal and level ("S1 East" when S1 is renamed)
        const streams = await tx.classroomDefinition.findMany({ where: { parent_id: id } });
        for (const st of streams) {
          await tx.classroomDefinition.update({
            where: { id: st.id },
            data: {
              name: streamFullName(updated.name, st.stream_name ?? ''),
              ordinal: updated.ordinal,
              level: updated.level,
            },
          });
        }
        return updated;
      });
    } catch (e: any) {
      this.handlePrismaUniqueError(e, 'name');
    }
  }

  /** Streams: rename (streamName or name) or archive; ordinal and level come from the parent class. */
  private async updateStream(
    stream: { id: string; school_id: string; parent_id: string | null },
    data: { name?: string; streamName?: string; level?: string | null; isArchived?: boolean; ordinal?: number },
  ) {
    if (data.ordinal !== undefined || data.level !== undefined) {
      throw new BadRequestException("A stream's order and level come from its class. Change them on the class.");
    }
    const parent = await this.prisma.classroomDefinition.findUnique({ where: { id: stream.parent_id! } });
    if (!parent) throw new NotFoundException('Class not found');
    const updateData: Record<string, unknown> = {};
    const rawName = data.streamName ?? data.name;
    if (rawName !== undefined) {
      // Accept "East" or the full "S1 East"
      const given = rawName.trim();
      const streamName = cleanStreamName(
        given.toLowerCase().startsWith(`${parent.name.toLowerCase()} `) ? given.slice(parent.name.length) : given,
      );
      updateData.stream_name = streamName;
      updateData.name = streamFullName(parent.name, streamName);
    }
    if (data.isArchived !== undefined) updateData.is_archived = data.isArchived;
    if (Object.keys(updateData).length === 0) throw new BadRequestException('No fields to update');
    try {
      return await this.prisma.classroomDefinition.update({ where: { id: stream.id }, data: updateData });
    } catch (e: any) {
      this.handlePrismaUniqueError(e, 'name');
    }
  }

  /**
   * The teacher who manages a class (or stream), or null to clear it. Must be a teacher or
   * School Admin at the school. One teacher can manage several classes.
   */
  async setClassTeacher(classId: string, adminUserId: string, teacherId: string | null) {
    const cls = await this.prisma.classroomDefinition.findUnique({ where: { id: classId } });
    if (!cls || cls.is_archived) throw new NotFoundException('Class not found');
    await this.assertIsAdminOfSchool(cls.school_id, adminUserId);
    if (teacherId) {
      const member = await this.prisma.schoolAdmin.findUnique({
        where: { school_id_user_id: { school_id: cls.school_id, user_id: teacherId } },
        select: { role: true, user: { select: { is_active: true, deleted_at: true } } },
      });
      if (!member || member.user.deleted_at || !member.user.is_active) {
        throw new BadRequestException("That person isn't an active member of this school's staff");
      }
      if (member.role !== 'TEACHER' && member.role !== 'SCHOOL_ADMIN') {
        throw new BadRequestException('Only a teacher or a School Admin can be a class teacher');
      }
    }
    return this.prisma.classroomDefinition.update({
      where: { id: classId },
      data: { class_teacher_id: teacherId },
      include: { class_teacher: { select: { id: true, first_name: true, last_name: true } } },
    });
  }

  /** Adds a stream to a class: S1 + "East" -> "S1 East". The school must use streams. */
  async createStream(parentId: string, adminUserId: string, rawStreamName: string) {
    const parent = await this.prisma.classroomDefinition.findUnique({ where: { id: parentId } });
    if (!parent) throw new NotFoundException('Class not found');
    await this.assertIsAdminOfSchool(parent.school_id, adminUserId);
    if (parent.parent_id) throw new BadRequestException('A stream cannot have streams of its own');
    if (parent.is_archived) throw new BadRequestException('This class has been removed');
    const school = await this.prisma.school.findUnique({ where: { id: parent.school_id }, select: { uses_streams: true } });
    if (!school?.uses_streams) {
      throw new BadRequestException('Turn on streams in the School profile before adding streams');
    }
    const streamName = cleanStreamName(rawStreamName);
    const name = streamFullName(parent.name, streamName);

    // A class that already has students can't be split: they'd be left outside every stream
    const firstStream = (await this.prisma.classroomDefinition.count({ where: { parent_id: parent.id, is_archived: false } })) === 0;
    if (firstStream) {
      const enrolled = await this.prisma.studentEnrollment.count({
        where: { classroom_definition_id: parent.id, status: 'active', end_date: null, deleted_at: null },
      });
      if (enrolled > 0) {
        throw new BadRequestException(
          `${parent.name} has ${enrolled} enrolled student${enrolled === 1 ? '' : 's'}. Move them out of the class before splitting it into streams.`,
        );
      }
    }

    const existing = await this.prisma.classroomDefinition.findUnique({
      where: { school_id_name: { school_id: parent.school_id, name } },
    });
    if (existing) {
      if (existing.parent_id === parent.id && existing.is_archived) {
        // Bring back a removed stream with the same name
        return this.prisma.classroomDefinition.update({
          where: { id: existing.id },
          data: { is_archived: false, stream_name: streamName, ordinal: parent.ordinal, level: parent.level },
        });
      }
      throw new BadRequestException(`A class named ${name} already exists`);
    }
    return this.prisma.classroomDefinition.create({
      data: {
        school_id: parent.school_id,
        name,
        level: parent.level,
        ordinal: parent.ordinal,
        parent_id: parent.id,
        stream_name: streamName,
      },
    });
  }

  private async assertNoActiveStreams(classId: string, className: string) {
    const streams = await this.prisma.classroomDefinition.count({ where: { parent_id: classId, is_archived: false } });
    if (streams > 0) {
      throw new BadRequestException(`Remove the streams of ${className} before removing the class`);
    }
  }

  /** Students go into a stream once a class has streams. */
  private async assertCanEnrollInto(definition: { id: string; name: string; parent_id: string | null }) {
    const streams = definition.parent_id
      ? 0
      : await this.prisma.classroomDefinition.count({ where: { parent_id: definition.id, is_archived: false } });
    const problem = enrollTargetProblem(definition, streams);
    if (problem) throw new BadRequestException(problem);
  }

  async deleteDefinitionById(id: string, adminUserId: string) {
    const definition = await this.prisma.classroomDefinition.findUnique({ where: { id } });
    if (!definition)
      throw new NotFoundException('Classroom definition not found');

    await this.assertIsAdminOfSchool(definition.school_id, adminUserId);

    if (definition.is_archived)
      throw new BadRequestException('Classroom definition already deleted');
    if (!definition.parent_id) await this.assertNoActiveStreams(id, definition.name);

    return this.prisma.classroomDefinition.update({
      where: { id },
      data: { is_archived: true },
    });
  }

  // Offerings have been removed; enrollments operate directly on classroom definitions.

  // Enrollments
  async enrollStudent(
    yearId: string,
    definitionId: string,
    studentId: string,
    adminUserId: string,
    schoolId: string,
    startDate?: Date,
  ) {
    await this.assertIsAdminOfSchool(schoolId, adminUserId);
    const student = await this.prisma.student.findUnique({
      where: { id: studentId },
    });
    if (!student || student.school_id !== schoolId) {
      throw new ForbiddenException('Student not accessible for this school');
    }

    const year = await this.prisma.academicYear.findUnique({
      where: { id: yearId },
    });
    if (!year) throw new NotFoundException('Academic year not found');
    if (year.school_id !== schoolId)
      throw new ForbiddenException('Academic year not accessible');

    const definition = await this.prisma.classroomDefinition.findUnique({ where: { id: definitionId } });
    if (!definition || definition.school_id !== year.school_id)
      throw new ForbiddenException('Classroom definition not accessible');
    if (definition.is_archived)
      throw new BadRequestException('Classroom definition is archived');
    await this.assertCanEnrollInto(definition);

    const effectiveStartDate = startDate ?? new Date();

    if (year.start_date && effectiveStartDate < year.start_date) {
      throw new BadRequestException(
        'startDate must be within the academic year',
      );
    }
    if (year.end_date && effectiveStartDate > year.end_date) {
      throw new BadRequestException(
        'startDate must be within the academic year',
      );
    }

    // Ensure no active enrollment for this student in this academic year
    const existing = await this.prisma.studentEnrollment.findFirst({
      where: {
        student_id: studentId,
        academic_year_id: yearId,
        deleted_at: null,
        OR: [{ end_date: null }, { status: 'active' }],
      },
    });
    if (existing)
      throw new BadRequestException(
        'Student already has an active enrollment in this academic year',
      );

    // Disallow returning to same classroom definition in later years
    const priorSameClass = await this.prisma.studentEnrollment.findFirst({
      where: {
        student_id: studentId,
        status: { in: ['completed'] },
        classroom_definition_id: definitionId,
        academic_year: { start_date: { lt: year.start_date } },
      },
      include: { academic_year: true },
    });
    if (priorSameClass)
      throw new BadRequestException(
        'Student cannot return to the same classroom in a later academic year',
      );

    return this.prisma.studentEnrollment.create({
      data: {
        student_id: studentId,
        classroom_definition_id: definitionId,
        academic_year_id: yearId,
        start_date: effectiveStartDate,
        status: 'active',
      },
    });
  }

  async completeEnrollment(
    enrollmentId: string,
    adminUserId: string,
    schoolId: string,
    endDate?: Date,
    status: 'completed' | 'withdrawn' = 'completed',
  ) {
    await this.assertIsAdminOfSchool(schoolId, adminUserId);
    const enr = await this.prisma.studentEnrollment.findUnique({
      where: { id: enrollmentId },
      include: { academic_year: true },
    });
    if (!enr || enr.academic_year.school_id !== schoolId)
      throw new ForbiddenException('Enrollment not accessible');
    if (enr.end_date)
      throw new BadRequestException('Enrollment already closed');
    const effectiveEndDate = endDate ?? new Date();
    if (enr.start_date && effectiveEndDate < enr.start_date) {
      throw new BadRequestException('endDate cannot be before startDate');
    }
    return this.prisma.studentEnrollment.update({
      where: { id: enrollmentId },
      data: { end_date: effectiveEndDate, status },
    });
  }

  async updateEnrollmentStatus(
    enrollmentId: string,
    status: 'pending' | 'active' | 'completed' | 'withdrawn',
    adminUserId: string,
    schoolId: string,
  ) {
    await this.assertIsAdminOfSchool(schoolId, adminUserId);
    const enr = await this.prisma.studentEnrollment.findUnique({
      where: { id: enrollmentId },
      include: { academic_year: true },
    });
    if (!enr || enr.academic_year.school_id !== schoolId)
      throw new ForbiddenException('Enrollment not accessible');
    return this.prisma.studentEnrollment.update({
      where: { id: enrollmentId },
      data: { status },
    });
  }

  async deleteEnrollment(
    enrollmentId: string,
    adminUserId: string,
    schoolId: string,
    reason?: string,
  ) {
    await this.assertIsAdminOfSchool(schoolId, adminUserId);
    const enr = await this.prisma.studentEnrollment.findUnique({
      where: { id: enrollmentId },
      include: { academic_year: true },
    });
    if (!enr || enr.academic_year.school_id !== schoolId)
      throw new ForbiddenException('Enrollment not accessible');
    if (enr.deleted_at)
      throw new BadRequestException('Enrollment already deleted');
    const now = new Date();
    return this.prisma.studentEnrollment.update({
      where: { id: enrollmentId },
      data: {
        deleted_at: now,
        reason: reason ?? null,
        status: 'withdrawn',
        end_date: enr.end_date ?? now,
      },
    });
  }

  async bulkEnrollStudents(
    yearId: string,
    definitionId: string,
    enrollments: { studentId: string; startDate?: Date }[],
    adminUserId: string,
    schoolId: string,
  ) {
    await this.assertIsAdminOfSchool(schoolId, adminUserId);

    if (!enrollments || enrollments.length === 0) {
      throw new BadRequestException('No enrollments provided');
    }

    // Validate year and definition
    const year = await this.prisma.academicYear.findUnique({
      where: { id: yearId },
    });
    if (!year) throw new NotFoundException('Academic year not found');
    if (year.school_id !== schoolId)
      throw new ForbiddenException('Academic year not accessible');

    const definition = await this.prisma.classroomDefinition.findUnique({ where: { id: definitionId } });
    if (!definition || definition.school_id !== year.school_id)
      throw new ForbiddenException('Classroom definition not accessible');
    if (definition.is_archived)
      throw new BadRequestException('Classroom definition is archived');
    await this.assertCanEnrollInto(definition);

    const academicYearId = yearId;

    // Validate all students exist and belong to the school
    const studentIds = enrollments.map((e) => e.studentId);
    const students = await this.prisma.student.findMany({
      where: { id: { in: studentIds }, school_id: schoolId },
    });
    const foundStudentIds = students.map((s) => s.id);
    const missingStudents = studentIds.filter(
      (id) => !foundStudentIds.includes(id),
    );
    if (missingStudents.length > 0) {
      throw new BadRequestException(
        `Students not found or not accessible: ${missingStudents.join(', ')}`,
      );
    }

    // Check for existing active enrollments
    const existingEnrollments = await this.prisma.studentEnrollment.findMany({
      where: {
        student_id: { in: studentIds },
        academic_year_id: academicYearId,
        deleted_at: null,
        OR: [{ end_date: null }, { status: 'active' }],
      },
      include: { student: { select: { student_no: true } } },
    });
    if (existingEnrollments.length > 0) {
      const conflictingStudents = existingEnrollments.map(
        (e) => e.student.student_no,
      );
      throw new BadRequestException(
        `Students already have active enrollments in this academic year: ${conflictingStudents.join(', ')}`,
      );
    }

    // Check for returning to same classroom definition in later years
    const priorSameClassEnrollments = await this.prisma.studentEnrollment.findMany({
      where: {
        student_id: { in: studentIds },
        status: { in: ['completed'] },
        classroom_definition_id: definitionId,
        academic_year: { start_date: { lt: year.start_date } },
      },
      include: { student: { select: { student_no: true } } },
    });
    if (priorSameClassEnrollments.length > 0) {
      const conflictingStudents = priorSameClassEnrollments.map(
        (e) => e.student.student_no,
      );
      throw new BadRequestException(
        `Students cannot return to the same classroom in a later academic year: ${conflictingStudents.join(', ')}`,
      );
    }

    // Create enrollments in a transaction
    return await this.prisma.$transaction(async (tx: any) => {
      const createdEnrollments: any[] = [];
      const errors: { studentId: string; error: string }[] = [];

      for (const enrollment of enrollments) {
        try {
          const effectiveStartDate = enrollment.startDate ?? new Date();

          if (year.start_date && effectiveStartDate < year.start_date) {
            throw new BadRequestException(
              'startDate must be within the academic year',
            );
          }
          if (year.end_date && effectiveStartDate > year.end_date) {
            throw new BadRequestException(
              'startDate must be within the academic year',
            );
          }

          const created = await tx.studentEnrollment.create({
            data: {
              student_id: enrollment.studentId,
              classroom_definition_id: definitionId,
              academic_year_id: academicYearId,
              start_date: effectiveStartDate,
              status: 'active',
            },
          });
          createdEnrollments.push(created);
        } catch (error) {
          errors.push({
            studentId: enrollment.studentId,
            error: `Failed to enroll student ${enrollment.studentId}: ${safeErrorMessage(error, 'Unknown error')}`,
          });
        }
      }

      return {
        created: createdEnrollments.length,
        failed: errors.length,
        enrollments: createdEnrollments,
        errors,
      };
    });
  }
}
