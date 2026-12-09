/* oxlint-disable no-await-in-loop -- Database transactions, dependent workflows and browser journeys require ordered operations. */
import {
  Injectable,
  Logger,
  type OnApplicationBootstrap,
  type OnApplicationShutdown,
} from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource } from 'typeorm';
import { StorageService } from '../../storage/storage.service';
import { AppDbService } from '../app-db.service';
import { clearIdlePreview } from './preview-activity';

/**
 * Worker-only retention sweep; every app-table operation remains inside its project/environment scope. Hourly: expired
 * test accounts and state, old version checks, and (OFFER-PLAN OF4.6) what testers made in a preview unused for 30
 * days.
 */
@Injectable()
export class RuntimeCleanupService implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger(RuntimeCleanupService.name);
  private timer: ReturnType<typeof setInterval> | undefined;
  private running: Promise<void> | undefined;
  constructor(
    private readonly db: AppDbService,
    @InjectDataSource() private readonly main: DataSource,
    private readonly storage: StorageService,
  ) {}
  onApplicationBootstrap() {
    this.timer = setInterval(() => {
      if (!this.running)
        this.running = this.sweep()
          .catch((e: unknown) => this.logger.error(e instanceof Error ? e.message : String(e)))
          .finally(() => {
            this.running = undefined;
          });
    }, 60 * 60_000);
    this.timer.unref();
  }
  async onApplicationShutdown() {
    clearInterval(this.timer);
    await this.running;
  }
  async sweep(): Promise<void> {
    let cursor = '00000000-0000-0000-0000-000000000000';
    for (;;) {
      const projects = await this.main.query<
        { id: string; codeVersionId: string | null; deleted: boolean }[]
      >(
        `SELECT id,"codeVersionId","deletedAt" IS NOT NULL AS deleted FROM projects WHERE id>$1 ORDER BY id LIMIT 100`,
        [cursor],
      );
      if (!projects.length) break;
      // OF4.6: any chat run counts as using the project (the AI's preview changes are runs too).
      const lastRuns = new Map(
        (
          await this.main.query<{ projectId: string; at: Date }[]>(
            `SELECT "projectId", max("queuedAt") AS at FROM agent_runs WHERE "projectId" = ANY($1::uuid[]) GROUP BY 1`,
            [projects.map((project) => project.id)],
          )
        ).map((row) => [row.projectId, new Date(row.at)]),
      );
      for (const project of projects)
        for (const env of ['live', 'preview'] as const)
          await this.db.withAppScope(project.id, env, async (s) => {
            if (env === 'preview') {
              const files = await s.manager.query<{ key: string }[]>(
                `SELECT value->>'key' AS key FROM app_runtime_state WHERE "projectId"=$1 AND env=$2 AND kind='file' AND value->>'owner' IN (SELECT value->>'id' FROM app_runtime_state WHERE "projectId"=$1 AND env=$2 AND kind='user' AND "expiresAt"<now())`,
                [project.id, env],
              );
              for (const file of files) await this.storage.deleteObject('sites', file.key);
              await s.manager.query(
                `DELETE FROM app_runtime_state WHERE "projectId"=$1 AND env=$2 AND kind='file' AND value->>'owner' IN (SELECT value->>'id' FROM app_runtime_state WHERE "projectId"=$1 AND env=$2 AND kind='user' AND "expiresAt"<now())`,
                [project.id, env],
              );
            }
            if (env === 'preview')
              await s.manager.query(
                `DELETE FROM app_records WHERE "projectId"=$1 AND env=$2 AND "createdBy" IN (SELECT (value->>'id')::uuid FROM app_runtime_state WHERE "projectId"=$1 AND env=$2 AND kind='user' AND "expiresAt"<now())`,
                [project.id, env],
              );
            await s.manager.query(
              `DELETE FROM app_runtime_state WHERE "projectId"=$1 AND env=$2 AND ("expiresAt"<now() OR (kind='verification' AND key NOT LIKE $3))`,
              [project.id, env, `${project.codeVersionId ?? ''}:%`],
            );
            // A deleted project's preview goes with it at the purge, or comes back whole on a restore.
            if (env === 'preview' && !project.deleted) {
              const cleared = await clearIdlePreview(
                s,
                this.storage,
                lastRuns.get(project.id) ?? null,
              );
              if (cleared)
                this.logger.log(
                  `preview.cleared projectId=${project.id} files=${cleared.files} records=${cleared.records} accounts=${cleared.accounts}`,
                );
            }
          });
      cursor = projects.at(-1)!.id;
    }
  }
}
