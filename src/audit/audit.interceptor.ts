import { CallHandler, ExecutionContext, Injectable, Logger, NestInterceptor } from '@nestjs/common';
import { Observable, tap } from 'rxjs';
import { RequestContext } from '../common/request-context';
import { PrismaService } from '../prisma/prisma.service';
import { describe, NOT_AUDITED_PATHS, sensitiveView } from './audit.logic';

const CHANGING = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

/**
 * After each successful signed-in request, writes one audit entry: who, which school, what they
 * did (in words), and the records it changed (collected by auditCapture). Sensitive reads (a
 * student's details, report card downloads, exports) get an entry too. Requests that changed
 * nothing and weren't sensitive leave no entry. Writing the entry never delays or fails the response.
 */
@Injectable()
export class AuditInterceptor implements NestInterceptor {
  private readonly logger = new Logger(AuditInterceptor.name);

  constructor(private readonly prisma: PrismaService) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    if (context.getType() !== 'http') return next.handle();
    const req = context.switchToHttp().getRequest();
    const res = context.switchToHttp().getResponse();
    const method = String(req.method ?? 'GET').toUpperCase();
    const path = String(req.originalUrl ?? req.url ?? '').split('?')[0];
    return next.handle().pipe(
      tap(() => {
        try {
          this.record(req, res, method, path);
        } catch (e) {
          this.logger.warn(`Audit entry skipped for ${method} ${path}: ${e instanceof Error ? e.message : e}`);
        }
      }),
    );
  }

  private record(req: any, res: any, method: string, path: string) {
    const user = req.user;
    if (!user?.id || NOT_AUDITED_PATHS.some((p) => p.test(path))) return;
    const ctx = RequestContext.get();
    const changes = ctx?.auditChanges ?? [];
    const view = sensitiveView(method, path);
    if (!view && !(CHANGING.has(method) && changes.length)) return;

    const task = view ? null : describe(method, path, changes);
    // The school a change belongs to: its school_id, or the school itself when the record is a School
    const fromChanges = changes
      .map((c) => (c.model === 'School' ? c.id : (c.after?.school_id ?? c.before?.school_id)) as string | null | undefined)
      .find((x) => typeof x === 'string' && x);
    const schoolId = ctx?.schoolId ?? fromChanges ?? req.params?.schoolId ?? req.query?.schoolId ?? null;

    void this.prisma.auditEvent
      .create({
        data: {
          school_id: schoolId,
          actor_id: user.id,
          actor_role: ctx?.role ?? user.role ?? null,
          actor_support: user.account_role === 'SUPER_ADMIN',
          action: view ? view.action : task!.action,
          entity_type: view ? view.entityType : (task!.main?.model ?? null),
          entity_id: view ? view.entityId : (task!.main?.id ?? null),
          description: view ? view.description : task!.description,
          changes: changes.length ? (changes as any) : undefined,
          method,
          path,
          status_code: Number(res?.statusCode ?? 200),
          ip_address: req.ip ?? null,
        },
      })
      .catch((e: unknown) => this.logger.warn(`Couldn't write audit entry for ${method} ${path}: ${e instanceof Error ? e.message : e}`));
  }
}
