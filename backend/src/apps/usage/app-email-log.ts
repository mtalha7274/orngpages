import { Logger } from '@nestjs/common';
import type { AppEnv } from '../../database/entities';
import type { AppDbService } from '../app-db.service';

export type AppEmailKind = 'sign_in' | 'order';

const logger = new Logger('AppEmailLog');

/**
 * OFFER-PLAN OF3.3: one row per email an app sent (a sign-in link, an order email), for the worker's monthly metering
 * (`EmailMeteringService`). Written as the app role, which may only insert rows for its own project (migration 045),
 * after the email went out. A failed write is logged, never the sender's problem: the email is already sent.
 */
export async function logAppEmail(
  db: AppDbService,
  projectId: string,
  env: AppEnv,
  kind: AppEmailKind,
): Promise<void> {
  try {
    await db.withAppScope(projectId, env, (s) =>
      s.manager.query(
        `INSERT INTO app_email_log ("projectId", "userId", env, kind)
         SELECT id, "userId", $2, $3 FROM projects WHERE id = $1`,
        [projectId, env, kind],
      ),
    );
  } catch (error) {
    logger.warn(
      `app_email.log_failed projectId=${projectId} kind=${kind} error=${error instanceof Error ? error.message : String(error)}`,
    );
  }
}
