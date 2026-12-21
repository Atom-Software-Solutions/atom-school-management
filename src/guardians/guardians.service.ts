import { assertActingSchool } from '../common/request-context';
import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { IN_CLASS_NOW } from '../academics/enrollment-scope';
import { directoryWhere, smsStatus, studentCoverage, type DirectoryQuery } from './guardian-directory.logic';

@Injectable()
export class GuardiansService {
  constructor(private readonly prisma: PrismaService) {}

  private async assertIsAdminOfSchool(schoolId: string, userId: string) {
    assertActingSchool(schoolId);
    const rel = await this.prisma.schoolAdmin.findUnique({
      where: { school_id_user_id: { school_id: schoolId, user_id: userId } },
    });
    if (!rel) {
      throw new ForbiddenException('Insufficient permissions for this school');
    }
  }

  async listAll(schoolId: string, adminUserId: string) {
    await this.assertIsAdminOfSchool(schoolId, adminUserId);
    return this.prisma.guardian.findMany({
      where: { school_id: schoolId },
      orderBy: { created_at: 'desc' },
      include: {
        students: {
          include: {
            student: {
              select: {
                id: true,
                first_name: true,
                last_name: true,
                student_no: true,
                reg_no: true,
                email: true,
                phone: true,
              },
            },
          },
        },
      },
    });
  }

  /** A class with streams covers all its streams. */
  private async classAndStreams(schoolId: string, classId: string) {
    const cls = await this.prisma.classroomDefinition.findFirst({
      where: { id: classId, school_id: schoolId },
      select: { id: true, streams: { select: { id: true } } },
    });
    if (!cls) throw new NotFoundException('Class not found');
    return [cls.id, ...cls.streams.map((x) => x.id)];
  }

  /** One page of the school's guardians: searched, filtered and sorted by name on the server. */
  async directory(schoolId: string, userId: string, q: Omit<DirectoryQuery, 'classIds'> & { classId?: string }) {
    await this.assertIsAdminOfSchool(schoolId, userId);
    const classIds = q.classId ? await this.classAndStreams(schoolId, q.classId) : undefined;
    const where = directoryWhere(schoolId, { ...q, classIds }, IN_CLASS_NOW);
    const order = q.sortDesc ? 'desc' : 'asc';
    const [total, rows] = await Promise.all([
      this.prisma.guardian.count({ where }),
      this.prisma.guardian.findMany({
        where,
        orderBy: [{ last_name: order }, { first_name: order }, { id: 'asc' }],
        skip: (q.page - 1) * q.pageSize,
        take: q.pageSize,
        include: {
          students: {
            where: { student: { deleted_at: null } },
            orderBy: { created_at: 'asc' },
            include: {
              student: {
                select: {
                  id: true,
                  first_name: true,
                  last_name: true,
                  student_no: true,
                  reg_no: true,
                  enrollments: {
                    where: IN_CLASS_NOW,
                    orderBy: { start_date: 'desc' },
                    take: 1,
                    select: { classroom_definition: { select: { name: true } } },
                  },
                },
              },
            },
          },
        },
      }),
    ]);
    const items = rows.map((g) => ({
      ...g,
      sms_status: smsStatus(g),
      students: g.students.map(({ student, ...sg }) => {
        const { enrollments, ...rest } = student;
        return { ...sg, student: { ...rest, class_name: enrollments[0]?.classroom_definition.name ?? null } };
      }),
    }));
    return { items, total, page: q.page, pageSize: q.pageSize };
  }

  /** Students no message can reach (whole school, or one class): no guardian, no primary, or a primary without email. */
  async coverage(schoolId: string, userId: string, classId?: string) {
    await this.assertIsAdminOfSchool(schoolId, userId);
    const classIds = classId ? await this.classAndStreams(schoolId, classId) : undefined;
    const students = await this.prisma.student.findMany({
      where: {
        school_id: schoolId,
        deleted_at: null,
        // Current students only: in a class now (in the chosen class, when one is picked)
        enrollments: { some: { ...IN_CLASS_NOW, ...(classIds && { classroom_definition_id: { in: classIds } }) } },
      },
      select: {
        id: true,
        first_name: true,
        last_name: true,
        student_no: true,
        enrollments: {
          where: IN_CLASS_NOW,
          orderBy: { start_date: 'desc' },
          take: 1,
          select: { classroom_definition: { select: { name: true } } },
        },
        guardians: {
          select: { is_primary: true, guardian: { select: { id: true, first_name: true, last_name: true, email: true } } },
        },
      },
    });
    return studentCoverage(
      students.map(({ enrollments, ...s }) => ({ ...s, className: enrollments[0]?.classroom_definition.name ?? null })),
    );
  }

