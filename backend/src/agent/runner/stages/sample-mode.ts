import { Injectable, Logger } from '@nestjs/common';
import {
  APP_DATA_PATH,
  APP_SCHEMA_PATH,
  isSampleMode,
  type ResolvedFeature,
  SAMPLE_DATA_FILE,
} from '@repo/shared/app';
import { CodeStoreService } from '../../../code/code-store.service';
import type { AgentRunEntity, ProjectEntity } from '../../../database/entities';
import type { ProjectKind } from '../../prompts/fragments';
import { storeWanted } from './store-setup';

/**
 * BUILDER-ENHANCEMENTS K1/K2: an app's first build is screens plus sample data. Only an app (not a website, and not a
 * store, which keeps its own setup by code) on an account whose apps run, built from nothing (no `app/schema.json`).
 */
export function startsOnSampleData(
  kind: ProjectKind,
  features: readonly ResolvedFeature[],
  runtimeEnabled: boolean,
): boolean {
  return runtimeEnabled && kind === 'app' && !storeWanted(features);
}

/** The summary of the save that puts an app on sample data (the owner sees it in the version history). */
export const SAMPLE_MODE_SUMMARY = 'Started on sample data';

@Injectable()
export class RunSampleMode {
  private readonly logger = new Logger(RunSampleMode.name);

  constructor(private readonly code: CodeStoreService) {}

  /**
   * Puts a never-built app on sample data (`app/data.json`) before its first build writes anything, so that build's
   * save works out the schema from its seed and screens. A project that already has a schema stays as it is. Whether
   * the app now runs on sample data.
   */
  async start(run: AgentRunEntity, project: ProjectEntity): Promise<boolean> {
    const files = await this.code.readFiles(project.id);
    if (isSampleMode(files)) {
      return true;
    }
    if (files.has(APP_SCHEMA_PATH) || files.has(APP_DATA_PATH)) {
      return false;
    }
    const result = await this.code.applyEdits(
      project.id,
      project.userId,
      [{ kind: 'write', path: APP_DATA_PATH, content: SAMPLE_DATA_FILE }],
      { source: 'MIGRATION', summary: SAMPLE_MODE_SUMMARY, runId: run.id },
    );
    if (!result.ok) {
      this.logger.warn(
        `agent.sample_mode.failed runId=${run.id} ${result.code} ${result.message.slice(0, 300)}`,
      );
      return false;
    }
    this.logger.log(`agent.sample_mode.on runId=${run.id} projectId=${project.id}`);
    return true;
  }
}
