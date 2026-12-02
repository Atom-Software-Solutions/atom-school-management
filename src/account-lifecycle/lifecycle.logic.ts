/** Deleted users and schools can be restored for this many months, then they are purged. */
export const RESTORE_WINDOW_MONTHS = 6;
/** Assistant chats are kept this long after their last activity. */
export const CHAT_RETENTION_MONTHS = 12;

/** Roles that are school staff and hold a SchoolAdmin membership row. */
export const STAFF_ROLES = ['SCHOOL_ADMIN', 'TEACHER', 'BURSAR'] as const;

export function addMonths(date: Date, months: number): Date {
  const d = new Date(date.getTime());
  const day = d.getUTCDate();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() + months);
  // Clamp to the last day of the target month (e.g. 31 Aug + 6 months = 28/29 Feb)
  const lastDay = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  d.setUTCDate(Math.min(day, lastDay));
  return d;
}

/** Last moment a record deleted at `deletedAt` can be restored. */
export const restoreDeadline = (deletedAt: Date) => addMonths(deletedAt, RESTORE_WINDOW_MONTHS);

export const canRestore = (deletedAt: Date, now: Date = new Date()) => now <= restoreDeadline(deletedAt);

export function daysLeftToRestore(deletedAt: Date, now: Date = new Date()): number {
  const ms = restoreDeadline(deletedAt).getTime() - now.getTime();
  return Math.max(0, Math.ceil(ms / 86_400_000));
}

/** Records deleted before this moment are past the restore window and get permanently closed. */
export const purgeCutoff = (now: Date = new Date()) => addMonths(now, -RESTORE_WINDOW_MONTHS);

export const chatRetentionCutoff = (now: Date = new Date()) => addMonths(now, -CHAT_RETENTION_MONTHS);

/**
 * Why removing `targetId` from a school must be refused, or null if it's allowed.
 * `activeAdminIds` = ids of the school's active, non-deleted SCHOOL_ADMIN members.
 */
export function removalBlockReason(params: {
  actorId: string;
  targetId: string;
  targetRole: string;
  activeAdminIds: string[];
}): string | null {
  if (params.actorId === params.targetId) {
    return "You can't remove yourself from the school. Ask another admin to do it.";
  }
  if (params.targetRole === 'SCHOOL_ADMIN') {
    const others = params.activeAdminIds.filter((id) => id !== params.targetId);
    if (others.length === 0) {
      return "This is the school's last admin. Add another admin before removing them.";
    }
  }
  return null;
}

/**
 * Why changing `targetId`'s role at a school to `newRole` must be refused, or null if allowed.
 * `activeAdminIds` = active SCHOOL_ADMIN members of the school.
 */
export function roleChangeBlockReason(params: {
  actorId: string;
  targetId: string;
  currentRole: string;
  newRole: string;
  activeAdminIds: string[];
}): string | null {
  if (!(STAFF_ROLES as readonly string[]).includes(params.newRole)) {
    return 'Role must be Teacher, Bursar or School Admin';
  }
  if (params.currentRole === params.newRole) return 'They already have this role';
  if (params.actorId === params.targetId) {
    return "You can't change your own role. Ask another admin to do it.";
  }
  if (params.currentRole === 'SCHOOL_ADMIN') {
    const others = params.activeAdminIds.filter((id) => id !== params.targetId);
    if (others.length === 0) {
      return "This is the school's last admin. Make someone else an admin first.";
    }
  }
  return null;
}

/**
 * Placeholder email for a permanently closed user. The real address is kept in
 * `closed_email`; replacing it here frees the address for a new account.
 */
export const closedEmail = (userId: string) => `closed+${userId}@closed.invalid`;
