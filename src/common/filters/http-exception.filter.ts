import {
  ExceptionFilter,
  Catch,
  ArgumentsHost,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import { GENERIC_ERROR_MESSAGE } from '../errors/database-error.interceptor';
import type { ErrorReporterService } from '../errors/error-reporter.service';

@Catch()
export class HttpExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger(HttpExceptionFilter.name);

  constructor(private readonly reporter?: ErrorReporterService) {}

  catch(exception: unknown, host: ArgumentsHost) {
    const ctx = host.switchToHttp();
    const response = ctx.getResponse();
    const request = ctx.getRequest();

    let status = HttpStatus.INTERNAL_SERVER_ERROR;
    let resBody: any = null;

    if (exception instanceof HttpException) {
      status = exception.getStatus();
      resBody = exception.getResponse();
    } else {
      // Unexpected error: its message may contain SQL or data, so never send it to the user
      const path = String(request?.originalUrl ?? request?.url ?? '').split('?')[0];
      const reference = this.reporter?.report(exception, { method: request?.method, path });
      resBody = {
        message: reference ? `${GENERIC_ERROR_MESSAGE} Reference: ${reference}` : GENERIC_ERROR_MESSAGE,
      };
    }

    let message = 'An error occurred';
    let errors: any = undefined;
    let param: any = undefined;
    let reason: string | undefined = undefined;
    let details: any = undefined;

    function extractValidationErrors(
      arr: any[],
    ): Array<{ field: string | null; message: string }> {
      const out: Array<{ field: string | null; message: string }> = [];

      function recurse(node: any, parentPath?: string) {
        if (!node) return;
        if (typeof node === 'string') {
          out.push({ field: parentPath || null, message: node });
          return;
        }

        // ValidationError shape from class-validator
        if (node.constraints && typeof node.constraints === 'object') {
          Object.values(node.constraints).forEach((m: any) => {
            const fieldPath = parentPath
              ? `${parentPath}.${node.property}`
              : node.property || null;
            out.push({ field: fieldPath, message: String(m) });
          });
        }

        // If there are children, recurse into them to collect nested messages
        if (Array.isArray(node.children) && node.children.length > 0) {
          node.children.forEach((child: any) =>
            recurse(
              child,
              parentPath ? `${parentPath}.${node.property}` : node.property,
            ),
          );
        }

        // If this node is an array (sometimes the top-level message is an array of strings or objects)
        if (Array.isArray(node)) {
          node.forEach((n) => recurse(n, parentPath));
        }
      }

      arr.forEach((item) => recurse(item));
      return out;
    }

    if (typeof resBody === 'string') {
      message = resBody;
    } else if (resBody && typeof resBody === 'object') {
      // Check if exceptionFactory already provided structured errors
      if (
        Array.isArray(resBody.errors) &&
        resBody.errors.length > 0 &&
        resBody.errors[0].field !== undefined
      ) {
        message = 'There were validation errors with your request.';
        errors = resBody.errors.map((error: any) => error.message);
      } else if (Array.isArray(resBody.message)) {
        message = 'There were validation errors with your request.';
        errors = extractValidationErrors(resBody.message);
      } else if (resBody.message) {
        message =
          typeof resBody.message === 'string'
            ? resBody.message
            : JSON.stringify(resBody.message);
      } else if (resBody.error) {
        message = resBody.error;
      }
      if (resBody.param) param = resBody.param;
      if (typeof resBody.code === 'string') reason = resBody.code;
      if (resBody.details && typeof resBody.details === 'object') details = resBody.details;
    }

    const type = this.mapType(status, exception);

    const payload: any = {
      error: {
        code: status,
        type,
        message,
      },
    };

    if (param) payload.error.param = param;
    if (reason) payload.error.reason = reason;
    if (details) payload.error.details = details;
    if (errors) payload.error.errors = errors;

    if (status >= 500) {
      this.logger.error(
        `${request.method} ${request.url} -> ${status}`,
        (exception as any)?.stack || JSON.stringify(exception),
      );
    } else {
      this.logger.warn(
        `${request.method} ${request.url} -> ${status}: ${message}`,
      );
    }

    response.status(status).json(payload);
  }

  private mapType(status: number, exception: unknown) {
    if (status === HttpStatus.BAD_REQUEST) {
      if (exception instanceof HttpException) {
        const res = exception.getResponse();
        if (
          res &&
          typeof res === 'object' &&
          Array.isArray((res as any).message)
        ) {
          return 'validation_error';
        }
      }
      return 'invalid_request_error';
    }
    if (status === HttpStatus.NOT_FOUND) return 'not_found_error';
    if (status === HttpStatus.FORBIDDEN) return 'forbidden_error';
    if (status === HttpStatus.UNAUTHORIZED) return 'authentication_error';
    if (status === HttpStatus.CONFLICT) return 'conflict_error';
    if (status >= 500) return 'internal_server_error';
    return 'unknown_error';
  }
}
