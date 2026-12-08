import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { type AuditScope, presentActor, scopeFilter, type Viewer } from './audit-access';

export interface AuditQuery {
  scope: AuditScope;
  schoolId?: string;
  actorId?: string;
  action?: string;
  entityType?: string;
  entityId?: string;
  from?: string;
  to?: string;
  q?: string;
  /** Id of the last entry of the previous page */
  cursor?: string;
  limit?: number;
}

/** Reading the audit trail (entries are written by AuditInterceptor). */
@Injectable()
export class AuditService {
  constructor(private readonly prisma: PrismaService) {}

  async list(viewer: Viewer, query: AuditQuery) {
    const take = Math.min(Math.max(query.limit ?? 50, 1), 100);
    const where: Record<string, any> = { ...scopeFilter(viewer, query.scope, query.schoolId) };
    // Filter by person: within "mine" it's always the viewer (scopeFilter already set it)
    if (query.actorId && query.scope !== 'mine') where.actor_id = query.actorId;
    if (query.action) where.action = query.action;
    if (query.entityType) where.entity_type = query.entityType;
    if (query.entityId) where.entity_id = query.entityId;
    if (query.from || query.to) {
      where.created_at = {
        ...(query.from ? { gte: new Date(query.from) } : {}),
        ...(query.to ? { lt: new Date(new Date(query.to).getTime() + 24 * 60 * 60 * 1000) } : {}),
      };
    }
    if (query.q?.trim()) where.description = { contains: query.q.trim(), mode: 'insensitive' };

    const rows = await this.prisma.auditEvent.findMany({
      where,
      orderBy: [{ created_at: 'desc' }, { id: 'desc' }],
      take: take + 1,
      ...(query.cursor ? { cursor: { id: query.cursor }, skip: 1 } : {}),
    });
    const page = rows.slice(0, take);

    const actorIds = [...new Set(page.map((r) => r.actor_id).filter((x): x is string => !!x))];
    const schoolIds = [...new Set(page.map((r) => r.school_id).filter((x): x is string => !!x))];
    const [users, schools] = await Promise.all([
      actorIds.length
        ? this.prisma.user.findMany({ where: { id: { in: actorIds } }, select: { id: true, first_name: true, last_name: true } })
        : Promise.resolve([] as { id: string; first_name: string; last_name: string }[]),
      schoolIds.length
        ? this.prisma.school.findMany({ where: { id: { in: schoolIds } }, select: { id: true, name: true } })
        : Promise.resolve([] as { id: string; name: string }[]),
    ]);
    const nameOf = (id: string | null) => {
      const u = users.find((x) => x.id === id);
      return u ? `${u.first_name} ${u.last_name}`.trim() : null;
    };

    return {
      entries: page.map((r) => ({
        id: r.id,
        at: r.created_at,
        action: r.action,
        description: r.description,
        entityType: r.entity_type,
        entityId: r.entity_id,
        school: r.school_id ? (schools.find((s) => s.id === r.school_id)?.name ?? null) : null,
        schoolId: r.school_id,
        actorRole: r.actor_role,
        changes: r.changes,
        ...presentActor(r, nameOf(r.actor_id), viewer),
      })),
      nextCursor: rows.length > take ? page[page.length - 1].id : null,
    };
  }

  /** People who appear in a scope's trail (for the person filter), with support masked for schools. */
  async people(viewer: Viewer, scope: AuditScope, schoolId?: string) {
    const where = scopeFilter(viewer, scope, schoolId);
    const actors = await this.prisma.auditEvent.findMany({ where, distinct: ['actor_id'], select: { actor_id: true, actor_support: true } });
    const ids = actors.filter((a) => a.actor_id && (!a.actor_support || viewer.accountRole === 'SUPER_ADMIN')).map((a) => a.actor_id!);
    const users = ids.length ? await this.prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, first_name: true, last_name: true } }) : [];
    return users.map((u) => ({ id: u.id, name: `${u.first_name} ${u.last_name}`.trim() })).sort((a, b) => a.name.localeCompare(b.name));
  }
}
