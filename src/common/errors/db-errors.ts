import {
  BadRequestException,
  ConflictException,
  HttpException,
  NotFoundException,
} from '@nestjs/common';

/** Prisma's error classes, matched by name so this works with any generated client. */
const PRISMA_ERROR_NAMES = new Set([
  'PrismaClientKnownRequestError',
  'PrismaClientUnknownRequestError',
  'PrismaClientRustPanicError',
  'PrismaClientInitializationError',
  'PrismaClientValidationError',
]);

/** True for any error raised by the database client. Its message can contain SQL, table names or data. */
export function isDatabaseError(err: unknown): err is Error & { code?: string; meta?: Record<string, unknown> } {
  if (!err || typeof err !== 'object') return false;
  const name = (err as Error).name ?? (err as object).constructor?.name;
  if (PRISMA_ERROR_NAMES.has(name)) return true;
  const code = (err as { code?: unknown }).code;
  return typeof code === 'string' && /^P\d{4}$/.test(code);
}

/**
 * Database errors caused by the request itself (duplicate, missing record...). These get a
 * clear message for the user and are not reported to support.
 */
export function clientErrorFor(err: unknown): HttpException | null {
  if (!isDatabaseError(err)) return null;
  switch (err.code) {
    case 'P2002': {
      const target = err.meta?.target;
      const field = Array.isArray(target) ? target[0] : typeof target === 'string' ? target : undefined;
      return new ConflictException(
        field ? `A record with this ${String(field).replace(/_/g, ' ')} already exists` : 'This record already exists',
      );
    }
    case 'P2025':
      return new NotFoundException('Record not found');
    case 'P2003':
      return new BadRequestException('This refers to a record that does not exist');
    case 'P2014':
      return new BadRequestException('This change would break a link between records');
    default:
      return null;
  }
}

/** Text that is safe to show a user for any error: database details are never included. */
export function safeErrorMessage(err: unknown, fallback = 'Something went wrong'): string {
  if (isDatabaseError(err)) return clientErrorFor(err)?.message ?? fallback;
  if (err instanceof HttpException) return err.message;
  if (err instanceof Error && err.message) return err.message;
  return fallback;
}
