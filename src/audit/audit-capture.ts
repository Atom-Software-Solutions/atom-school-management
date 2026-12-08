import type { PrismaClient } from '@prisma/client';
import { RequestContext } from '../common/request-context';
import { type Change, diff, MAX_CHANGES, NOT_AUDITED_MODELS, recordLabel, snapshot } from './audit.logic';

const WRITES = new Set(['create', 'update', 'upsert', 'delete', 'createMany', 'updateMany', 'deleteMany']);

/**
 * Database middleware: during a signed-in request, notes every record created, changed or deleted
 * (with before/after values of the changed fields) so the request's audit entry can list them.
 * Reading the "before" value costs one extra query per update/delete. Never blocks or fails a write:
 * if anything here goes wrong, the write still happens and that change just isn't listed.
 */
export interface CaptureParams {
  model?: string;
  action: string;
  args: any;
}

export function auditCapture(client: PrismaClient) {
  return async (params: CaptureParams, next: (params: CaptureParams) => Promise<any>) => {
    const ctx = RequestContext.get();
    const model = params.model;
    if (!ctx?.userId || !model || NOT_AUDITED_MODELS.has(model) || !WRITES.has(params.action)) return next(params);

    const delegate = (client as any)[model.charAt(0).toLowerCase() + model.slice(1)];
    let before: Record<string, unknown> | null = null;
    let beforeRows: Record<string, unknown>[] = [];
    try {
      if (['update', 'delete', 'upsert'].includes(params.action)) before = await delegate.findUnique({ where: params.args?.where });
      if (['updateMany', 'deleteMany'].includes(params.action)) beforeRows = await delegate.findMany({ where: params.args?.where, take: 50 });
    } catch {
      /* best-effort */
    }

    const result = await next(params);

    try {
      const changes = (ctx.auditChanges ??= []);
      if (changes.length >= MAX_CHANGES) return result;
      const push = (c: Change) => changes.push(c);
      switch (params.action) {
        case 'create':
          push({ model, id: result?.id ?? null, op: 'CREATE', label: recordLabel(result), after: snapshot(result) });
          break;
        case 'upsert':
        case 'update': {
          if (!before) {
            push({ model, id: result?.id ?? null, op: 'CREATE', label: recordLabel(result), after: snapshot(result) });
            break;
          }
          const d = diff(before, result);
          if (d.changedFields.length) push({ model, id: result?.id ?? null, op: 'UPDATE', label: recordLabel(result), before: d.before, after: d.after });
          break;
        }
        case 'delete':
          push({ model, id: (before?.id as string) ?? null, op: 'DELETE', label: recordLabel(before), before: snapshot(before) });
          break;
        case 'createMany':
          if (result?.count) push({ model, id: null, op: 'CREATE', label: null, count: result.count });
          break;
        case 'updateMany':
        case 'deleteMany':
          if (result?.count) {
            push({
              model,
              id: beforeRows.length === 1 ? ((beforeRows[0].id as string) ?? null) : null,
              op: params.action === 'updateMany' ? 'UPDATE' : 'DELETE',
              label: beforeRows.map(recordLabel).filter(Boolean).slice(0, 5).join(', ') || null,
              count: result.count,
              ...(params.action === 'updateMany' ? { after: snapshot(params.args?.data ?? null) } : {}),
            });
          }
          break;
      }
    } catch {
      /* best-effort */
    }
    return result;
  };
}
