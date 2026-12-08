import { ForbiddenException, Injectable, NestMiddleware } from '@nestjs/common';
import { AsyncLocalStorage } from 'async_hooks';

/**
 * Per-request record of which school the signed-in user is acting in, and their role there.
 * Set by JwtStrategy once the user is authenticated. A person can have a different role at
 * each school, so the role for a request is always the role at *this* school.
 */
interface RequestContextStore {
  userId?: string;
  /** School the request acts in (null/undefined = none, e.g. SUPER_ADMIN or no school yet) */
  schoolId?: string | null;
  role?: string;
  /** True for platform roles not tied to a school (SUPER_ADMIN) */
  platform?: boolean;
  /** Records changed during this request, for its audit entry (see audit/) */
  auditChanges?: import('../audit/audit.logic').Change[];
}

const storage = new AsyncLocalStorage<RequestContextStore>();

export const RequestContext = {
  get: (): RequestContextStore | undefined => storage.getStore(),
  set(values: RequestContextStore) {
    const store = storage.getStore();
    if (store) Object.assign(store, values);
  },
  /** Run `fn` inside a fresh context (used by the middleware and in tests). */
  run<T>(fn: () => T, initial: RequestContextStore = {}): T {
    return storage.run({ ...initial }, fn);
  },
};

/**
 * Call wherever a service confirms someone is a member of `schoolId`. Refuses when the
 * request is acting in a different school: otherwise an admin at school A who is only a
 * teacher at school B could pass A's role checks while changing B's records.
 */
export function assertActingSchool(schoolId: string | null | undefined) {
  const ctx = storage.getStore();
  if (!ctx || ctx.platform || !ctx.schoolId || !schoolId) return;
  if (ctx.schoolId !== schoolId) {
    throw new ForbiddenException('Switch to this school in Atom to work on its records');
  }
}

@Injectable()
export class RequestContextMiddleware implements NestMiddleware {
  use(_req: unknown, _res: unknown, next: () => void) {
    storage.run({}, next);
  }
}