  async getOne(id: string, adminUserId: string) {
    const guardian = await this.prisma.guardian.findUnique({
      where: { id },
      include: {
        students: {
          include: {
            student: {
              select: {
                id: true,
                first_name: true,
                last_name: true,
                student_no: true,
                reg_no: true,
                email: true,
                phone: true,
              },
            },
          },
        },
      },
    });
    if (!guardian) throw new NotFoundException('Guardian not found');
    await this.assertIsAdminOfSchool(guardian.school_id, adminUserId);
    return guardian;
  }

  async create(
    data: {
      firstName: string;
      lastName: string;
      email?: string;
      phone?: string;
      students: { id: string; relation?: string; is_primary?: boolean }[];
    },
    adminUserId: string,
  ) {
    // Find school from first student
    const firstStudent = await this.prisma.student.findUnique({
      where: { id: data.students[0].id },
    });
    if (!firstStudent) throw new BadRequestException('Invalid student ID');
    await this.assertIsAdminOfSchool(firstStudent.school_id, adminUserId);

    // Ensure all students belong to same school
    const studentIds = data.students.map((s) => s.id);
    const students = await this.prisma.student.findMany({
      where: { id: { in: studentIds }, school_id: firstStudent.school_id },
    });
    if (students.length !== data.students.length) {
      throw new BadRequestException('All students must belong to the same school');
    }

    // Create guardian and link to students, enforcing single primary per student
    return this.prisma.$transaction(async (tx) => {
      const guardian = await tx.guardian.create({
        data: {
          school_id: firstStudent.school_id,
          first_name: data.firstName,
          last_name: data.lastName,
          email: data.email,
          phone: data.phone,
        },
      });
      for (const studentRel of data.students) {
        if (studentRel.is_primary) {
          // unset existing primary guardians for the student
          await tx.studentGuardian.updateMany({
            where: { student_id: studentRel.id, is_primary: true },
            data: { is_primary: false },
          });
        }
        await tx.studentGuardian.create({
          data: {
            student_id: studentRel.id,
            guardian_id: guardian.id,
            relation: studentRel.relation,
            is_primary: studentRel.is_primary ?? false,
          },
        });
      }
      return guardian;
    });
  }

  async update(
    id: string,
    data: {
      firstName?: string;
      lastName?: string;
      /** null clears it; undefined leaves it as it is */
      email?: string | null;
      phone?: string | null;
      /** true: no more SMS to this guardian; false: SMS again */
      smsOptOut?: boolean;
    },
    adminUserId: string,
  ) {
    const guardian = await this.prisma.guardian.findUnique({ where: { id } });
    if (!guardian) throw new NotFoundException('Guardian not found');
    await this.assertIsAdminOfSchool(guardian.school_id, adminUserId);

    const email = data.email === undefined ? guardian.email : data.email;
    const phone = data.phone === undefined ? guardian.phone : data.phone;
    if (!email && !phone) {
      throw new BadRequestException('Keep a phone number or an email address so the school can reach this guardian.');
    }

    return this.prisma.guardian.update({
      where: { id },
      data: {
        first_name: data.firstName ?? undefined,
        last_name: data.lastName ?? undefined,
        email,
        phone,
        ...(data.smsOptOut === undefined || data.smsOptOut === guardian.sms_opt_out
          ? {}
          : { sms_opt_out: data.smsOptOut, sms_opt_out_at: data.smsOptOut ? new Date() : null }),
      },
    });
  }

  async archive(id: string, adminUserId: string) {
    const guardian = await this.prisma.guardian.findUnique({ where: { id } });
    if (!guardian) throw new NotFoundException('Guardian not found');
    await this.assertIsAdminOfSchool(guardian.school_id, adminUserId);

    // Soft delete: you may want to add an is_active or deleted_at field for real archiving
    return this.prisma.guardian.update({
      where: { id },
      data: { email: null, phone: null }, // Example: anonymize contact info
    });
  }

