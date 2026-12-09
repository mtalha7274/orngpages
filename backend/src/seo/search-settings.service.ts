import {
  type SearchSettings,
  SearchSettingsSchema,
  type UpdateSearchSettingsRequest,
  verificationToken,
} from '@repo/shared';
import { InjectQueue } from '@nestjs/bullmq';
import { Injectable, UnprocessableEntityException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import type { Queue } from 'bullmq';
import type { Repository } from 'typeorm';
import { ProjectEntity } from '../database/entities';
import { queueSiteRerender } from '../publishing/project-jobs';
import { QUEUE_NAMES } from '../queue/queue-names';
import { searchSettingsOf } from './render/search-files';

/** ANALYTICS-SEO-PLAN AS1.9-AS1.11: the owner's search settings. Saving re-renders the live site with them. */
@Injectable()
export class SearchSettingsService {
  constructor(
    @InjectRepository(ProjectEntity) private readonly projects: Repository<ProjectEntity>,
    @InjectQueue(QUEUE_NAMES.publishing) private readonly publishQueue: Queue,
  ) {}

  get(project: ProjectEntity): SearchSettings {
    return searchSettingsOf(project.searchSettings);
  }

  async update(
    project: ProjectEntity,
    change: UpdateSearchSettingsRequest,
  ): Promise<SearchSettings> {
    const current = this.get(project);
    const verification: Record<string, string | undefined> = { ...current.verification };
    for (const [site, pasted] of Object.entries(change.verification ?? {})) {
      verification[site] = pasted ? verificationToken(pasted) : undefined;
    }
    const parsed = SearchSettingsSchema.safeParse({
      hidden: change.hidden ?? current.hidden,
      blockAiTraining: change.blockAiTraining ?? current.blockAiTraining,
      verification: Object.fromEntries(
        Object.entries(verification).filter((entry) => entry[1] !== undefined),
      ),
    });
    if (!parsed.success) {
      throw new UnprocessableEntityException({
        code: 'INVALID_VERIFICATION',
        message: "That verification code doesn't look right. Paste the whole tag or just its code.",
      });
    }
    await this.projects.update(project.id, { searchSettings: parsed.data });
    if (project.activeDeploymentId) {
      await queueSiteRerender(this.publishQueue, project.id);
    }
    return parsed.data;
  }
}
