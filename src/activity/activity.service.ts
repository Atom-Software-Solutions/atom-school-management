import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { BadRequestException } from '@nestjs/common';
import { RequestContext } from '../common/request-context';
import { countryOf } from '../auth/request-origin';
import { REGISTRATION_FAILURE_REASONS } from '../auth/failed-registration';
import { deviceLabel, FAILED_IP_FLAG_COUNT, flagsFor, ON_NOW_MS, sessionEnd } from './activity.logic';

const DAY = 24 * 60 * 60 * 1000;

/** Super-admin support view: who signs in, when, and for how long. */
@Injectable()
export class ActivityService {
  constructor(private readonly prisma: PrismaService) {}

  /** Every user with when they were last on, and their time on Atom over the last 30 days. */
  async users(now = new Date()) {
    const since = new Date(now.getTime() - 30 * DAY);
    const [users, sessions, failures, recentPlaces] = await Promise.all([
      this.prisma.user.findMany({
        where: { deleted_at: null },
        select: {
          id: true,
          first_name: true,
          last_name: true,
          email: true,
          role: true,
          is_active: true,
          last_login: true,
          adminOf: { where: { school: { deleted_at: null } }, select: { role: true, school: { select: { id: true, name: true } } } },
        },
      }),
      this.prisma.session.findMany({
        where: { kind: 'ACCESS', created_at: { gte: since } },
        select: { user_id: true, created_at: true, last_active_at: true, active_seconds: true, is_active: true, revoked_at: true, expires_at: true },
      }),
      this.prisma.loginAttempt.findMany({ where: { user_id: { not: null }, created_at: { gte: since } }, select: { user_id: true, created_at: true } }),
      // Locations over 90 days, for "new country"
      this.prisma.session.findMany({
        where: { kind: 'ACCESS', location: { not: null }, created_at: { gte: new Date(now.getTime() - 90 * DAY) } },
        select: { user_id: true, created_at: true, location: true },
      }),
    ]);
    const byUser = new Map<string, typeof sessions>();
    for (const s of sessions) byUser.set(s.user_id, [...(byUser.get(s.user_id) ?? []), s]);

    return users
      .map((u) => {
        const mine = byUser.get(u.id) ?? [];
        const lastSeen =
          mine.reduce<Date | null>((latest, s) => {
            const t = s.last_active_at ?? s.created_at;
            return !latest || t > latest ? t : latest;
          }, null) ?? u.last_login;
        const onNow = mine.some(
          (s) => s.is_active && !s.revoked_at && s.expires_at > now && now.getTime() - (s.last_active_at ?? s.created_at).getTime() <= ON_NOW_MS,
        );
        const myFailures = failures.filter((f) => f.user_id === u.id);
        return {
          id: u.id,
          name: `${u.first_name} ${u.last_name}`.trim(),
          failedSignIns30d: myFailures.length,
          flags: flagsFor(
            recentPlaces.filter((p) => p.user_id === u.id),
            myFailures,
            now,
            countryOf,
          ),
          email: u.email,
          accountRole: u.role,
          isActive: u.is_active,
          schools: u.adminOf.map((m) => ({ id: m.school.id, name: m.school.name, role: m.role })),
          lastSeen,
          onNow,
          sessions30d: mine.length,
          activeSeconds30d: mine.reduce((n, s) => n + s.active_seconds, 0),
        };
      })
      .sort((a, b) => Number(b.onNow) - Number(a.onNow) || +(b.lastSeen ?? 0) - +(a.lastSeen ?? 0));
  }

