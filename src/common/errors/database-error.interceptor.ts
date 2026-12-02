import {
  CallHandler,
  ExecutionContext,
  Injectable,
  InternalServerErrorException,
  NestInterceptor,
} from '@nestjs/common';
import { Observable, catchError, throwError } from 'rxjs';
import { clientErrorFor, isDatabaseError } from './db-errors';
import { ErrorReporterService } from './error-reporter.service';

export const GENERIC_ERROR_MESSAGE =
  "Something went wrong on our side. We've been notified and will look into it.";

/** The response for an unexpected error: no database details, just a reference for support. */
export function unexpectedErrorException(reference: string) {
  return new InternalServerErrorException({
    message: `${GENERIC_ERROR_MESSAGE} Reference: ${reference}`,
    reference,
  });
}

/**
 * Database errors never reach the user as-is. Errors the user caused (duplicate, not found)
 * become a clear 4xx message; anything else becomes a generic 500 with a reference, and the
 * full error is emailed to support.
 */
@Injectable()
export class DatabaseErrorInterceptor implements NestInterceptor {
  constructor(private readonly reporter: ErrorReporterService) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    return next.handle().pipe(
      catchError((err: unknown) => {
        if (!isDatabaseError(err)) return throwError(() => err);
        const clientError = clientErrorFor(err);
        if (clientError) return throwError(() => clientError);
        const req = context.switchToHttp().getRequest<{ method?: string; originalUrl?: string; url?: string }>();
        const path = (req?.originalUrl ?? req?.url ?? '').split('?')[0];
        const reference = this.reporter.report(err, { method: req?.method, path });
        return throwError(() => unexpectedErrorException(reference));
      }),
    );
  }
}
