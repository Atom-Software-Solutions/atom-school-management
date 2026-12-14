import {
  BadRequestException,
  ForbiddenException,
  HttpException,
  HttpStatus,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import * as bcrypt from 'bcrypt';
import { randomUUID } from 'crypto';
import { EmailService } from '../email/email.service';
import { LegalService, type AcceptanceMeta } from '../legal/legal.service';
import { PrismaService } from '../prisma/prisma.service';
import { CreateUserDto } from '../users/dto/create-user.dto';
import { UsersService } from '../users/users.service';
import { SignupApprovalsService } from '../support/signup-approvals.service';
import { ForgotPasswordDto } from './dto/forgot-password.dto';
import { LoginDto } from './dto/login.dto';
import { RefreshTokenDto } from './dto/refresh-token.dto';
import { RegisterDto } from './dto/register.dto';
import { ResetPasswordDto } from './dto/reset-password.dto';
import { ChangePasswordDto } from './dto/change-password.dto';
import { JwtPayload } from './interfaces/jwt-payload.interface';
import {
  lockedMessage,
  MAX_FAILURES_PER_EMAIL,
  MAX_FAILURES_PER_IP,
  minutesUntilUnlocked,
  resetEmailOnCooldown,
  SIGN_IN_WINDOW_MS,
} from './sign-in-limits';
import { EMAIL_NOT_VERIFIED, EMAIL_NOT_VERIFIED_MESSAGE } from './email-verification';
import { authTimeOf, SESSION_END_MESSAGES, SESSION_LIMIT_MS, sessionLimitReached, type SessionEndReason } from './session-limits';

@Injectable()
export class AuthService {
  constructor(
    private usersService: UsersService,
    private jwtService: JwtService,
    private prisma: PrismaService,
    private emailService: EmailService,
    private legal: LegalService,
    private signupApprovals: SignupApprovalsService,
  ) { }

  async register(registerDto: RegisterDto, meta: AcceptanceMeta = {}) {
    // Self-registered admins accept the user-level terms here (the school's terms come on Create School).
    // Checked before the account is created so a stale or missing acceptance creates nothing.
    const acceptsTerms = await this.legal.validateUserAcceptance(registerDto.legalDocumentIds, true);

    // Generate verification token
    const verificationToken = randomUUID();

    // Force role to SCHOOL_ADMIN for self-registration
    const createUserDto = {
      email: registerDto.email,
      password: registerDto.password,
      firstName: registerDto.firstName,
      lastName: registerDto.lastName,
      role: 'SCHOOL_ADMIN' as const,
      verificationToken: verificationToken,
      ...(registerDto.phone && { phone: registerDto.phone }),
      ...(registerDto.schoolId && { schoolId: registerDto.schoolId }),
    } as CreateUserDto;

    const user = await this.usersService.create(createUserDto);
    if (acceptsTerms) {
      await this.legal.recordUserAcceptance({ userId: user.id, schoolId: null, documentIds: registerDto.legalDocumentIds!, meta });
    }

    // Self-registered accounts wait for support's approval before they can create a school.
    // The support email is best-effort (retried by the daily job); registration never fails on it.
    await this.signupApprovals.markPendingAndNotify(user.id);

    // Send verification email (best-effort only; do not fail registration if email sending fails)
    try {
      await this.emailService.sendVerificationEmail(
        user.email,
        user.first_name,
        verificationToken,
      );
    } catch (error) {
      // Log and continue. In local/dev environments email may not be configured.
      // The user can still be verified manually via the /auth/verify-email endpoint.
      console.error(
        'Failed to send verification email:',
        error instanceof Error ? error.message : String(error),
      );
    }

    // No sign-in here: the account can only be used once its email is verified.
    return {
      message: 'Account created. Check your email for the link to verify it, then sign in.',
      user: {
        id: user.id,
        email: user.email,
        firstName: user.first_name,
        lastName: user.last_name,
        role: user.role,
        phone: user.phone,
        emailVerified: user.email_verified,
        approvalStatus: 'PENDING',
      },
    };
  }

  async verifyEmail(token: string) {
    const user = await this.prisma.user.findUnique({
      where: { verification_token: token },
    });

    // If the token is invalid or has already been consumed, respond gracefully
    // instead of throwing a 404. This covers cases where the user clicks the link
    // multiple times or the token has expired/been cleared.
    if (!user) {
      return { status: 'invalid' };
    }

    if (user.email_verified) {
      return { status: 'already_verified' };
    }

    // Update user as verified
    await this.prisma.user.update({
      where: { id: user.id },
      data: {
        email_verified: true,
        email_verified_at: new Date(),
        verification_token: null, // Clear the token after use
      },
    });

    return { status: 'success' };
  }

  /** Failed sign-ins, for the security view. Best-effort: never changes what the person is told. */
  private async recordFailedSignIn(a: {
    email: string;
    userId: string | null;
    reason: 'BAD_PASSWORD' | 'UNKNOWN_EMAIL' | 'INACTIVE';
    ipAddress?: string;
    userAgent?: string;
    location?: string;
  }) {
    await this.prisma.loginAttempt
      .create({
        data: {
          email: String(a.email ?? '').trim().toLowerCase().slice(0, 320),
          user_id: a.userId,
          reason: a.reason,
          ip_address: a.ipAddress ?? null,
          user_agent: a.userAgent?.slice(0, 500) ?? null,
          location: a.location ?? null,
        },
      })
      .catch(() => undefined);
  }

  /**
   * Refuses (429) while an email or IP has too many recent failed sign-ins (see sign-in-limits.ts).
   * Counted from LoginAttempt, so it holds across serverless instances. Wrong passwords and unknown
   * emails count; a right password for an inactive account doesn't.
   */
  private async assertSignInAllowed(email: string, ipAddress?: string) {
    const now = new Date();
    const since = new Date(now.getTime() - SIGN_IN_WINDOW_MS);
    const guesses = { reason: { in: ['BAD_PASSWORD', 'UNKNOWN_EMAIL'] }, created_at: { gte: since } };
    const normalized = String(email ?? '').trim().toLowerCase().slice(0, 320);

    const scopes = [
      { where: { ...guesses, email: normalized }, max: MAX_FAILURES_PER_EMAIL },
      ...(ipAddress ? [{ where: { ...guesses, ip_address: ipAddress }, max: MAX_FAILURES_PER_IP }] : []),
    ];
    for (const { where, max } of scopes) {
      const count = await this.prisma.loginAttempt.count({ where });
      if (count < max) continue;
      // The window frees up when the oldest of the last `max` failures drops out
      const recent = await this.prisma.loginAttempt.findMany({
        where,
        orderBy: { created_at: 'desc' },
        take: max,
        select: { created_at: true },
      });
      const oldest = recent[recent.length - 1]?.created_at ?? now;
      throw new HttpException(lockedMessage(minutesUntilUnlocked(oldest, now)), HttpStatus.TOO_MANY_REQUESTS);
    }
  }

  async login(
    loginDto: LoginDto,
    ipAddress?: string,
    userAgent?: string,
    location?: string
  ) {
    // Before anything else, so a locked email or IP learns nothing, not even from a right password
    await this.assertSignInAllowed(loginDto.email, ipAddress);

    const user = await this.usersService.findByEmail(loginDto.email);
    const failed =(reason: 'BAD_PASSWORD' | 'UNKNOWN_EMAIL' | 'INACTIVE') =>
      this.recordFailedSignIn({ email: loginDto.email, userId: user?.id ?? null, reason, ipAddress, userAgent, location });

    if (!user) {
      await failed('UNKNOWN_EMAIL');
      throw new UnauthorizedException('Invalid credentials');
    }

    const isPasswordValid = await bcrypt.compare(
      loginDto.password,
      user.password_hash,
    );

    if (!isPasswordValid) {
      await failed('BAD_PASSWORD');
      throw new UnauthorizedException('Invalid credentials');
    }

    if (!user.is_active) {
      await failed('INACTIVE');
      throw new UnauthorizedException('Account is inactive');
    }

    // Checked after the password, so it reveals nothing to someone guessing. Not a failed attempt.
    if (!user.email_verified) {
      throw new ForbiddenException({ code: EMAIL_NOT_VERIFIED, message: EMAIL_NOT_VERIFIED_MESSAGE });
    }

    // Update last login time
    await this.usersService.update(user.id, {});

    const { accessToken, refreshToken } = await this.issueTokens(user, new Date(), ipAddress, userAgent, location);
    // Fetch memberships (schools the user is related to)
    const memberships = await this.getUserMemberships(user.id);

    return {
      access_token: accessToken,
      refresh_token: refreshToken,
      memberships,
      user: {
        id: user.id,
        email: user.email,
        emailVerified: user.email_verified,
        firstName: user.first_name,
        lastName: user.last_name,
        role: user.role,
        phone: user.phone,
        approvalStatus: user.approval_status ?? 'APPROVED',
      },
    };
  }

  private async getUserSchoolId(
    userId: string,
    role: string,
  ): Promise<string | null> {
    // SUPER_ADMIN doesn't belong to a specific school
    if (role === 'SUPER_ADMIN') {
      return null;
    }

    // For other roles, get their school_id from SchoolAdmin relationship
    // Deleted schools are skipped
    const schoolAdmin = await this.prisma.schoolAdmin.findFirst({
      where: { user_id: userId, school: { deleted_at: null } },
      select: { school_id: true },
    });

    return schoolAdmin?.school_id || null;
  }

  // Return all schools the user has an admin relationship with.
  async getUserMemberships(
    userId: string,
  ): Promise<Array<{ schoolId: string; schoolName: string; role: string; schoolRole: string; institutionType: string; billingEnabled: boolean; usesStreams: boolean; chatsEnabled: boolean }>> {
    const rels = await this.prisma.schoolAdmin.findMany({
      where: { user_id: userId, school: { deleted_at: null } },
      include: {
        school: { select: { id: true, name: true, institution_type: true, billing_enabled: true, uses_streams: true, chats_enabled: true } },
      },
      orderBy: { created_at: 'asc' },
    });

    // 'admin' kept for SCHOOL_ADMIN for frontend compatibility
    const label = (role: string) =>
      role === 'TEACHER' ? 'teacher' : role === 'BURSAR' ? 'bursar' : 'admin';

    return rels.map((r) => ({
      schoolId: r.school.id,
      schoolName: r.school.name,
      role: r.is_super_admin ? 'super_admin' : label(r.role),
      /** The person's role at this school: TEACHER, BURSAR or SCHOOL_ADMIN */
      schoolRole: r.role,
      institutionType: r.school.institution_type,
      billingEnabled: r.school.billing_enabled,
      usesStreams: r.school.uses_streams,
      chatsEnabled: r.school.chats_enabled,
    }));
  }

  /**
   * Return all schools in the system, for SUPER_ADMIN profile memberships.
   */
  async getAllMemberships(): Promise<Array<{ schoolId: string; schoolName: string; role: string; institutionType: string; billingEnabled: boolean; usesStreams: boolean; chatsEnabled: boolean }>> {
    const schools = await this.prisma.school.findMany({
      where: { deleted_at: null },
      select: { id: true, name: true, institution_type: true, billing_enabled: true, uses_streams: true, chats_enabled: true },
    });

    return schools.map((school) => ({
      schoolId: school.id,
      schoolName: school.name,
      role: 'super_admin',
      institutionType: school.institution_type,
      billingEnabled: school.billing_enabled,
      usesStreams: school.uses_streams,
      chatsEnabled: school.chats_enabled,
    }));
  }

  /**
   * A signed-in pair: an access token (sent with every request) and a refresh token linked to it.
   * Both end at most 12 hours after `authTime`, the moment the person signed in; refreshing keeps
   * that moment, so the 12-hour limit can't be extended (see session-limits.ts).
   */
  private async issueTokens(
    user: { id: string; email: string; role: string },
    authTime: Date,
    ipAddress?: string,
    userAgent?: string,
    location?: string,
  ) {
    const schoolId = await this.getUserSchoolId(user.id, user.role);
    const expiresAt = new Date(authTime.getTime() + SESSION_LIMIT_MS);
    const expiresIn = Math.max(1, Math.floor((expiresAt.getTime() - Date.now()) / 1000));
    const base = {
      sub: user.id,
      email: user.email,
      role: user.role,
      school_id: schoolId || undefined,
      auth_time: Math.floor(authTime.getTime() / 1000),
    };
    const meta = { user_id: user.id, is_active: true, expires_at: expiresAt, ip_address: ipAddress, user_agent: userAgent, location };

    const accessJti = randomUUID();
    const accessToken = this.jwtService.sign({ ...base, jti: accessJti } as JwtPayload, { expiresIn });
    await this.prisma.session.create({ data: { ...meta, jti: accessJti } });

    const refreshJti = randomUUID();
    const refreshToken = this.jwtService.sign(
      { ...base, jti: refreshJti, access_jti: accessJti, type: 'refresh' } as JwtPayload,
      { expiresIn },
    );
    await this.prisma.session.create({ data: { ...meta, jti: refreshJti, kind: 'REFRESH' } });

    return { accessToken, refreshToken };
  }

  async refreshToken(refreshTokenDto: RefreshTokenDto) {
    try {
      // Verify and decode the refresh token
      const payload: JwtPayload = this.jwtService.verify(refreshTokenDto.refresh_token);

      // Check if it's a refresh token
      if (payload.type !== 'refresh') {
        throw new UnauthorizedException('Invalid token type');
      }

      // Check if session is still active
      const session = await this.prisma.session.findUnique({
        where: { jti: payload.jti },
      });

      if (
        !session ||
        !session.is_active ||
        session.expires_at < new Date() ||
        session.kind !== 'REFRESH' ||
        session.user_id !== payload.sub
      ) {
        throw new UnauthorizedException('Refresh token expired or revoked');
      }

      // Idle and 12-hour limits: idleness is the activity of the access session issued with this
      // token, so refreshing can't keep an unattended sign-in alive. Tokens from before these
      // limits carry no access session and must sign in again.
      const access = payload.access_jti
        ? await this.prisma.session.findUnique({ where: { jti: payload.access_jti } })
        : null;
      if (!access || access.user_id !== payload.sub) {
        await this.revokeSessionByJti(payload.jti, 'SESSION_LIMIT');
        throw new UnauthorizedException(SESSION_END_MESSAGES.SESSION_LIMIT);
      }
      const authTime = authTimeOf(payload, session.created_at);
      const ended = sessionLimitReached(
        { authTime, lastActiveAt: access.last_active_at ?? access.created_at },
        new Date(),
      );
      if (ended) {
        await this.revokeSessionByJti(payload.jti, ended);
        throw new UnauthorizedException(SESSION_END_MESSAGES[ended]);
      }

      // Get user (by id: the id is what the session belongs to)
      const user = await this.prisma.user.findFirst({
        where: { id: payload.sub!, deleted_at: null },
      });
      if (!user || !user.is_active) {
        throw new UnauthorizedException('User not found or inactive');
      }
      if (!user.email_verified) {
        throw new UnauthorizedException(EMAIL_NOT_VERIFIED_MESSAGE);
      }

      // A new pair for the same sign-in (the 12 hours still count from authTime)
      const { accessToken, refreshToken: newRefreshToken } = await this.issueTokens(
        user, authTime, session.ip_address ?? undefined, session.user_agent ?? undefined, session.location ?? undefined,
      );

      // Revoke old refresh token session
      await this.revokeSessionByJti(payload.jti, 'ROTATED');

      return {
        access_token: accessToken,
        refresh_token: newRefreshToken,
      };
    } catch (error) {
      if (error instanceof UnauthorizedException) {
        throw error;
      }
      throw new UnauthorizedException('Invalid refresh token');
    }
  }

  async forgotPassword(forgotPasswordDto: ForgotPasswordDto) {
    const user = await this.usersService.findByEmail(forgotPasswordDto.email);

    // Don't reveal if user exists or not (security best practice)
    if (!user) {
      // Still return success to prevent email enumeration
      return {
        message:
          'If an account with that email exists, a password reset link has been sent.',
      };
    }

    // One reset email per account every 2 minutes: more requests get the same reply but send
    // nothing, so the form can't be used to flood someone's inbox
    const RESET_VALID_MS = 60 * 60 * 1000;
    if (resetEmailOnCooldown(user.password_reset_expires, RESET_VALID_MS, new Date())) {
      return {
        message:
          'If an account with that email exists, a password reset link has been sent.',
      };
    }

    // Generate reset token
    const resetToken = randomUUID();
    const resetExpires = new Date(Date.now() + RESET_VALID_MS); // 1 hour

    // Store reset token in user record
    await this.prisma.user.update({
      where: { id: user.id },
      data: {
        password_reset_token: resetToken,
        password_reset_expires: resetExpires,
      },
    });

    // Send password reset email
    try {
      await this.emailService.sendPasswordResetEmail(
        user.email,
        user.first_name,
        resetToken,
      );
    } catch (error) {
      // Log error but don't reveal it to user
      console.error('Failed to send password reset email:', error);
    }

    return {
      message:
        'If an account with that email exists, a password reset link has been sent.',
    };
  }

  async resetPassword(resetPasswordDto: ResetPasswordDto, meta: AcceptanceMeta = {}) {
    // Find user by reset token
    const user = await this.prisma.user.findUnique({
      where: { password_reset_token: resetPasswordDto.token },
    });

    if (!user) {
      throw new BadRequestException('Invalid or expired reset token');
    }

    // Check if token has expired
    if (
      !user.password_reset_expires ||
      user.password_reset_expires < new Date()
    ) {
      throw new BadRequestException('Reset token has expired');
    }

    // Reject if the new password is the same as the current one
    const isSamePassword = await bcrypt.compare(
      resetPasswordDto.newPassword,
      user.password_hash,
    );
    if (isSamePassword) {
      throw new BadRequestException(
        'New password must be different from your current password',
      );
    }

    // An invited user can accept the user-level terms with their first password (the page shows the
    // checkbox for invite links). Not required here: invite links sent before the checkbox existed
    // have no way to show it, and anyone who hasn't accepted sees "Before you continue" after sign-in.
    const acceptsTerms = await this.legal.validateUserAcceptance(resetPasswordDto.legalDocumentIds, false);

    // Hash new password
    const passwordHash = await bcrypt.hash(resetPasswordDto.newPassword, 10);

    // Update password and clear reset token
    await this.prisma.user.update({
      where: { id: user.id },
      data: {
        password_hash: passwordHash,
        password_set_at: new Date(),
        password_reset_token: null,
        password_reset_expires: null,
      },
    });
    if (acceptsTerms) {
      await this.legal.recordUserAcceptance({ userId: user.id, schoolId: null, documentIds: resetPasswordDto.legalDocumentIds!, meta });
    }

    // Revoke all existing sessions for security
    await this.prisma.session.updateMany({
      where: { user_id: user.id, is_active: true },
      data: { is_active: false, revoked_at: new Date(), ended_reason: 'PASSWORD_CHANGED' },
    });

    return {
      message: 'Password has been reset successfully',
    };
  }

  /**
   * The session and sign-in time of the (already verified) Bearer token on a request. Used where a
   * request needs to know which sign-in it belongs to, e.g. to keep it going after a password change.
   */
  currentSignIn(authorization?: string | string[]): { jti?: string; authTime?: Date } {
    const header = Array.isArray(authorization) ? authorization[0] : authorization;
    const token = header?.startsWith('Bearer ') ? header.slice(7) : undefined;
    const payload = token ? (this.jwtService.decode(token) as JwtPayload | null) : null;
    if (!payload) return {};
    return { jti: payload.jti, authTime: authTimeOf(payload, new Date()) };
  }

  /**
   * Changes the password and signs out every session of the account, on every device, so anyone
   * using a stolen session or password loses access. The device making the change gets a fresh
   * pair of tokens for the same sign-in (the 12-hour limit still counts from `current.authTime`).
   */
  async changePassword(
    userId: string,
    dto: ChangePasswordDto,
    current?: { jti?: string; authTime?: Date },
  ) {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user) {
      throw new UnauthorizedException('User not found');
    }

    const isCurrentValid = await bcrypt.compare(
      dto.currentPassword,
      user.password_hash,
    );
    if (!isCurrentValid) {
      throw new BadRequestException('Current password is incorrect');
    }

    if (dto.currentPassword === dto.newPassword) {
      throw new BadRequestException(
        'New password must be different from your current password',
      );
    }

    // Where the change came from, for the new session's activity record
    const currentSession = current?.jti
      ? await this.prisma.session.findUnique({ where: { jti: current.jti } })
      : null;

    const passwordHash = await bcrypt.hash(dto.newPassword, 10);
    const now = new Date();
    await this.prisma.$transaction([
      this.prisma.user.update({
        where: { id: user.id },
        data: {
          password_hash: passwordHash,
          password_set_at: now,
          password_reset_token: null,
          password_reset_expires: null,
        },
      }),
      // Every session, this one included: it's replaced by the new pair below
      this.prisma.session.updateMany({
        where: { user_id: user.id, is_active: true },
        data: { is_active: false, revoked_at: now, ended_reason: 'PASSWORD_CHANGED' },
      }),
    ]);

    const { accessToken, refreshToken } = await this.issueTokens(
      user,
      current?.authTime ?? now,
      currentSession?.ip_address ?? undefined,
      currentSession?.user_agent ?? undefined,
      currentSession?.location ?? undefined,
    );

    return {
      message: 'Password has been changed successfully. You have been signed out on all other devices.',
      // The app must store these: the token used for this request no longer works
      access_token: accessToken,
      refresh_token: refreshToken,
    };
  }

  /** Ends a session; reason shows in the support activity view (signing out by default). */
  async revokeSessionByJti(jti?: string, reason: 'SIGNED_OUT' | 'ROTATED' | SessionEndReason = 'SIGNED_OUT') {
    if (!jti) return;
    await this.prisma.session
      .update({
        where: { jti },
        data: { is_active: false, revoked_at: new Date(), ended_reason: reason },
      })
      .catch(() => undefined);
  }

  /**
   * Resend by email address, for people who can't sign in until they verify. Always the same answer,
   * so it doesn't reveal which addresses have accounts; failures to send are only logged.
   */
  async resendVerificationEmailByAddress(email: string) {
    const answer = { message: 'If that account exists and is not yet verified, a new verification link has been sent.' };
    const user = await this.usersService.findByEmail(email);
    if (!user || user.email_verified || !user.is_active) return answer;
    try {
      await this.resendVerificationEmail(user.id);
    } catch (error) {
      console.error('Failed to resend verification email:', error instanceof Error ? error.message : String(error));
    }
    return answer;
  }

  async resendVerificationEmail(userId: string) {
    const user = await this.usersService.findOne(userId);

    if (!user) {
      throw new NotFoundException('User not found');
    }

    if (user.email_verified) {
      throw new BadRequestException('Email is already verified');
    }

    // Reuse the existing token so links in earlier emails keep working; a new
    // token on every resend made people click a dead link and stay unverified.
    let verificationToken = user.verification_token;
    if (!verificationToken) {
      verificationToken = randomUUID();
      await this.prisma.user.update({
        where: { id: userId },
        data: { verification_token: verificationToken },
      });
    }

    // Send verification email
    try {
      await this.emailService.sendVerificationEmail(
        user.email,
        user.first_name,
        verificationToken,
      );
    } catch (error) {
      console.error(
        'Failed to send verification email:',
        error instanceof Error ? error.message : String(error),
      );
      throw new ServiceUnavailableException(
        "We couldn't send the verification email right now. Please try again in a few minutes.",
      );
    }

    return {
      message: 'Verification email has been sent',
    };
  }
}
