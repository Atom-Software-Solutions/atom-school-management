/**
 * Who can read which audit entries (pure: no database). Enforced on the server for every request.
 *
 * mine    everyone: only their own entries
 * school  School Admins: every entry for the school they're working in (super admins: any school)
 * all     super admins only: every school
 *
 * For anyone but a super admin, support staff appear as "Atom support" and IP addresses are hidden.
 */
import { ForbiddenException } from '@nestjs/common';

export type AuditScope = 'mine' | 'school' | 'all';

export interface Viewer {
  id: string;
  /** Role at the acting school (or SUPER_ADMIN) */
  role?: string | null;
  accountRole?: string | null;
  /** School the request acts in */
  schoolId?: string | null;
}

export const isSupport = (v: Viewer) => v.accountRole === 'SUPER_ADMIN';

/** The base filter a viewer may see for a scope; refuses scopes they can't use. */
export function scopeFilter(v: Viewer, scope: AuditScope, requestedSchoolId?: string | null): Record<string, unknown> {
  if (scope === 'mine') return { actor_id: v.id };
  if (scope === 'school') {
    if (isSupport(v)) {
      const school = requestedSchoolId ?? v.schoolId;
      if (!school) throw new ForbiddenException('Choose a school');
      return { school_id: school };
    }
    if (v.role !== 'SCHOOL_ADMIN' || !v.schoolId) throw new ForbiddenException("Only a School Admin can see the school's audit trail");
    if (requestedSchoolId && requestedSchoolId !== v.schoolId) throw new ForbiddenException("You can only see your own school's audit trail");
    return { school_id: v.schoolId };
  }
  if (!isSupport(v)) throw new ForbiddenException('Only Atom support can see every school');
  return requestedSchoolId ? { school_id: requestedSchoolId } : {};
}

export interface AuditRow {
  actor_id: string | null;
  actor_support: boolean;
  ip_address: string | null;
}

/** What a viewer is shown of who did it: support staff become "Atom support" for schools; IPs only for support. */
export function presentActor<T extends AuditRow>(row: T, actorName: string | null, viewer: Viewer) {
  const support = isSupport(viewer);
  const masked = row.actor_support && !support;
  return {
    actorId: masked ? null : row.actor_id,
    actorName: masked ? 'Atom support' : (actorName ?? (row.actor_support ? 'Atom support' : 'Unknown user')),
    isSupport: row.actor_support,
    ipAddress: support ? row.ip_address : null,
  };
}
