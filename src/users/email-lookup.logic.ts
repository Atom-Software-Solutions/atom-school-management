// "Add person": what happens to an email before it's added, so the admin knows whether it's a new
// account, someone added back (keeping their own name and password), or not possible.

export type EmailLookup =
  | { status: 'new' }
  | { status: 'existing'; firstName: string; lastName: string; hasPassword: boolean }
  | { status: 'member'; firstName: string; lastName: string }
  | { status: 'deleted' }
  | { status: 'not_staff' }
  | { status: 'invalid' };

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
/** Roles whose accounts can't be added as school staff */
const NOT_STAFF = ['SUPER_ADMIN', 'PARENT', 'STUDENT'];

/**
 * Mirrors UsersService.create: an existing staff account is linked (its names are kept), a deleted
 * one must be restored by support, and other account types can't become staff. Names are only
 * returned for accounts this school can add or already has.
 */
export function classifyEmail(
  email: string,
  user: { first_name: string; last_name: string; role: string; deleted_at: Date | null; password_set_at: Date | null } | null,
  isMemberHere: boolean,
): EmailLookup {
  if (!EMAIL.test(email)) return { status: 'invalid' };
  if (!user) return { status: 'new' };
  if (user.deleted_at) return { status: 'deleted' };
  if (isMemberHere) return { status: 'member', firstName: user.first_name, lastName: user.last_name };
  if (NOT_STAFF.includes(user.role)) return { status: 'not_staff' };
  return { status: 'existing', firstName: user.first_name, lastName: user.last_name, hasPassword: !!user.password_set_at };
}
