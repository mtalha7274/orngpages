import { Inject, Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import type Redis from 'ioredis';
import { Repository } from 'typeorm';
import { CodeStoreService } from '../code/code-store.service';
import { extractForms, type PublishedForm } from '../code/publish/render-code-site';
import { DeploymentEntity, type ProjectEntity } from '../database/entities';
import { REDIS_CLIENT } from '../redis/redis.module';
import { liveFormRules, type FormFieldRules } from '../site-host/form-submission.service';

const CACHE_TTL_SECONDS = 7 * 24 * 60 * 60;
const BUILD_LOCK_SECONDS = 120;

/**
 * CODE-EXPORT-PLAN CE4.2: the lead forms an exported copy may post to, from the project's **current code** (it may
 * never have been published), then the live deployment's. The head's forms are built once per code version and kept
 * in Redis under that version, so a post costs one lookup; a new save gets a new key.
 */
@Injectable()
export class HeadFormsService {
  private readonly logger = new Logger(HeadFormsService.name);

  constructor(
    private readonly codeStore: CodeStoreService,
    @InjectRepository(DeploymentEntity) private readonly deployments: Repository<DeploymentEntity>,
    @Inject(REDIS_CLIENT) private readonly redis: Redis,
  ) {}

  async find(
    project: Pick<ProjectEntity, 'id' | 'codeVersionId' | 'activeDeploymentId'>,
    formKey: string,
  ): Promise<FormFieldRules | null> {
    const head = (await this.headForms(project))?.find((form) => form.formKey === formKey);
    if (head) {
      return { phone: head.phone, message: head.message, fields: head.fields };
    }
    if (!project.activeDeploymentId) {
      return null;
    }
    const deployment = await this.deployments.findOne({
      where: { id: project.activeDeploymentId },
      select: { id: true, snapshot: true },
    });
    return deployment ? liveFormRules(deployment, formKey) : null;
  }

  /** Null while another post is building them (the live forms answer meanwhile) or for a site with no code yet. */
  private async headForms(
    project: Pick<ProjectEntity, 'id' | 'codeVersionId'>,
  ): Promise<PublishedForm[] | null> {
    if (!project.codeVersionId) {
      return null;
    }
    const key = `form-head:${project.id}:${project.codeVersionId}`;
    const cached = await this.redis.get(key).catch(() => null);
    if (cached) {
      return JSON.parse(cached) as PublishedForm[];
    }
    const locked = await this.redis
      .set(`${key}:lock`, '1', 'EX', BUILD_LOCK_SECONDS, 'NX')
      .catch(() => 'OK');
    if (locked !== 'OK') {
      return null;
    }
    try {
      const build = await this.codeStore.buildCurrent(project.id);
      if (!build.ok) {
        this.logger.warn(`forms.head_build_failed projectId=${project.id}`);
        return null;
      }
      const forms = extractForms(Object.values(build.pages));
      await this.redis
        .set(key, JSON.stringify(forms), 'EX', CACHE_TTL_SECONDS)
        .catch(() => undefined);
      return forms;
    } finally {
      await this.redis.del(`${key}:lock`).catch(() => undefined);
    }
  }
}