  /** One user's recent sign-ins: when, how long, from what, and how each ended. */
  async sessions(userId: string, now = new Date()) {
    const user = await this.prisma.user.findUnique({ where: { id: userId }, select: { id: true, first_name: true, last_name: true, email: true } });
    if (!user) throw new NotFoundException('User not found');
    const sessions = await this.prisma.session.findMany({
      where: { user_id: userId, kind: 'ACCESS' },
      orderBy: { created_at: 'desc' },
      take: 50,
    });
    const schoolIds = [...new Set(sessions.map((s) => s.last_school_id).filter((x): x is string => !!x))];
    const schools = schoolIds.length ? await this.prisma.school.findMany({ where: { id: { in: schoolIds } }, select: { id: true, name: true } }) : [];
    const failures = await this.prisma.loginAttempt.findMany({
      where: { user_id: userId },
      orderBy: { created_at: 'desc' },
      take: 50,
    });
    // A session is from a "new country" when none of this person's earlier sessions were from it
    const isNewCountry = (i: number) => {
      const c = countryOf(sessions[i].location);
      const earlier = sessions
        .slice(i + 1)
        .map((x) => countryOf(x.location))
        .filter(Boolean);
      return !!c && earlier.length > 0 && !earlier.includes(c);
    };
    return {
      user: { id: user.id, name: `${user.first_name} ${user.last_name}`.trim(), email: user.email },
      failures: failures.map((f) => ({
        at: f.created_at,
        reason: f.reason,
        device: deviceLabel(f.user_agent),
        location: f.location,
        ipAddress: f.ip_address,
      })),
      sessions: sessions.map((s, i) => ({
        newCountry: isNewCountry(i),
        id: s.id,
        signedInAt: s.created_at,
        lastActiveAt: s.last_active_at,
        activeSeconds: s.active_seconds,
        device: deviceLabel(s.user_agent),
        location: s.location,
        ipAddress: s.ip_address,
        school: schools.find((x) => x.id === s.last_school_id)?.name ?? null,
        status: sessionEnd(s, now),
        endedAt: s.revoked_at ?? (s.expires_at <= now ? s.expires_at : null),
      })),
    };
  }

  /** Failed sign-ins across Atom (including emails with no account), newest first, with busy IPs flagged. */
  async recentFailures(now = new Date()) {
    const rows = await this.prisma.loginAttempt.findMany({
      where: { reason: { notIn: [...REGISTRATION_FAILURE_REASONS] } },
      orderBy: { created_at: 'desc' },
      take: 100,
    });
    const dayAgo = now.getTime() - DAY;
    const perIp = new Map<string, number>();
    for (const r of rows) if (r.ip_address && r.created_at.getTime() >= dayAgo) perIp.set(r.ip_address, (perIp.get(r.ip_address) ?? 0) + 1);
    return rows.map((r) => ({
      at: r.created_at,
      email: r.email,
      userId: r.user_id,
      reason: r.reason,
      device: deviceLabel(r.user_agent),
      location: r.location,
      ipAddress: r.ip_address,
      busyIp: !!r.ip_address && (perIp.get(r.ip_address) ?? 0) >= FAILED_IP_FLAG_COUNT,
    }));
  }

  /** Failed registrations across Atom (email taken, invalid details, server error), newest first. */
  async failedRegistrations() {
    const rows = await this.prisma.loginAttempt.findMany({
      where: { reason: { in: [...REGISTRATION_FAILURE_REASONS] } },
      orderBy: { created_at: 'desc' },
      take: 100,
    });
    return rows.map((r) => ({
      at: r.created_at,
      email: r.email,
      reason: r.reason,
      device: deviceLabel(r.user_agent),
      location: r.location,
      ipAddress: r.ip_address,
    }));
  }

  /** Sign one session out (it stops working at once). Recorded in the audit trail. */
  async revokeSession(sessionId: string) {
    const s = await this.prisma.session.findUnique({ where: { id: sessionId }, include: { user: { select: { first_name: true, last_name: true } } } });
    if (!s || s.kind !== 'ACCESS') throw new NotFoundException('Session not found');
    if (!s.is_active || s.revoked_at) throw new BadRequestException('That session has already ended');
    await this.prisma.session.update({ where: { id: s.id }, data: { is_active: false, revoked_at: new Date(), ended_reason: 'REVOKED' } });
    this.noteForAudit(s.user_id, `${s.user.first_name} ${s.user.last_name}`.trim(), 1);
    return { signedOut: 1 };
  }

  /** Sign a person out everywhere (every sign-in and refresh token). Recorded in the audit trail. */
  async revokeAll(userId: string) {
    const user = await this.prisma.user.findUnique({ where: { id: userId }, select: { first_name: true, last_name: true } });
    if (!user) throw new NotFoundException('User not found');
    const r = await this.prisma.session.updateMany({
      where: { user_id: userId, is_active: true, revoked_at: null },
      data: { is_active: false, revoked_at: new Date(), ended_reason: 'REVOKED' },
    });
    this.noteForAudit(userId, `${user.first_name} ${user.last_name}`.trim(), r.count);
    return { signedOut: r.count };
  }

  /** Sessions aren't audited record by record; note the sign-out so the task still gets an entry. */
  private noteForAudit(userId: string, name: string, count: number) {
    const ctx = RequestContext.get();
    if (!ctx) return;
    (ctx.auditChanges ??= []).push({ model: 'Session', id: userId, op: 'UPDATE', label: name, after: { signed_out_sessions: count } });
  }
}
