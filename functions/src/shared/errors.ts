import { HttpsError, type FunctionsErrorCode } from 'firebase-functions/v2/https';
import { logger } from 'firebase-functions';
import { ZodError } from 'zod';

/** An error whose message is safe to show to the caller. */
export class AppError extends Error {
  constructor(
    public readonly code: FunctionsErrorCode,
    message: string,
    public readonly details?: Record<string, unknown>,
  ) {
    super(message);
  }
}

export const fail = (
  code: FunctionsErrorCode,
  message: string,
  details?: Record<string, unknown>,
) => new AppError(code, message, details);

/**
 * Converts any thrown value into an HttpsError. Internal errors are logged with a
 * correlation id and returned as a generic message: stack traces never leave the server.
 */
export function toHttpsError(err: unknown, requestId: string): HttpsError {
  if (err instanceof HttpsError) return err;
  if (err instanceof AppError) return new HttpsError(err.code, err.message, err.details);
  if (err instanceof ZodError) {
    return new HttpsError('invalid-argument', 'Invalid request.', {
      issues: err.issues.slice(0, 10).map((i) => ({ path: i.path.join('.'), message: i.message })),
    });
  }
  logger.error('Unhandled error', {
    requestId,
    err: err instanceof Error ? err.stack : String(err),
  });
  return new HttpsError('internal', `Something went wrong. Reference: ${requestId}`);
}
