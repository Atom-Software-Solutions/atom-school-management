import { nextActivity } from '../../activity/activity.logic';
import { jwtSecret } from '../jwt-secret';
import { authTimeOf, SESSION_END_MESSAGES, sessionLimitReached } from '../session-limits';
import { Injectable, UnauthorizedException } from '@nestjs/common';
import { PassportStrategy } from '@nestjs/passport';
import type { Request } from 'express';
import { ExtractJwt, Strategy } from 'passport-jwt';
import { UsersService } from '../../users/users.service';
import { JwtPayload } from '../interfaces/jwt-payload.interface';
import { AuthenticatedUser } from '../interfaces/authenticated-user.interface';
import { PrismaService } from '../../prisma/prisma.service';
import { RequestContext } from '../../common/request-context';
import { LegalService } from '../../legal/legal.service';
import { EMAIL_NOT_VERIFIED_MESSAGE } from '../email-verification';
import { SubscriptionsService } from '../../subscriptions/subscriptions.service';

/** Role of a staff member in a school they don't belong to: matches no @Roles, so every role-guarded route refuses. */
export const NO_SCHOOL_ROLE = 'NONE';

/** Roles that aren't tied to school memberships. */
const NON_MEMBER_ROLES = ['SUPER_ADMIN', 'PARENT', 'STUDENT'];

const asId = (v: unknown): string | undefined =>
  typeof v === 'string' && v.trim() ? v.trim() : undefined;

/**
 * The school a request acts in, most specific first: the route (`/schools/:schoolId/...`),
 * the query (`?schoolId=`), the body, the `X-School-Id` header the app sends for the selected
 * school, then the school in the token.
 */
export function actingSchoolId(req: Request | undefined, payload: JwtPayload): string | undefined {
  const r: any = req ?? {};
  return (
    asId(r.params?.schoolId) ??
    asId(r.query?.schoolId) ??
    asId(r.body?.schoolId) ??
    asId(r.body?.school_id) ??
    asId(r.headers?.['x-school-id']) ??
    asId(payload.school_id)
  );
}

