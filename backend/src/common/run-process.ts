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
    process.exitCode = 1;
  }
}
