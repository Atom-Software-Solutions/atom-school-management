import { CallHandler, ExecutionContext, HttpException, Injectable, NestInterceptor } from '@nestjs/common';
import { Observable, catchError, from, mergeMap, throwError } from 'rxjs';
import { PrismaService } from '../prisma/prisma.service';
import { requestOrigin } from './request-origin';

/**
 * Failed registrations, stored in LoginAttempt beside failed sign-ins (same 90-day retention).
 * The REGISTER_ reasons are left out of the sign-in lockout, which counts only BAD_PASSWORD and
 * UNKNOWN_EMAIL, and user_id stays null so they never flag an existing account.
 */
export const REGISTRATION_FAILURE_REASONS = ['REGISTER_EMAIL_TAKEN', 'REGISTER_INVALID', 'REGISTER_ERROR'] as const;
export type RegistrationFailureReason = (typeof REGISTRATION_FAILURE_REASONS)[number];

/** Why a registration failed, from the error it threw (pure). */
export function registrationFailureReason(error: unknown): RegistrationFailureReason {
  if (error instanceof HttpException) {
    const status = error.getStatus();
    if (status === 409) return 'REGISTER_EMAIL_TAKEN';
    if (status >= 400 && status < 500) return 'REGISTER_INVALID';
    return 'REGISTER_ERROR';
  }
  // A unique-constraint race the service's own check didn't catch
  if ((error as { code?: string } | null)?.code === 'P2002') return 'REGISTER_EMAIL_TAKEN';
  return 'REGISTER_ERROR';
}

/**
 * Records every failed POST /auth/register, then rethrows so the person sees the same error.
 * Pipes run inside next.handle(), so validation failures are caught too. Recording is best-effort.
 * It can't record a request that never reached the app (a crashed function, a network failure).
 */
@Injectable()
export class FailedRegistrationInterceptor implements NestInterceptor {
  constructor(private prisma: PrismaService) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const req = context.switchToHttp().getRequest();
    return next.handle().pipe(
      catchError((error) => {
        const { ipAddress, userAgent, location } = requestOrigin(req);
        const email = typeof req.body?.email === 'string' ? req.body.email : '';
        // Awaited before the error goes out, so a serverless function isn't frozen mid-write
        const record = this.prisma.loginAttempt
          .create({
            data: {
              email: email.trim().toLowerCase().slice(0, 320),
              user_id: null,
              reason: registrationFailureReason(error),
              ip_address: ipAddress ?? null,
              user_agent: userAgent?.slice(0, 500) ?? null,
              location: location ?? null,
            },
          })
          .catch(() => undefined);
        return from(record).pipe(mergeMap(() => throwError(() => error)));
      }),
    );
  }
}