@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy) {
  constructor(
    private usersService: UsersService,
    private prisma: PrismaService,
    private legal: LegalService,
    private subscriptions: SubscriptionsService,
  ) {
    super({
      jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
      ignoreExpiration: false,
      secretOrKey: jwtSecret(),
      passReqToCallback: true,
    });
  }

  /** Records activity on the session for the support view. Any problem here is ignored: sign-in must never fail because of it. */
  private trackActivity(session: { id: string; created_at: Date; last_active_at: Date | null; active_seconds: number; last_school_id: string | null } | null, schoolId: string | null) {
    try {
      if (!session?.id || !(session.created_at instanceof Date)) return;
      const next = nextActivity(session, new Date());
      if (!next && !(schoolId && schoolId !== session.last_school_id)) return;
      void this.prisma.session
        .update({ where: { id: session.id }, data: { ...(next ?? {}), ...(schoolId ? { last_school_id: schoolId } : {}) } })
        .catch(() => undefined);
    } catch {
      /* tracking is best-effort */
    }
  }

  async validate(req: Request, payload: JwtPayload): Promise<AuthenticatedUser> {
    // Only access tokens sign requests: a refresh token (30 days) must go through /auth/refresh
    if ((payload as any).type === 'refresh') {
      throw new UnauthorizedException('Use an access token, not a refresh token');
    }

    // Every token Atom issues has a session; one without (forged, or very old) is refused
    if (!payload.jti || !payload.sub) {
      throw new UnauthorizedException('Session is not active');
    }
    const session = await this.prisma.session.findUnique({
      where: { jti: payload.jti },
    });
    if (
      !session ||
      !session.is_active ||
      session.expires_at < new Date() ||
      session.kind !== 'ACCESS' ||
      session.user_id !== payload.sub
    ) {
      throw new UnauthorizedException('Session is not active');
    }

    // 30 minutes idle or 12 hours since signing in: the sign-in ends (see session-limits.ts).
    // Tokens from before these limits have no auth_time: their session's start stands in.
    const ended = sessionLimitReached(
      {
        authTime: authTimeOf(payload, session.created_at),
        lastActiveAt: session.last_active_at ?? session.created_at,
      },
      new Date(),
    );
    if (ended) {
      await this.prisma.session
        .update({
          where: { id: session.id },
          data: { is_active: false, revoked_at: new Date(), ended_reason: ended },
        })
        .catch(() => undefined);
      throw new UnauthorizedException(SESSION_END_MESSAGES[ended]);
    }

    // By id, not email: the id is what the session belongs to
    const user = await this.prisma.user.findFirst({
      where: { id: payload.sub, deleted_at: null },
    });

    if (!user || !user.is_active) {
      throw new UnauthorizedException('User not found or inactive');
    }
    // Sign-ins made before verification was required end here too
    if (!user.email_verified) {
      throw new UnauthorizedException(EMAIL_NOT_VERIFIED_MESSAGE);
    }

    let schoolId: string | null = null;
    let role: string = user.role;

    if (user.role === 'SUPER_ADMIN') {
      // Support isn't tied to a school (tenant null = all schools)
      schoolId = null;
    } else if (NON_MEMBER_ROLES.includes(user.role)) {
      // Parents/students: the school in the token, if it hasn't been deleted
      const tokenSchool = asId(payload.school_id);
      if (tokenSchool) {
        const ok = await this.prisma.school.findFirst({
          where: { id: tokenSchool, deleted_at: null },
          select: { id: true },
        });
        schoolId = ok ? tokenSchool : null;
      }
    } else {
      // Staff: their role is the role of their membership at the school this request acts in.
      // Not a (current) member of that school, or it was deleted → no school context, and
      // TenantGuard / the services' membership checks refuse school-scoped requests.
      const requested = actingSchoolId(req, payload);
      const membership = await this.prisma.schoolAdmin.findFirst({
        where: {
          user_id: user.id,
          school: { deleted_at: null },
          ...(requested ? { school_id: requested } : {}),
        },
        orderBy: { created_at: 'asc' },
        select: { school_id: true, role: true },
      });
      if (membership) {
        schoolId = membership.school_id;
        role = membership.role;
      } else if (requested) {
        // Asked for a school they aren't (or no longer) a member of: no role at all. Keeping the
        // account role here let a teacher at school A whose account role is SCHOOL_ADMIN send any
        // other school id and pass admin-only routes, then change A's records, because the
        // services only check that a membership exists and skip the school check without one.
        role = NO_SCHOOL_ROLE;
      }
      // No school asked for and no memberships (e.g. a new admin creating their first school):
      // the account role stands; every school-scoped service still refuses non-members.
    }

    RequestContext.set({ userId: user.id, schoolId, role, platform: user.role === 'SUPER_ADMIN' });

    // Time on Atom (support view): in the background, never slowing or failing the request
    this.trackActivity(session, schoolId);

    // Terms past their deadline block everything except sign-in, the terms and support
    const path = String((req as any)?.originalUrl ?? (req as any)?.url ?? '');
    await this.legal.assertAccepted(
      { id: user.id, role, accountRole: user.role, createdAt: user.created_at, schoolId },
      path,
    );
    // Read-only once the subscription's grace period has ended (only when SUBSCRIPTION_ENFORCEMENT is on)
    await this.subscriptions.assertWritable({
      schoolId,
      accountRole: user.role,
      method: String((req as any)?.method ?? 'GET'),
      path,
    });

    // Return user object without sensitive fields
    return {
      id: user.id,
      email: user.email,
      email_verified: user.email_verified,
      first_name: user.first_name,
      last_name: user.last_name,
      role,
      account_role: user.role,
      school_id: schoolId,
      phone: user.phone,
      is_active: user.is_active,
      last_login: user.last_login,
      created_at: user.created_at,
      updated_at: user.updated_at,
    };
  }
}
