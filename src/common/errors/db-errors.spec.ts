import { ConflictException, HttpException, InternalServerErrorException, NotFoundException } from '@nestjs/common';
import { lastValueFrom, throwError } from 'rxjs';
import { clientErrorFor, isDatabaseError, safeErrorMessage } from './db-errors';
import { DatabaseErrorInterceptor, GENERIC_ERROR_MESSAGE } from './database-error.interceptor';
import { ErrorReporterService, MAX_REPORTS_PER_HOUR, REPORT_DEDUPE_MS } from './error-reporter.service';
import { HttpExceptionFilter } from '../filters/http-exception.filter';
import { PrismaExceptionFilter } from '../filters/prisma-exception.filter';

/** Shaped like Prisma's errors (matched by name/code, not by class). */
function prismaError(name: string, message: string, code?: string, meta?: object) {
  const e = new Error(message) as Error & { code?: string; meta?: object };
  e.name = name;
  if (code) e.code = code;
  if (meta) e.meta = meta;
  return e;
}
const SQL_LEAK = 'Invalid `prisma.student.findMany()` invocation: relation "student_mgt.students" does not exist';

describe('db errors', () => {
  it('recognises database errors', () => {
    expect(isDatabaseError(prismaError('PrismaClientKnownRequestError', 'x', 'P2002'))).toBe(true);
    expect(isDatabaseError(prismaError('PrismaClientInitializationError', "Can't reach database server"))).toBe(true);
    expect(isDatabaseError(prismaError('PrismaClientValidationError', SQL_LEAK))).toBe(true);
    expect(isDatabaseError(new Error('plain'))).toBe(false);
    expect(isDatabaseError(new NotFoundException())).toBe(false);
  });

  it('maps errors the user caused to clear messages', () => {
    const dup = clientErrorFor(prismaError('PrismaClientKnownRequestError', SQL_LEAK, 'P2002', { target: ['student_number'] }));
    expect(dup).toBeInstanceOf(ConflictException);
    expect(dup!.message).toBe('A record with this student number already exists');
    expect(clientErrorFor(prismaError('PrismaClientKnownRequestError', SQL_LEAK, 'P2025'))).toBeInstanceOf(NotFoundException);
    expect(clientErrorFor(prismaError('PrismaClientKnownRequestError', SQL_LEAK, 'P1001'))).toBeNull();
  });

  it('never returns database text as a safe message', () => {
    expect(safeErrorMessage(prismaError('PrismaClientValidationError', SQL_LEAK), 'Could not save')).toBe('Could not save');
    expect(safeErrorMessage(new NotFoundException('Student not found'))).toBe('Student not found');
  });
});

describe('DatabaseErrorInterceptor', () => {
  const ctx: any = {
    switchToHttp: () => ({ getRequest: () => ({ method: 'GET', originalUrl: '/api/students?search=Ann' }) }),
  };
  const run = async (err: unknown) => {
    const reporter = { report: jest.fn(() => 'ERR-1234ABCD') } as unknown as ErrorReporterService;
    const interceptor = new DatabaseErrorInterceptor(reporter);
    const result = await lastValueFrom(interceptor.intercept(ctx, { handle: () => throwError(() => err) })).catch((e) => e);
    return { result, reporter: reporter as unknown as { report: jest.Mock } };
  };

  it('hides unexpected database errors, reports them, and returns a reference', async () => {
    const err = prismaError('PrismaClientUnknownRequestError', SQL_LEAK);
    const { result, reporter } = await run(err);
    expect(result).toBeInstanceOf(InternalServerErrorException);
    const body = (result as HttpException).getResponse() as { message: string; reference: string };
    expect(body.message).toBe(`${GENERIC_ERROR_MESSAGE} Reference: ERR-1234ABCD`);
    expect(JSON.stringify(body)).not.toContain('student_mgt');
    // Reported with the path only: the query string can hold personal data
    expect(reporter.report).toHaveBeenCalledWith(err, { method: 'GET', path: '/api/students' });
  });

  it("doesn't report errors the user caused", async () => {
    const { result, reporter } = await run(prismaError('PrismaClientKnownRequestError', SQL_LEAK, 'P2025'));
    expect(result).toBeInstanceOf(NotFoundException);
    expect(reporter.report).not.toHaveBeenCalled();
  });

  it('passes other errors through unchanged', async () => {
    const err = new ConflictException('Already enrolled');
    const { result, reporter } = await run(err);
    expect(result).toBe(err);
    expect(reporter.report).not.toHaveBeenCalled();
  });
});

describe('global filters (errors outside handlers, e.g. in guards)', () => {
  const host = () => {
    const res: any = { status: jest.fn(() => res), json: jest.fn(() => res) };
    const h: any = { switchToHttp: () => ({ getResponse: () => res, getRequest: () => ({ method: 'GET', url: '/api/x' }) }) };
    return { h, res };
  };
  const reporter = { report: jest.fn(() => 'ERR-REF00001') } as unknown as ErrorReporterService;

  it('Prisma filter hides unknown database errors', () => {
    const { h, res } = host();
    new PrismaExceptionFilter(reporter).catch(prismaError('PrismaClientInitializationError', SQL_LEAK), h);
    expect(res.status).toHaveBeenCalledWith(500);
    expect(JSON.stringify(res.json.mock.calls[0][0])).not.toContain('student_mgt');
    expect(res.json.mock.calls[0][0].error.reference).toBe('ERR-REF00001');
  });

  it('HTTP filter never echoes the text of a non-HTTP error', () => {
    const { h, res } = host();
    new HttpExceptionFilter(reporter).catch(new Error(SQL_LEAK), h);
    expect(res.status).toHaveBeenCalledWith(500);
    expect(res.json.mock.calls[0][0].error.message).toContain('ERR-REF00001');
    expect(JSON.stringify(res.json.mock.calls[0][0])).not.toContain('student_mgt');
  });
});

describe('ErrorReporterService', () => {
  const make = () => {
    const email = { sendEmail: jest.fn(async () => undefined) };
    const config = { get: (k: string) => (k === 'NODE_ENV' ? 'production' : undefined) };
    return { service: new ErrorReporterService(email as any, config as any), email };
  };

  it('emails the same problem at most once per window', () => {
    const { service } = make();
    expect(service.shouldEmail('P1001|GET|/a', 0)).toBe(true);
    expect(service.shouldEmail('P1001|GET|/a', REPORT_DEDUPE_MS - 1)).toBe(false);
    expect(service.shouldEmail('P1001|GET|/b', 1)).toBe(true);
    expect(service.shouldEmail('P1001|GET|/a', REPORT_DEDUPE_MS)).toBe(true);
  });

  it('caps emails per hour', () => {
    const { service } = make();
    for (let i = 0; i < MAX_REPORTS_PER_HOUR; i++) expect(service.shouldEmail(`sig${i}`, i)).toBe(true);
    expect(service.shouldEmail('one-more', 100)).toBe(false);
  });

  it('sends support the details, never throws, and returns a reference', async () => {
    const { service, email } = make();
    const ref = service.report(prismaError('PrismaClientUnknownRequestError', SQL_LEAK), { method: 'GET', path: '/api/x' });
    expect(ref).toMatch(/^ERR-[0-9A-F]{8}$/);
    await new Promise((r) => setImmediate(r));
    const mail = (email.sendEmail.mock.calls[0] as any[])[0];
    expect(mail.to).toBe('info.atomsoftware@gmail.com');
    expect(mail.subject).toContain(ref);
    expect(mail.html).toContain('student_mgt.students');
  });
});
