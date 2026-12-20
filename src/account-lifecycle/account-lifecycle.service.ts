import { BadRequestException, ConflictException, ForbiddenException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { LifecycleAction, LifecycleEntity, Prisma } from '@prisma/client';
import { randomBytes, randomUUID } from 'crypto';
import * as bcrypt from 'bcrypt';
import { EmailService } from '../email/email.service';
import { PrismaService } from '../prisma/prisma.service';
import {
  canRestore,
  chatRetentionCutoff,
  closedEmail,
  daysLeftToRestore,
  purgeCutoff,
  removalBlockReason,
  roleChangeBlockReason,
  restoreDeadline,
} from './lifecycle.logic';

export interface Actor {
  id: string;
  role: string;
}

type Tx = Prisma.TransactionClient | PrismaService;

/**
 * Removing people from schools, deleting and restoring users and schools, and the
 * daily job that permanently closes them after 6 months. Nothing is erased: a closed
 * record stays in the database but can never be restored. See docs/SYSTEM_CHAT_PLAN.md, Phase 2b.
 */
/** How long sign-in records (with IP address and location) are kept */
export const SIGN_IN_RETENTION_DAYS = 90;
/** How long audit entries are kept */
export const AUDIT_RETENTION_YEARS = 2;

@Injectable()
export class AccountLifecycleService {
  private readonly logger = new Logger(AccountLifecycleService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly email: EmailService,
  ) {}

  private log(
    tx: Tx,
    data: {
      entity: LifecycleEntity;
      entity_id: string;
      action: LifecycleAction;
      actor_id?: string | null;
      school_id?: string | null;
      reason?: string | null;
      ticket_number?: number | null;
    },
  ) {
    return tx.accountLifecycleEvent.create({ data });
  }

  private requireReason(reason: string | undefined): string {
    const r = reason?.trim();
    if (!r) throw new BadRequestException('A reason is required');
    return r;
  }

  /** Active, non-deleted members whose role at this school is SCHOOL_ADMIN. */
  private async activeAdminIds(tx: Tx, schoolId: string): Promise<string[]> {
    const rows = await tx.schoolAdmin.findMany({
      where: {
        school_id: schoolId,
        role: 'SCHOOL_ADMIN',
        user: { is_active: true, deleted_at: null },
      },
      select: { user_id: true },
    });
    return rows.map((r) => r.user_id);
  }

  // ─── School admins: remove from school ─────────────────────────────────────

  /** Removes the person from this school only. Their account and other schools are untouched. */
  async removeFromSchool(actor: Actor, targetUserId: string, schoolId: string | null | undefined) {
    if (!schoolId) throw new ForbiddenException('School context is required');

    return this.prisma.$transaction(async (tx) => {
      if (actor.role !== 'SUPER_ADMIN') {
        const actorMembership = await tx.schoolAdmin.findUnique({
          where: { school_id_user_id: { school_id: schoolId, user_id: actor.id } },
        });
        if (!actorMembership) throw new ForbiddenException('Insufficient permissions for this school');
      }

      const membership = await tx.schoolAdmin.findUnique({
        where: { school_id_user_id: { school_id: schoolId, user_id: targetUserId } },
      });
      if (!membership) throw new NotFoundException('This person is not a member of this school');

      // Lock the school's admin memberships so two admins can't remove each other at once
      await tx.$queryRaw`SELECT 1 FROM "user_mgt"."SchoolAdmin" WHERE "school_id" = ${schoolId} FOR UPDATE`;
      const block = removalBlockReason({
        actorId: actor.id,
        targetId: targetUserId,
        targetRole: membership.role,
        activeAdminIds: await this.activeAdminIds(tx, schoolId),
      });
      if (block) throw new ConflictException(block);

      await tx.schoolAdmin.delete({ where: { id: membership.id } });
      // End their sessions so a token issued for this school stops working now
      await tx.session.updateMany({
        where: { user_id: targetUserId, is_active: true },
        data: { is_active: false, revoked_at: new Date(), ended_reason: 'REVOKED' },
      });
      await this.log(tx, {
        entity: 'USER',
        entity_id: targetUserId,
        school_id: schoolId,
        action: 'REMOVED_FROM_SCHOOL',
        actor_id: actor.id,
      });
      return { message: 'Removed from the school' };
    });
  }

  /** Changes a member's role at this school only (their other schools are unaffected). */
  async changeRole(actor: Actor, targetUserId: string, schoolId: string | null | undefined, newRole: string) {
    if (!schoolId) throw new ForbiddenException('School context is required');

    return this.prisma.$transaction(async (tx) => {
      if (actor.role !== 'SUPER_ADMIN') {
        const actorMembership = await tx.schoolAdmin.findUnique({
          where: { school_id_user_id: { school_id: schoolId, user_id: actor.id } },
        });
        if (!actorMembership) throw new ForbiddenException('Insufficient permissions for this school');
      }

      const membership = await tx.schoolAdmin.findUnique({
        where: { school_id_user_id: { school_id: schoolId, user_id: targetUserId } },
      });
      if (!membership) throw new NotFoundException('This person is not a member of this school');

      // Lock the school's memberships so two admins can't demote each other at once
      await tx.$queryRaw`SELECT 1 FROM "user_mgt"."SchoolAdmin" WHERE "school_id" = ${schoolId} FOR UPDATE`;
      const block = roleChangeBlockReason({
        actorId: actor.id,
        targetId: targetUserId,
        currentRole: membership.role,
        newRole,
        activeAdminIds: await this.activeAdminIds(tx, schoolId),
      });
      if (block) throw new ConflictException(block);

      await tx.schoolAdmin.update({ where: { id: membership.id }, data: { role: newRole as any } });
      await this.log(tx, {
        entity: 'USER',
        entity_id: targetUserId,
        school_id: schoolId,
        action: 'ROLE_CHANGED',
        actor_id: actor.id,
        reason: `${membership.role} -> ${newRole}`,
      });
      return { message: 'Role changed', role: newRole };
    });
  }

  /** Records that an existing account was added (back) to a school. Called by UsersService. */
  logAddedToSchool(tx: Tx, userId: string, schoolId: string, actorId?: string) {
    return this.log(tx, {
      entity: 'USER',
      entity_id: userId,
      school_id: schoolId,
      action: 'ADDED_TO_SCHOOL',
      actor_id: actorId,
    });
  }

  // ─── Support: delete ───────────────────────────────────────────────────────

  async deleteUser(actor: Actor, userId: string, reason?: string) {
    const why = this.requireReason(reason);
    if (actor.id === userId) throw new ConflictException("You can't delete your own account");
    const user = await this.prisma.user.findFirst({ where: { id: userId, deleted_at: null } });
    if (!user) throw new NotFoundException('User not found');

    const now = new Date();
    await this.prisma.$transaction(async (tx) => {
      await tx.user.update({
        where: { id: userId },
        data: { deleted_at: now, is_active: false, deleted_by: actor.id, deletion_reason: why },
      });
      await tx.session.updateMany({
        where: { user_id: userId, is_active: true },
        data: { is_active: false, revoked_at: now, ended_reason: 'REVOKED' },
      });
      await this.log(tx, { entity: 'USER', entity_id: userId, action: 'DELETED', actor_id: actor.id, reason: why });
    });
    return { message: 'User deleted. They can be restored until ' + restoreDeadline(now).toISOString().slice(0, 10) };
  }

  async deleteSchool(actor: Actor, schoolId: string, reason?: string) {
    const why = this.requireReason(reason);
    const school = await this.prisma.school.findFirst({ where: { id: schoolId, deleted_at: null } });
    if (!school) throw new NotFoundException('School not found');

    const now = new Date();
    await this.prisma.$transaction(async (tx) => {
      await tx.school.update({
        where: { id: schoolId },
        data: { deleted_at: now, is_active: false, deleted_by: actor.id, deletion_reason: why },
      });
      await this.log(tx, { entity: 'SCHOOL', entity_id: schoolId, action: 'DELETED', actor_id: actor.id, reason: why });
    });
    return { message: 'School deleted. It can be restored until ' + restoreDeadline(now).toISOString().slice(0, 10) };
  }

  // ─── Support: deleted lists and restore ────────────────────────────────────

  async listDeletedUsers(now = new Date()) {
    const users = await this.prisma.user.findMany({
      where: { deleted_at: { gte: purgeCutoff(now) }, closed_at: null },
      orderBy: { deleted_at: 'desc' },
      select: {
        id: true,
        email: true,
        first_name: true,
        last_name: true,
        role: true,
        deleted_at: true,
        deleted_by: true,
        deletion_reason: true,
        adminOf: { select: { role: true, school: { select: { id: true, name: true } } } },
      },
    });
    return users.map(({ adminOf, ...u }) => ({
      ...u,
      schools: adminOf.map((m) => ({ ...m.school, role: m.role })),
      restore_until: restoreDeadline(u.deleted_at!),
      days_left: daysLeftToRestore(u.deleted_at!, now),
    }));
  }

  async listDeletedSchools(now = new Date()) {
    const schools = await this.prisma.school.findMany({
      where: { deleted_at: { gte: purgeCutoff(now) }, closed_at: null },
      orderBy: { deleted_at: 'desc' },
      select: { id: true, name: true, code: true, email: true, deleted_at: true, deleted_by: true, deletion_reason: true },
    });
    return schools.map((s) => ({
      ...s,
      restore_until: restoreDeadline(s.deleted_at!),
      days_left: daysLeftToRestore(s.deleted_at!, now),
    }));
  }

  async restoreUser(actor: Actor, userId: string, reason?: string, ticketNumber?: number, now = new Date()) {
    const why = this.requireReason(reason);
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user || !user.deleted_at) throw new NotFoundException('No deleted user with this id');
    if (user.closed_at || !canRestore(user.deleted_at, now)) {
      throw new ConflictException("This account was permanently closed and can't be restored.");
    }

    // The old password can't be used again: they choose a new one from the email
    const resetToken = randomUUID();
    await this.prisma.$transaction(async (tx) => {
      await tx.user.update({
        where: { id: userId },
        data: {
          deleted_at: null,
          deleted_by: null,
          deletion_reason: null,
          is_active: true,
          password_hash: await bcrypt.hash(randomBytes(32).toString('hex'), 10),
          password_set_at: null,
          password_reset_token: resetToken,
          password_reset_expires: new Date(now.getTime() + 72 * 60 * 60 * 1000),
        },
      });
      await this.log(tx, {
        entity: 'USER',
        entity_id: userId,
        action: 'RESTORED',
        actor_id: actor.id,
        reason: why,
        ticket_number: ticketNumber ?? null,
      });
    });

    try {
      await this.email.sendSetPasswordEmail(user.email, user.first_name || 'there', resetToken, {
        reason: 'restored',
        expiresInHours: 72,
      });
    } catch (err) {
      this.logger.error(`Restored user ${userId} but the set-password email failed`, err as Error);
      return { message: 'User restored, but the set-password email failed. Send a reset link from System Users.' };
    }
    return { message: 'User restored. They have been emailed a link to set a new password.' };
  }

  async restoreSchool(actor: Actor, schoolId: string, reason?: string, ticketNumber?: number, now = new Date()) {
    const why = this.requireReason(reason);
    const school = await this.prisma.school.findUnique({ where: { id: schoolId } });
    if (!school || !school.deleted_at) throw new NotFoundException('No deleted school with this id');
    if (school.closed_at || !canRestore(school.deleted_at, now)) {
      throw new ConflictException("This school was permanently closed and can't be restored.");
    }

    await this.prisma.$transaction(async (tx) => {
      await tx.school.update({
        where: { id: schoolId },
        data: { deleted_at: null, deleted_by: null, deletion_reason: null, is_active: true },
      });
      await this.log(tx, {
        entity: 'SCHOOL',
        entity_id: schoolId,
        action: 'RESTORED',
        actor_id: actor.id,
        reason: why,
        ticket_number: ticketNumber ?? null,
      });
    });

    const admins = await this.prisma.user.findMany({
      where: { deleted_at: null, is_active: true, adminOf: { some: { school_id: schoolId, role: 'SCHOOL_ADMIN' } } },
      select: { email: true, first_name: true },
    });
    for (const a of admins) {
      await this.email
        .sendEmail({
          to: a.email,
          subject: `Access to ${school.name} has been restored`,
          text: `Hello ${a.first_name || ''},\n\n${school.name} has been restored on Atom. You and your staff can log in again.\n\nAtom Support`,
        })
        .catch((err) => this.logger.error(`Restore email to ${a.email} failed`, err as Error));
    }
    return { message: `School restored. ${admins.length} admin(s) notified.` };
  }

  // ─── Daily job: close accounts past the window, chat retention ─────────────

  /**
   * Permanently closes users and schools deleted more than 6 months ago, and deletes
   * assistant chats with no activity for 12 months. Safe to run repeatedly.
   *
   * Closing keeps every record (names, results, invoices, payments, logs). It only:
   * - sets `closed_at`, after which restore is refused for good;
   * - for users: moves the email to `closed_email` (so the address can be reused),
   *   replaces the password with a random one and clears reset/verification tokens,
   *   and ends any sessions.
   */
  async runDailyCleanup(now = new Date()) {
    const cutoff = purgeCutoff(now);

    const users = await this.prisma.user.findMany({
      where: { deleted_at: { lt: cutoff }, closed_at: null },
      select: { id: true, email: true },
    });
    for (const u of users) {
      await this.prisma.$transaction(async (tx) => {
        await tx.user.update({
          where: { id: u.id },
          data: {
            closed_at: now,
            closed_email: u.email,
            email: closedEmail(u.id),
            is_active: false,
            password_hash: await bcrypt.hash(randomBytes(32).toString('hex'), 10),
            verification_token: null,
            password_reset_token: null,
            password_reset_expires: null,
          },
        });
        await tx.session.updateMany({
          where: { user_id: u.id, is_active: true },
          data: { is_active: false, revoked_at: now, ended_reason: 'REVOKED' },
        });
        await this.log(tx, { entity: 'USER', entity_id: u.id, action: 'CLOSED' });
      });
    }

    const schools = await this.prisma.school.findMany({
      where: { deleted_at: { lt: cutoff }, closed_at: null },
      select: { id: true },
    });
    for (const sc of schools) {
      await this.prisma.$transaction(async (tx) => {
        await tx.school.update({ where: { id: sc.id }, data: { closed_at: now, is_active: false } });
        await this.log(tx, { entity: 'SCHOOL', entity_id: sc.id, action: 'CLOSED' });
      });
    }

    const chats = await this.prisma.chatConversation.deleteMany({
      where: { updated_at: { lt: chatRetentionCutoff(now) } },
    });

    // Sign-in records (IP address, location) are kept 90 days (activity plan decision)
    const sessions = await this.prisma.session.deleteMany({
      where: { created_at: { lt: new Date(now.getTime() - SIGN_IN_RETENTION_DAYS * 24 * 60 * 60 * 1000) } },
    });

    // Failed sign-ins are kept 90 days, like sign-ins
    const failedSignIns = await this.prisma.loginAttempt.deleteMany({
      where: { created_at: { lt: new Date(now.getTime() - SIGN_IN_RETENTION_DAYS * 24 * 60 * 60 * 1000) } },
    });

    // Audit entries are kept 2 years (the database refuses to delete newer ones)
    const audit = await this.prisma.auditEvent.deleteMany({
      where: { created_at: { lt: new Date(Date.UTC(now.getUTCFullYear() - AUDIT_RETENTION_YEARS, now.getUTCMonth(), now.getUTCDate())) } },
    });

    return {
      usersClosed: users.length,
      schoolsClosed: schools.length,
      chatsDeleted: chats.count,
      signInsDeleted: sessions.count,
      auditEntriesDeleted: audit.count,
      failedSignInsDeleted: failedSignIns.count,
    };
  }
}
