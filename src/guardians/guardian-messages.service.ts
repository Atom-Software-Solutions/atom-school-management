import { safeErrorMessage } from '../common/errors/db-errors';
import { assertActingSchool } from '../common/request-context';
import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import type { GuardianMessage } from '@prisma/client';
import { EmailService } from '../email/email.service';
import { PrismaService } from '../prisma/prisma.service';
import { IN_CLASS_NOW } from '../academics/enrollment-scope';
import { SmsSendService } from '../sms/sms-send.service';
import type { SmsRecipientInput } from '../sms/sms-send.logic';
import { classRecipients, mapLimited, type ClassChannel, type RecipientMode } from './class-message-recipients';

/** Client's Idempotency-Key header: a retried SMS send with the same key doesn't send (or charge) twice. */
export interface SendOptions {
  idempotencyKey?: string;
}

/** How many emails go out at once for a class message */
const CLASS_SEND_CONCURRENCY = 5;

@Injectable()
export class GuardianMessagesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly emailService: EmailService,
    private readonly smsSend: SmsSendService,
  ) {}

  /** The message rows an SMS send saved for these guardians */
  private smsRows(schoolId: string, batchId: string, guardianIds?: string[]) {
    return this.prisma.guardianMessage.findMany({
      where: { school_id: schoolId, batch_id: batchId, ...(guardianIds ? { guardian_id: { in: guardianIds } } : {}) },
      orderBy: { created_at: 'asc' },
    });
  }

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
    opts: SendOptions = {},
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

    if (data.type === 'SMS') {
      const sms = await this.smsSend.send({
        schoolId: guardian.school_id,
        actorUserId: adminUserId,
        recipients: [
          {
            guardianId: guardian.id,
            name: `${guardian.first_name} ${guardian.last_name}`.trim(),
            phone: guardian.phone,
            optOut: guardian.sms_opt_out,
            studentId: data.studentId,
          },
        ],
        message: data.message,
        category: data.category,
        idempotencyKey: opts.idempotencyKey,
      });
      return (await this.smsRows(guardian.school_id, sms.batchId, [guardian.id]))[0];
    }

    const result = await this.sendEmailIfRequested(data.type, guardian.email ?? null, data.subject, data.message);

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
    opts: SendOptions = {},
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
    const primaryGuardianRelation = student.guardians.find((g) => g.is_primary);
    if (!primaryGuardianRelation) {
      throw new BadRequestException('Student does not have a primary guardian set');
    }

    const guardian = primaryGuardianRelation.guardian;

    if (data.type === 'SMS') {
      const sms = await this.smsSend.send({
        schoolId: student.school_id,
        actorUserId: adminUserId,
        recipients: [
          {
            guardianId: guardian.id,
            name: `${guardian.first_name} ${guardian.last_name}`.trim(),
            phone: guardian.phone,
            optOut: guardian.sms_opt_out,
            studentId: student.id,
            metadata: { isPrimary: true },
          },
        ],
        message: data.message,
        category: data.category,
        idempotencyKey: opts.idempotencyKey,
      });
      return this.smsRows(student.school_id, sms.batchId, [guardian.id]);
    }

    const result = await this.sendEmailIfRequested(data.type, guardian.email ?? null, data.subject, data.message);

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
    opts: SendOptions = {},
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

    if (data.type === 'SMS') {
      const sms = await this.smsSend.send({
        schoolId,
        actorUserId: adminUserId,
        recipients: guardians.map((g) => ({
          guardianId: g.id,
          name: `${g.first_name} ${g.last_name}`.trim(),
          phone: g.phone,
          optOut: g.sms_opt_out,
          studentId: data.studentId,
        })),
        message: data.message,
        category: data.category,
        idempotencyKey: opts.idempotencyKey,
      });
      return this.smsRows(schoolId, sms.batchId);
    }

    const messages: GuardianMessage[] = [];
    for (const guardian of guardians) {
      const result = await this.sendEmailIfRequested(data.type, guardian.email ?? null, data.subject, data.message);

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

  async listMessagesForGuardian(guardianId: string, adminUserId: string): Promise<GuardianMessage[]> {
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

  async getMessage(guardianId: string, messageId: string, adminUserId: string): Promise<GuardianMessage> {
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

  // ---- SMS preview ----

  /**
   * Who an SMS would reach and what it would cost, for the send dialog. Recipients are worked out
   * exactly as the matching send does: a list of guardians, a student's primary guardian, or a class.
   */
  async previewSms(
    schoolId: string,
    data: { message: string; guardianIds?: string[]; studentId?: string; classId?: string; mode?: RecipientMode },
    adminUserId: string,
  ) {
    await this.assertIsAdminOfSchool(schoolId, adminUserId);
    const targets = [data.guardianIds?.length, data.studentId, data.classId].filter(Boolean).length;
    if (targets > 1) throw new BadRequestException('Give one of guardianIds, studentId or classId');

    const name = (g: { first_name: string; last_name: string }) => `${g.first_name} ${g.last_name}`.trim();
    let recipients: SmsRecipientInput[] = [];
    let unreached: Array<{ studentId: string; name: string; reason: string }> = [];

    if (data.guardianIds?.length) {
      const ids = [...new Set(data.guardianIds)];
      const guardians = await this.prisma.guardian.findMany({ where: { id: { in: ids }, school_id: schoolId } });
      if (guardians.length !== ids.length) throw new BadRequestException('One or more guardians were not found');
      recipients = guardians.map((g) => ({ guardianId: g.id, name: name(g), phone: g.phone, optOut: g.sms_opt_out }));
    } else if (data.studentId) {
      const student = await this.prisma.student.findFirst({
        where: { id: data.studentId, school_id: schoolId },
        include: { guardians: { include: { guardian: true } } },
      });
      if (!student) throw new NotFoundException('Student not found');
      const primary = student.guardians.find((g) => g.is_primary)?.guardian;
      if (primary) recipients = [{ guardianId: primary.id, name: name(primary), phone: primary.phone, optOut: primary.sms_opt_out, studentId: student.id }];
      else
        unreached = [
          {
            studentId: student.id,
            name: `${student.first_name} ${student.last_name}`.trim(),
            reason: student.guardians.length ? 'No primary guardian' : 'No guardians',
          },
        ];
    } else if (data.classId) {
      const { students } = await this.studentsInClass(schoolId, data.classId);
      const picked = classRecipients(students, data.mode ?? 'primary', 'SMS');
      recipients = picked.recipients.map((r) => ({ guardianId: r.guardianId, name: r.name, phone: r.phone, optOut: r.optOut, studentId: r.students[0]?.id }));
      unreached = picked.unreached;
    }

    return { ...(await this.smsSend.preview({ schoolId, recipients, message: data.message })), unreached };
  }

  // ---- Messages to a whole class ----

  /** The guardians a class message reaches, and the students it can't reach (with why). */
  async previewClassMessage(schoolId: string, classId: string, mode: RecipientMode, adminUserId: string, channel: ClassChannel = 'Email') {
    await this.assertIsAdminOfSchool(schoolId, adminUserId);
    const { className, students } = await this.studentsInClass(schoolId, classId);
    return { className, studentCount: students.length, channel, ...classRecipients(students, mode, channel) };
  }

  /** Emails every recipient of a class message and records each one in their message history. */
  async sendClassMessage(
    schoolId: string,
    data: { classId: string; mode: RecipientMode; channel?: ClassChannel; subject?: string; message: string; category?: string },
    adminUserId: string,
    opts: SendOptions = {},
  ) {
    await this.assertIsAdminOfSchool(schoolId, adminUserId);
    const channel = data.channel ?? 'Email';
    const { className, students } = await this.studentsInClass(schoolId, data.classId);
    const { recipients, unreached } = classRecipients(students, data.mode, channel);
    if (!recipients.length) {
      throw new BadRequestException(`Nobody in ${className} can be reached: no guardian with ${channel === 'SMS' ? 'a phone number' : 'an email address'}.`);
    }

    if (channel === 'SMS') {
      const sms = await this.smsSend.send({
        schoolId,
        actorUserId: adminUserId,
        recipients: recipients.map((r) => ({
          guardianId: r.guardianId,
          name: r.name,
          phone: r.phone,
          optOut: r.optOut,
          // The message is about a class; one of their children in it, for the history
          studentId: r.students[0]?.id,
          metadata: { classId: data.classId, className, studentIds: r.students.map((x) => x.id) },
        })),
        message: data.message,
        category: data.category,
        idempotencyKey: opts.idempotencyKey,
      });
      return {
        className,
        channel,
        sent: sms.sent,
        failed: sms.failed,
        unconfirmed: sms.unconfirmed,
        creditsUsed: sms.creditsUsed,
        creditsHeld: sms.creditsHeld,
        unreached,
      };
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
                guardian: { select: { id: true, first_name: true, last_name: true, email: true, phone: true, sms_opt_out: true } },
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