  async addGuardianToStudent(
    studentId: string,
    adminUserId: string,
    data: {
      firstName: string;
      lastName: string;
      email?: string;
      phone?: string;
      relation?: string;
      is_primary?: boolean;
    },
  ) {
    // Find student and check admin rights
    const student = await this.prisma.student.findUnique({ where: { id: studentId } });
    if (!student || student.deleted_at) {
      throw new NotFoundException('Student not found');
    }
    await this.assertIsAdminOfSchool(student.school_id, adminUserId);
    if (!data.phone && !data.email) {
      throw new BadRequestException('Add a phone number or an email address so the school can reach this guardian.');
    }

    // Create guardian and link within a transaction to enforce single primary
    return this.prisma.$transaction(async (tx) => {
      // A student's first guardian is their primary contact
      const hasPrimary = await tx.studentGuardian.count({ where: { student_id: student.id, is_primary: true } });
      const isPrimary = data.is_primary ?? hasPrimary === 0;
      const guardian = await tx.guardian.create({
        data: {
          school_id: student.school_id,
          first_name: data.firstName,
          last_name: data.lastName,
          email: data.email,
          phone: data.phone,
        },
      });

      if (isPrimary) {
        // unset existing primary guardian for this student
        await tx.studentGuardian.updateMany({
          where: { student_id: student.id, is_primary: true },
          data: { is_primary: false },
        });
      }

      await tx.studentGuardian.create({
        data: {
          student_id: student.id,
          guardian_id: guardian.id,
          relation: data.relation,
          is_primary: isPrimary,
        },
      });

      return guardian;
    });
  }

  async delete(id: string, adminUserId: string) {
    // Find guardian and check admin rights
    const guardian = await this.prisma.guardian.findUnique({ where: { id } });
    if (!guardian) throw new NotFoundException('Guardian not found');
    await this.assertIsAdminOfSchool(guardian.school_id, adminUserId);

    // Delete related StudentGuardian and GuardianMessage records
    await this.prisma.studentGuardian.deleteMany({ where: { guardian_id: id } });
    await this.prisma.guardianMessage.deleteMany({ where: { guardian_id: id } });

    // Delete the guardian
    return this.prisma.guardian.delete({ where: { id } });
  }

  /**
   * Unlinks a guardian from one student; the guardian stays on their other children's records.
   * If they were the primary contact, the longest-linked remaining guardian takes over.
   */
  async removeFromStudent(studentId: string, guardianId: string, adminUserId: string) {
    const student = await this.prisma.student.findUnique({ where: { id: studentId } });
    if (!student || student.deleted_at) throw new NotFoundException('Student not found');
    await this.assertIsAdminOfSchool(student.school_id, adminUserId);

    const key = { student_id_guardian_id: { student_id: studentId, guardian_id: guardianId } };
    const link = await this.prisma.studentGuardian.findUnique({ where: key });
    if (!link) throw new NotFoundException('Guardian is not linked to this student');

    await this.prisma.$transaction(async (tx) => {
      await tx.studentGuardian.delete({ where: key });
      if (link.is_primary) {
        const next = await tx.studentGuardian.findFirst({ where: { student_id: studentId }, orderBy: { created_at: 'asc' } });
        if (next) await tx.studentGuardian.update({ where: { id: next.id }, data: { is_primary: true } });
      }
    });
    return { message: 'Guardian removed from this student' };
  }

  /** How a guardian is related to one student (Mother, Father, …). It's per student: one guardian can be different to each child. */
  async updateRelation(studentId: string, guardianId: string, relation: string, adminUserId: string) {
    const student = await this.prisma.student.findUnique({ where: { id: studentId } });
    if (!student || student.deleted_at) throw new NotFoundException('Student not found');
    await this.assertIsAdminOfSchool(student.school_id, adminUserId);
    const value = relation.trim();
    if (!value) throw new BadRequestException('Choose a relation');
    const key = { student_id_guardian_id: { student_id: studentId, guardian_id: guardianId } };
    const link = await this.prisma.studentGuardian.findUnique({ where: key });
    if (!link) throw new NotFoundException('Guardian is not linked to this student');
    return this.prisma.studentGuardian.update({ where: key, data: { relation: value.slice(0, 50) } });
  }

  async setPrimaryGuardian(studentId: string, guardianId: string, adminUserId: string) {
    // Check student exists and admin rights
    const student = await this.prisma.student.findUnique({ where: { id: studentId } });
    if (!student || student.deleted_at) {
      throw new NotFoundException('Student not found');
    }
    await this.assertIsAdminOfSchool(student.school_id, adminUserId);

    // Check guardian exists and is linked to student
    const studentGuardian = await this.prisma.studentGuardian.findUnique({
      where: {
        student_id_guardian_id: {
          student_id: studentId,
          guardian_id: guardianId,
        },
      },
    });
    if (!studentGuardian) {
      throw new NotFoundException('Guardian is not linked to this student');
    }

    // Unset all other primary guardians for this student, set this one as primary
    await this.prisma.$transaction([
      this.prisma.studentGuardian.updateMany({
        where: { student_id: studentId, is_primary: true },
        data: { is_primary: false },
      }),
      this.prisma.studentGuardian.update({
        where: {
          student_id_guardian_id: {
            student_id: studentId,
            guardian_id: guardianId,
          },
        },
        data: { is_primary: true },
      }),
    ]);
    return { message: 'Primary guardian set successfully' };
  }
}
