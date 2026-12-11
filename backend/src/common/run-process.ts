import { Logger } from '@nestjs/common';
import { ConfigValidationError } from '../config/env.schema';

/** Starts a process entrypoint and turns startup failures into a readable message + non-zero exit. */
export async function runProcess(name: string, start: () => Promise<void>): Promise<void> {
  try {
    await start();
  } catch (error) {
    const logger = new Logger(name);
    if (error instanceof ConfigValidationError) {
      const env = process.env.APP_ENV === 'prod' ? 'prod' : 'dev';
      logger.error(
        `Invalid configuration. Fix these values in backend/.env.${env} or the root .env.${env}:\n${error.message}`,
      );
    } else {
      logger.error('Failed to start', error instanceof Error ? error.stack : String(error));
    }
    // Exit, not just set the code: open Redis and queue connections would keep a half-started process alive, and
    // a container that stays "up" doing nothing hides the failure (the worker, 2026-12-11). Exiting lets Docker
    // restart it and a deploy's health wait fail and roll back. The short wait lets the log line out.
    process.exitCode = 1;
    setTimeout(() => process.exit(1), 500).unref();
  }
}
