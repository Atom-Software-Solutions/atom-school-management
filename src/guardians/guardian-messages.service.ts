import { safeErrorMessage } from '../common/errors/db-errors';
import { assertActingSchool } from '../common/request-context';
import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import type { GuardianMessage } from '@prisma/client';
import { EmailService } from '../email/email.service';
import { PrismaService } from '../prisma/prisma.service';
import { IN_CLASS_NOW } from '../academics/enrollment-scope';
import { classRecipients, mapLimited, type RecipientMode } from './class-message-recipients';

/** How many emails go out at once for a class message */
const CLASS_SEND_CONCURRENCY = 5;

@Injectable()
export class GuardianMessagesService {
    constructor(
        private readonly prisma: PrismaService,
        private readonly emailService: EmailService,
    ) { }

    private async assertIsAdminOfSchool(schoolId: string, userId: string) {
        assertActingSchool(schoolId);
        const rel = await this.prisma.schoolAdmin.findUnique({
            where: { school_id_user_id: { school_id: schoolId, user_id: userId } },
        });
        if (!rel) {
            throw new ForbiddenException('Insufficient permissions for this school');
        }
    }

    private async sendEmailIfRequested(
        type: string,
        guardianEmail: string | null,
        subject: string | undefined,
        message: string,
    ): Promise<{ status: 'sent' | 'pending' | 'failed'; metadata?: Record<string, unknown> }> {
        if (type !== 'Email') {
            return { status: 'pending', metadata: { channel: type } };
        }

        if (!guardianEmail) {
            return {
                status: 'failed',
                metadata: { error: 'Guardian does not have an email address', channel: type },
            };
        }

        const emailSubject = subject?.trim() || 'SchoolPay+ Notification';
        try {
            await this.emailService.sendEmail({
                to: guardianEmail,
                subject: emailSubject,
                text: message,
            });
            return { status: 'sent', metadata: { channel: type } };
        } catch (error) {
            return {
                status: 'failed',
                metadata: {
                    error: safeErrorMessage(error, 'Could not send the message'),
                    channel: type,
                },
            };
        }
    }

    async sendMessageToGuardian(
        guardianId: string,
        adminUserId: string,
        data: {
            type: string;
            category?: string;
            subject?: string;
            message: string;
            studentId?: string;
        },
    ): Promise<GuardianMessage> {
        const guardian = await this.prisma.guardian.findUnique({ where: { id: guardianId } });
        if (!guardian) {
            throw new NotFoundException('Guardian not found');
        }

        await this.assertIsAdminOfSchool(guardian.school_id, adminUserId);

        if (data.studentId) {
            const student = await this.prisma.student.findUnique({ where: { id: data.studentId } });
            if (!student || student.school_id !== guardian.school_id) {
                throw new BadRequestException('Invalid studentId for this guardian');
            }
        }

        const result = await this.sendEmailIfRequested(
            data.type,
            guardian.email ?? null,
            data.subject,
            data.message,
        );

        return this.prisma.guardianMessage.create({
            data: {
                school_id: guardian.school_id,
                guardian_id: guardian.id,
                student_id: data.studentId,
                type: data.type,
                category: data.category,
                subject: data.subject,
                message: data.message,
                status: result.status,
                sent_at: result.status === 'sent' ? new Date() : undefined,
                metadata: result.metadata as any,
            },
        });
    }

    async sendMessageToStudentGuardians(
        studentId: string,
        adminUserId: string,
        data: {
            type: string;
            category?: string;
            subject?: string;
            message: string;
            studentId?: string;
        },
    ): Promise<GuardianMessage[]> {
        const student = await this.prisma.student.findUnique({
            where: { id: studentId },
            include: {
                guardians: {
                    include: { guardian: true },
                },
            },
        });
        if (!student) {
            throw new NotFoundException('Student not found');
        }

        await this.assertIsAdminOfSchool(student.school_id, adminUserId);

        if (!student.guardians.length) {
            throw new BadRequestException('Student has no linked guardians');
        }

        // Find the primary guardian (assuming is_primary field exists)
        const primaryGuardianRelation = student.guardians.find(g => g.is_primary);
        if (!primaryGuardianRelation) {
            throw new BadRequestException('Student does not have a primary guardian set');
        }

        const guardian = primaryGuardianRelation.guardian;

        const result = await this.sendEmailIfRequested(
            data.type,
            guardian.email ?? null,
            data.subject,
            data.message,
        );

        const record = await this.prisma.guardianMessage.create({
            data: {
                school_id: student.school_id,
                guardian_id: guardian.id,
                student_id: student.id,
                type: data.type,
                category: data.category,
                subject: data.subject,
                message: data.message,
                status: result.status,
                sent_at: result.status === 'sent' ? new Date() : undefined,
                metadata: {
                    ...(result.metadata as any),
                    isPrimary: true,
                },
            },
        });

        return [record];
    }

