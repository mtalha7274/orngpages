import {
  type ArgumentsHost,
  Catch,
  type ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import type { Response } from 'express';
import { ZodValidationException } from 'nestjs-zod';
import type { ApiErrorEnvelope } from '@repo/shared';
import type { z } from 'zod';
import { captureException } from '../../observability/sentry';

const logger = new Logger('exceptions');

interface PgErrorLike {
  code?: string;
}

function isPgError(error: unknown): error is PgErrorLike {
  return typeof error === 'object' && error !== null && 'code' in error;
}

/** Terminus (`@nestjs/terminus`) throws `ServiceUnavailableException(result)` where `result` already has
 * this shape — pass it through as-is instead of flattening it into the API error envelope, since ops
 * tooling and the `/health/ready` probe depend on the per-indicator detail. */
function isHealthCheckResult(payload: unknown): payload is Record<string, unknown> {
  return (
    typeof payload === 'object' && payload !== null && 'info' in payload && 'details' in payload
  );
}

/**
 * Maps every thrown error to the §5.4 envelope `{ error: { code, message, details? } }` (B1.3.3). Order
 * matters: more specific error types are checked before the generic HttpException/500 fallback.
 */
@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  catch(exception: unknown, host: ArgumentsHost): void {
    const response = host.switchToHttp().getResponse<Response>();
    if (exception instanceof HttpException && isHealthCheckResult(exception.getResponse())) {
      response.status(exception.getStatus()).json(exception.getResponse());
      return;
    }
    const { status, body } = this.toEnvelope(exception);
    response.status(status).json(body);
  }

  private toEnvelope(exception: unknown): { status: number; body: ApiErrorEnvelope } {
    if (exception instanceof ZodValidationException) {
      const zodError = exception.getZodError() as z.ZodError;
      const fieldErrors: Record<string, string[]> = {};
      for (const issue of zodError.issues) {
        const path = issue.path.join('.') || '_root';
        (fieldErrors[path] ??= []).push(issue.message);
      }
      return {
        status: HttpStatus.UNPROCESSABLE_ENTITY,
        body: {
          error: {
            code: 'VALIDATION_FAILED',
            message: 'Some fields need attention.',
            details: { fieldErrors },
          },
        },
      };
    }

    if (exception instanceof HttpException) {
      const status = exception.getStatus();
      const payload = exception.getResponse();
      const payloadObject =
        typeof payload === 'object' && payload !== null ? (payload as Record<string, unknown>) : {};
      const message =
        typeof payload === 'string'
          ? payload
          : ((payloadObject.message as string | string[] | undefined) ?? exception.message);
      // A service throws e.g. `new ConflictException({ code: 'EMAIL_TAKEN', message })` for a specific,
      // frontend-meaningful code; fall back to a generic one derived from the status when it didn't.
      const code =
        typeof payloadObject.code === 'string' ? payloadObject.code : httpStatusCode(status);
      return {
        status,
        body: {
          error: {
            code,
            message: Array.isArray(message) ? message[0]! : message,
            ...(payloadObject.details !== undefined ? { details: payloadObject.details } : {}),
          },
        },
      };
    }

    if (isPgError(exception) && exception.code === '23505') {
      return {
        status: HttpStatus.CONFLICT,
        body: { error: { code: 'CONFLICT', message: 'Already exists.' } },
      };
    }

    logger.error(
      'Unhandled exception',
      exception instanceof Error ? exception.stack : String(exception),
    );
    captureException(exception);
    return {
      status: HttpStatus.INTERNAL_SERVER_ERROR,
      body: {
        error: { code: 'INTERNAL_ERROR', message: 'Something went wrong. Please try again.' },
      },
    };
  }
}

const HTTP_STATUS_CODES: Partial<Record<HttpStatus, string>> = {
  [HttpStatus.BAD_REQUEST]: 'BAD_REQUEST',
  [HttpStatus.UNAUTHORIZED]: 'UNAUTHORIZED',
  [HttpStatus.FORBIDDEN]: 'FORBIDDEN',
  [HttpStatus.NOT_FOUND]: 'NOT_FOUND',
  [HttpStatus.CONFLICT]: 'CONFLICT',
  [HttpStatus.TOO_MANY_REQUESTS]: 'RATE_LIMITED',
  [HttpStatus.UNPROCESSABLE_ENTITY]: 'VALIDATION_FAILED',
};

function httpStatusCode(status: HttpStatus): string {
  return HTTP_STATUS_CODES[status] ?? 'ERROR';
}
