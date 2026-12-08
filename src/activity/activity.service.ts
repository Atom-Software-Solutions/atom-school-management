import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { deviceLabel, ON_NOW_MS, sessionEnd } from './activity.logic';

const DAY = 24 * 60 * 60 * 1000;

/** Super-admin support view: who signs in, when, and for how long. */
@Injectable()
export class ActivityService {
  constructor(private readonly prisma: PrismaService) {}

  /** Every user with when they were last on, and their time on Atom over the last 30 days. */
  async users(now = new Date()) {
    const since = new Date(now.getTime() - 30 * DAY);
    const [users, sessions] = await Promise.all([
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
    ]);
    const byUser = new Map<string, typeof sessions>();
    for (const s of sessions) byUser.set(s.user_id, [...(byUser.get(s.user_id) ?? []), s]);

    return users
      .map((u) => {
        const mine = byUser.get(u.id) ?? [];
        const lastSeen = mine.reduce<Date | null>((latest, s) => {
          const t = s.last_active_at ?? s.created_at;
          return !latest || t > latest ? t : latest;
        }, null) ?? u.last_login;
        const onNow = mine.some(
          (s) => s.is_active && !s.revoked_at && s.expires_at > now && now.getTime() - (s.last_active_at ?? s.created_at).getTime() <= ON_NOW_MS,
        );
        return {
          id: u.id,
          name: `${u.first_name} ${u.last_name}`.trim(),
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
    const schools = schoolIds.length
      ? await this.prisma.school.findMany({ where: { id: { in: schoolIds } }, select: { id: true, name: true } })
      : [];
    return {
      user: { id: user.id, name: `${user.first_name} ${user.last_name}`.trim(), email: user.email },
      sessions: sessions.map((s) => ({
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
}