    async bulkSendMessages(
        data: {
            guardianIds: string[];
            type: string;
            category?: string;
            subject?: string;
            message: string;
            studentId?: string;
        },
        adminUserId: string,
    ): Promise<GuardianMessage[]> {
        const guardians = await this.prisma.guardian.findMany({
            where: { id: { in: data.guardianIds } },
        });

        if (guardians.length !== data.guardianIds.length) {
            throw new BadRequestException('One or more guardians were not found');
        }

        const schoolId = guardians[0].school_id;
        for (const guardian of guardians) {
            if (guardian.school_id !== schoolId) {
                throw new BadRequestException('All guardians must belong to the same school');
            }
        }

        await this.assertIsAdminOfSchool(schoolId, adminUserId);

        const messages: GuardianMessage[] = [];
        for (const guardian of guardians) {
            const result = await this.sendEmailIfRequested(
                data.type,
                guardian.email ?? null,
                data.subject,
                data.message,
            );

            const record = await this.prisma.guardianMessage.create({
                data: {
                    school_id: schoolId,
                    guardian_id: guardian.id,
                    student_id: data.studentId,
                    type: data.type,
                    category: data.category,
                    subject: data.subject,
                    message: data.message,
                    status: result.status,
                    sent_at: result.status === 'sent' ? new Date() : undefined,
                    metadata: result.metadata as any,
                },
            });
            messages.push(record);
        }

        return messages;
    }

    async listMessagesForGuardian(
        guardianId: string,
        adminUserId: string,
    ): Promise<GuardianMessage[]> {
        const guardian = await this.prisma.guardian.findUnique({ where: { id: guardianId } });
        if (!guardian) {
            throw new NotFoundException('Guardian not found');
        }

        await this.assertIsAdminOfSchool(guardian.school_id, adminUserId);

        return this.prisma.guardianMessage.findMany({
            where: { guardian_id: guardianId },
            orderBy: { created_at: 'desc' },
        });
    }

    async getMessage(
        guardianId: string,
        messageId: string,
        adminUserId: string,
    ): Promise<GuardianMessage> {
        const guardian = await this.prisma.guardian.findUnique({ where: { id: guardianId } });
        if (!guardian) {
            throw new NotFoundException('Guardian not found');
        }

        await this.assertIsAdminOfSchool(guardian.school_id, adminUserId);

        const message = await this.prisma.guardianMessage.findUnique({
            where: { id: messageId },
        });
        if (!message || message.guardian_id !== guardianId) {
            throw new NotFoundException('Message not found');
        }
        return message;
    }

    // ---- Messages to a whole class ----

    /** The guardians a class message reaches, and the students it can't reach (with why). */
    async previewClassMessage(schoolId: string, classId: string, mode: RecipientMode, adminUserId: string) {
        await this.assertIsAdminOfSchool(schoolId, adminUserId);
        const { className, students } = await this.studentsInClass(schoolId, classId);
        return { className, studentCount: students.length, ...classRecipients(students, mode) };
    }

    /** Emails every recipient of a class message and records each one in their message history. */
    async sendClassMessage(
        schoolId: string,
        data: { classId: string; mode: RecipientMode; subject: string; message: string; category?: string },
        adminUserId: string,
    ) {
        await this.assertIsAdminOfSchool(schoolId, adminUserId);
        const { className, students } = await this.studentsInClass(schoolId, data.classId);
        const { recipients, unreached } = classRecipients(students, data.mode);
        if (!recipients.length) {
            throw new BadRequestException(`Nobody in ${className} can be reached: no guardian with an email address.`);
        }

        const results = await mapLimited(recipients, CLASS_SEND_CONCURRENCY, async (r) => {
            const result = await this.sendEmailIfRequested('Email', r.email, data.subject, data.message);
            await this.prisma.guardianMessage.create({
                data: {
                    school_id: schoolId,
                    guardian_id: r.guardianId,
                    // The message is about a class; one of their children in it, for the history
                    student_id: r.students[0]?.id,
                    type: 'Email',
                    category: data.category,
                    subject: data.subject,
                    message: data.message,
                    status: result.status,
                    sent_at: result.status === 'sent' ? new Date() : undefined,
                    metadata: { ...(result.metadata ?? {}), classId: data.classId, className, studentIds: r.students.map((x) => x.id) } as any,
                },
            });
            return { guardianId: r.guardianId, name: r.name, email: r.email, status: result.status };
        });

        return {
            className,
            sent: results.filter((r) => r.status === 'sent').length,
            failed: results.filter((r) => r.status === 'failed'),
            unreached,
        };
    }

    /** Students in the class now (a class with streams includes all its streams), with their guardians. */
    private async studentsInClass(schoolId: string, classId: string) {
        const cls = await this.prisma.classroomDefinition.findFirst({
            where: { id: classId, school_id: schoolId },
            select: { id: true, name: true, streams: { select: { id: true } } },
        });
        if (!cls) throw new NotFoundException('Class not found');
        const enrollments = await this.prisma.studentEnrollment.findMany({
            where: { classroom_definition_id: { in: [cls.id, ...cls.streams.map((x) => x.id)] }, ...IN_CLASS_NOW, student: { deleted_at: null } },
            select: {
                student: {
                    select: {
                        id: true,
                        first_name: true,
                        last_name: true,
                        guardians: {
                            select: {
                                is_primary: true,
                                guardian: { select: { id: true, first_name: true, last_name: true, email: true } },
                            },
                        },
                    },
                },
            },
        });
        const seen = new Set<string>();
        const students = enrollments
            .map((e) => e.student)
            .filter((s) => !seen.has(s.id) && seen.add(s.id))
            .map((s) => ({ id: s.id, name: `${s.first_name} ${s.last_name}`.trim(), guardians: s.guardians }));
        return { className: cls.name, students };
    }
}
