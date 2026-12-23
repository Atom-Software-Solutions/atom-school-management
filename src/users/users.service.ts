import { assertActingSchool } from '../common/request-context';
import { Injectable, NotFoundException, ConflictException, ForbiddenException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import * as bcrypt from 'bcrypt';
import { randomUUID } from 'crypto';
import { EmailService } from '../email/email.service';
import { AccountLifecycleService } from '../account-lifecycle/account-lifecycle.service';
import { PrismaService } from '../prisma/prisma.service';
import { CreateUserDto } from './dto/create-user.dto';
import { UpdateUserDto } from './dto/update-user.dto';
import { UserResponse, UserWithPassword } from './interfaces/user-response.interface';
import { classifyEmail, type EmailLookup } from './email-lookup.logic';

/** How long a "set your password" link for a new account stays valid. */
const SET_PASSWORD_LINK_HOURS = 72;

/** Roles that belong to a school's staff and get a SchoolAdmin membership row. */
export const SCHOOL_STAFF_ROLES: string[] = ['SCHOOL_ADMIN', 'TEACHER', 'BURSAR'];

@Injectable()
export class UsersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly emailService: EmailService,
    private readonly lifecycle: AccountLifecycleService,
  ) {}

  private async assertIsAdminOfSchool(schoolId: string, userId: string) {
    assertActingSchool(schoolId);
    const rel = await this.prisma.schoolAdmin.findUnique({
      where: { school_id_user_id: { school_id: schoolId, user_id: userId } },
    });
    if (!rel) {
      throw new ForbiddenException('Insufficient permissions for this school');
    }
  }

  async create(
    createUserDto: CreateUserDto,
    tenantId?: string | null,
    creatorUserId?: string,
    creatorRole?: string,
  ): Promise<UserResponse & { set_password_email_sent?: boolean; linked_existing?: true }> {
    // Only a SUPER_ADMIN may create another SUPER_ADMIN
    if (creatorUserId && createUserDto.role === 'SUPER_ADMIN' && creatorRole !== 'SUPER_ADMIN') {
      throw new ForbiddenException('Only a super admin can create super admin users');
    }

    // School admins may only create users for a school they belong to
    if (creatorUserId && creatorRole !== 'SUPER_ADMIN') {
      if (!tenantId) {
        throw new ForbiddenException('School context is required');
      }
      await this.assertIsAdminOfSchool(tenantId, creatorUserId);
    }

    // Validate email format
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!emailRegex.test(createUserDto.email)) {
      throw new ConflictException('Invalid email format');
    }

    // Check if user with email already exists
    const existingUser = await this.prisma.user.findUnique({
      where: { email: createUserDto.email },
    });

    if (existingUser) {
      if (existingUser.deleted_at) {
        throw new ConflictException('This email belongs to a deleted account. Contact support to restore it.');
      }
      // An existing staff account (e.g. someone removed earlier, or who works at another
      // school) is linked to this school instead of failing.
      if (tenantId && SCHOOL_STAFF_ROLES.includes(createUserDto.role)) {
        return this.linkExistingToSchool(existingUser, createUserDto.role, tenantId, creatorUserId);
      }
      throw new ConflictException('User with this email already exists');
    }

    // If phone provided, ensure unique before hitting DB constraint
    if (createUserDto.phone) {
      const existingPhone = await this.prisma.user.findUnique({
        where: { phone: createUserDto.phone },
      });
      if (existingPhone) {
        throw new ConflictException('User with this phone already exists');
      }
    }

    // Hash the password
    const hashedPassword = await bcrypt.hash(createUserDto.password, 10);

    // Create the user
    let user: UserResponse;
    try {
      user = await this.prisma.user.create({
        data: {
          email: createUserDto.email,
          password_hash: hashedPassword,
          first_name: createUserDto.firstName,
          last_name: createUserDto.lastName,
          role: createUserDto.role,
          phone: createUserDto.phone,
          verification_token: (createUserDto as any).verificationToken || null,
          // Self-registered users chose this password; accounts created by an admin haven't
          password_set_at: creatorUserId ? null : new Date(),
        },
        select: {
          id: true,
          email: true,
          first_name: true,
          last_name: true,
          role: true,
          phone: true,
          is_active: true,
          email_verified: true,
          verification_token: true,
          created_at: true,
          updated_at: true,
        },
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError) {
        const prismaError = error as Prisma.PrismaClientKnownRequestError;
        if (prismaError.code === 'P2002') {
          const target = Array.isArray(prismaError.meta?.target) ? (prismaError.meta.target as string[])[0] : undefined;
          if (target === 'phone') {
            throw new ConflictException('User with this phone already exists');
          }
          if (target === 'email') {
            throw new ConflictException('User with this email already exists');
          }
        }
      }
      throw error;
    }

    // School staff (admins, teachers, bursars) get a school membership row.
    // The SchoolAdmin table is the school-membership table for all staff roles;
    // what each role may do is enforced by @Roles on the controllers.
    if (tenantId && SCHOOL_STAFF_ROLES.includes(createUserDto.role)) {
      await this.prisma.schoolAdmin
        .create({
          data: {
            school_id: tenantId,
            user_id: user.id,
            role: createUserDto.role,
            is_super_admin: false,
          },
        })
        .catch(() => {
          // Ignore if relationship already exists
        });
    }

    // Created by an admin: the user has no password of their own yet, so invite them to set one
    if (creatorUserId) {
      const sent = await this.sendSetPasswordInvite(user.id, user.email, user.first_name, tenantId);
      return { ...user, set_password_email_sent: sent };
    }

    return user;
  }

  /** Issues a 72-hour set-password link and emails it. Returns false if the email failed. */
  private async sendSetPasswordInvite(userId: string, email: string, firstName: string, schoolId?: string | null): Promise<boolean> {
    const token = randomUUID();
    await this.prisma.user.update({
      where: { id: userId },
      data: {
        password_reset_token: token,
        password_reset_expires: new Date(Date.now() + SET_PASSWORD_LINK_HOURS * 60 * 60 * 1000),
      },
    });
    const school = schoolId ? await this.prisma.school.findUnique({ where: { id: schoolId }, select: { name: true } }) : null;
    try {
      await this.emailService.sendSetPasswordEmail(email, firstName || 'there', token, {
        schoolName: school?.name,
        expiresInHours: SET_PASSWORD_LINK_HOURS,
      });
      return true;
    } catch (error) {
      console.error('Failed to send set-password email:', error);
      return false;
    }
  }

  /**
   * Adds an existing, active staff account to a school (self-service "add back"), with the
   * role chosen for this school. Roles are per school, so other schools are not affected.
   */
  private async linkExistingToSchool(
    existing: { id: string; email: string; first_name: string; role: string; password_set_at?: Date | null },
    requestedRole: string,
    schoolId: string,
    actorId?: string,
  ): Promise<UserResponse & { linked_existing: true; set_password_email_sent?: boolean }> {
    if (['SUPER_ADMIN', 'PARENT', 'STUDENT'].includes(existing.role)) {
      throw new ConflictException('User with this email already exists');
    }
    const already = await this.prisma.schoolAdmin.findUnique({
      where: { school_id_user_id: { school_id: schoolId, user_id: existing.id } },
    });
    if (already) throw new ConflictException('This person is already a member of this school');

    const school = await this.prisma.$transaction(async (tx) => {
      await tx.schoolAdmin.create({
        data: { school_id: schoolId, user_id: existing.id, role: requestedRole as any, is_super_admin: false },
      });
      await this.lifecycle.logAddedToSchool(tx, existing.id, schoolId, actorId);
      return tx.school.findUnique({ where: { id: schoolId }, select: { name: true } });
    });

    let setPasswordEmailSent: boolean | undefined;
    if (!existing.password_set_at) {
      // Never chose a password (e.g. removed before they set one): invite them again
      setPasswordEmailSent = await this.sendSetPasswordInvite(existing.id, existing.email, existing.first_name, schoolId);
    } else {
      const name = school?.name ?? 'a school';
      await this.emailService
        .sendEmail({
          to: existing.email,
          subject: `You've been added to ${name} on Atom`,
          text:
            `Hello ${existing.first_name || ''},\n\n` +
            `You now have access to ${name} on Atom as ${requestedRole.replace('_', ' ').toLowerCase()}. ` +
            'Log in with your existing password and choose the school from the school menu.\n\nAtom',
        })
        .catch((err) => console.error('Failed to send added-to-school email:', err));
    }

    const user = await this.findOne(existing.id, schoolId);
    return {
      ...user,
      linked_existing: true,
      ...(setPasswordEmailSent !== undefined && { set_password_email_sent: setPasswordEmailSent }),
    };
  }

  /** "Add person": is this email new, someone to add back (with their own name), or not possible here? */
  async lookupEmail(rawEmail: string, tenantId: string | null | undefined, actorId: string, actorRole: string): Promise<EmailLookup> {
    if (!tenantId) throw new ForbiddenException('School context is required');
    if (actorRole !== 'SUPER_ADMIN') await this.assertIsAdminOfSchool(tenantId, actorId);
    const email = (rawEmail ?? '').trim();
    const user = email
      ? await this.prisma.user.findUnique({
          where: { email },
          select: { id: true, first_name: true, last_name: true, role: true, deleted_at: true, password_set_at: true },
        })
      : null;
    const member = user
      ? !!(await this.prisma.schoolAdmin.findUnique({
          where: { school_id_user_id: { school_id: tenantId, user_id: user.id } },
          select: { user_id: true },
        }))
      : false;
    return classifyEmail(email, user, member);
  }

  async findAll(tenantId?: string | null): Promise<UserResponse[]> {
    const where: any = { deleted_at: null };

    // If tenantId is provided (not null), filter by school
    // null means SUPER_ADMIN can see all users
    // Role at this school, by user id (a person can have a different role at each school)
    let schoolRoles: Map<string, string> | null = null;
    if (tenantId !== undefined && tenantId !== null) {
      const memberships = await this.prisma.schoolAdmin.findMany({
        where: { school_id: tenantId },
        select: { user_id: true, role: true },
      });
      if (memberships.length === 0) return [];
      schoolRoles = new Map(memberships.map((m) => [m.user_id, m.role]));
      where.id = { in: [...schoolRoles.keys()] };
    }
    // If tenantId is null (SUPER_ADMIN), no filter applied - returns all users

    const users = await this.prisma.user.findMany({
      where,
      select: {
        id: true,
        email: true,
        first_name: true,
        last_name: true,
        role: true,
        phone: true,
        is_active: true,
        email_verified: true,
        // For the System Users list: who hasn't set a password yet, and when people last signed in
        password_set_at: true,
        last_login: true,
        created_at: true,
        updated_at: true,
      },
    });
    return schoolRoles ? users.map((u) => ({ ...u, role: (schoolRoles!.get(u.id) ?? u.role) as any })) : users;
  }

  async findOne(id: string, tenantId?: string | null): Promise<UserResponse> {
    const where: any = { id, deleted_at: null };
    let membership: { role: string } | null = null;

    // If tenantId is provided (not null), verify user belongs to this tenant
    if (tenantId !== undefined && tenantId !== null) {
      membership = await this.prisma.schoolAdmin.findFirst({
        where: { user_id: id, school_id: tenantId },
        select: { role: true },
      });

      if (!membership) {
        // User doesn't belong to this tenant
        throw new NotFoundException(`User with ID ${id} not found`);
      }
    }
    // If tenantId is null (SUPER_ADMIN), no tenant check - can access any user

    const user = await this.prisma.user.findFirst({
      where,
      select: {
        id: true,
        email: true,
        first_name: true,
        last_name: true,
        role: true,
        phone: true,
        is_active: true,
        email_verified: true,
        verification_token: true,
        created_at: true,
        updated_at: true,
      },
    });

    if (!user) {
      throw new NotFoundException(`User with ID ${id} not found`);
    }

    return membership ? { ...user, role: membership.role as any } : user;
  }

  // Return full user record (including verification fields) by id
  async findById(id: string): Promise<UserWithPassword | null> {
    return await this.prisma.user.findUnique({
      where: { id },
    });
  }

  /** Deleted users are treated as not existing (login, token refresh, password reset, JWT checks). */
  async findByEmail(email: string): Promise<UserWithPassword | null> {
    return await this.prisma.user.findFirst({
      where: { email, deleted_at: null },
    });
  }

  async resetUserPassword(targetUserId: string, _newPassword: string | undefined, actorUserId: string, tenantId?: string | null): Promise<{ message: string }> {
    const actor = await this.prisma.user.findUnique({
      where: { id: actorUserId },
    });

    if (!actor) {
      throw new ForbiddenException('Actor not found');
    }

    if (actor.role !== 'SUPER_ADMIN') {
      if (!tenantId) {
        throw new ForbiddenException('School context is required');
      }

      const actorMembership = await this.prisma.schoolAdmin.findFirst({
        where: { school_id: tenantId, user_id: actorUserId },
      });

      if (!actorMembership) {
        throw new ForbiddenException('Insufficient permissions for this school');
      }

      const targetMembership = await this.prisma.schoolAdmin.findFirst({
        where: { school_id: tenantId, user_id: targetUserId },
      });

      if (!targetMembership) {
        throw new ForbiddenException('User does not belong to this school');
      }
    }

    const targetUser = await this.prisma.user.findUnique({
      where: { id: targetUserId },
    });

    if (!targetUser) {
      throw new NotFoundException(`User with ID ${targetUserId} not found`);
    }

    // Never chose a password (new or restored account): resend the "set your password" invite
    if (!targetUser.password_set_at) {
      const sent = await this.sendSetPasswordInvite(targetUser.id, targetUser.email, targetUser.first_name, tenantId);
      return {
        message: sent ? 'A link to set their password has been sent.' : 'Unable to send the set-password email. Try again later.',
      };
    }

    const resetToken = randomUUID();
    const resetExpires = new Date(Date.now() + 60 * 60 * 1000);

    await this.prisma.user.update({
      where: { id: targetUserId },
      data: {
        password_reset_token: resetToken,
        password_reset_expires: resetExpires,
      },
    });

    try {
      await this.emailService.sendPasswordResetEmail(targetUser.email, targetUser.first_name || 'there', resetToken);
    } catch (error) {
      console.error('Failed to send password reset email:', error);
    }

    return {
      message: 'If an account with that email exists, a password reset link has been sent.',
    };
  }

  async update(id: string, updateUserDto: UpdateUserDto, tenantId?: string | null): Promise<UserResponse> {
    await this.findOne(id, tenantId); // Check if user exists and belongs to tenant

    const updateData: any = {};
    const dto = updateUserDto as any;

    if (dto.firstName) updateData.first_name = dto.firstName;
    if (dto.lastName) updateData.last_name = dto.lastName;
    if (dto.phone !== undefined) updateData.phone = dto.phone;

    // If no data to update, just update the last_login timestamp
    if (Object.keys(updateData).length === 0) {
      return await this.prisma.user.update({
        where: { id },
        data: { last_login: new Date() },
        select: {
          id: true,
          email: true,
          first_name: true,
          last_name: true,
          role: true,
          phone: true,
          is_active: true,
          created_at: true,
          updated_at: true,
        },
      });
    }

    return await this.prisma.user.update({
      where: { id },
      data: updateData,
      select: {
        id: true,
        email: true,
        first_name: true,
        last_name: true,
        role: true,
        phone: true,
        is_active: true,
        created_at: true,
        updated_at: true,
      },
    });
  }
}
