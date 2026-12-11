import {
  MAX_FORM_ORIGINS,
  normalizeFormOrigin,
  SetFormOriginsRequestSchema,
  SetOwnFormEndpointRequestSchema,
  type FormOriginsDto,
} from '@repo/shared';
import { InjectQueue } from '@nestjs/bullmq';
import { BadRequestException, Body, Controller, Get, Put, UseGuards } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import type { Queue } from 'bullmq';
import { createZodDto } from 'nestjs-zod';
import { Repository } from 'typeorm';
import { CurrentProject } from '../auth/current-project.decorator';
import { NeedsRight, ProjectAccessGuard } from '../auth/project-access.guard';
import { AppConfigService } from '../config/app-config.service';
import { ProjectEntity } from '../database/entities';
import { queueSiteRerender } from '../publishing/project-jobs';
import { QUEUE_NAMES } from '../queue/queue-names';
import { isPlatformOrigin } from './form-origin';
import { OutsideFormsService } from './outside-forms.service';
import { checkOwnEndpoint } from './own-endpoint';
import { CurrentUser, type CurrentUserPayload } from '../auth/current-user.decorator';
import { ProjectLogService } from '../project-log/project-log.service';

class SetFormOriginsRequestDto extends createZodDto(SetFormOriginsRequestSchema) {}
class SetOwnFormEndpointRequestDto extends createZodDto(SetOwnFormEndpointRequestSchema) {}

/** CODE-EXPORT-PLAN CE4.2: Sites where your forms work. CLONE-IMPORT-PLAN LF4.1: shown in Leads → Form settings, with
 * the owner's own address (LF4.3). */
@UseGuards(ProjectAccessGuard)
@NeedsRight('code')
@Controller('projects/:projectId/form-origins')
export class FormOriginsController {
  constructor(
    @InjectRepository(ProjectEntity) private readonly projects: Repository<ProjectEntity>,
    private readonly outside: OutsideFormsService,
    private readonly config: AppConfigService,
    @InjectQueue(QUEUE_NAMES.publishing) private readonly publishQueue: Queue,
    private readonly log: ProjectLogService,
  ) {}

  @Get()
  @NeedsRight('view')
  get(@CurrentProject() project: ProjectEntity): FormOriginsDto {
    return this.toDto(project, project.formOrigins ?? []);
  }

  /** LF4.3: where the site's forms post, the owner's own address or (null) Leads. The live site is re-rendered so its
   * forms post to the new place without a publish; the next publish and download use it too. */
  @Put('own-endpoint')
  async setOwnEndpoint(
    @CurrentProject() project: ProjectEntity,
    @CurrentUser() user: CurrentUserPayload,
    @Body() body: SetOwnFormEndpointRequestDto,
  ): Promise<FormOriginsDto> {
    let url: string | null = null;
    if (body.url) {
      const checked = await checkOwnEndpoint(body.url, this.outside.platformDomains());
      if (!checked.ok) {
        throw new BadRequestException({ code: 'INVALID_FORM_ENDPOINT', message: checked.message });
      }
      url = checked.url;
    }
    const before = project.formEndpointUrl ?? null;
    if (url !== before) {
      await this.projects.update(project.id, { formEndpointUrl: url });
      await queueSiteRerender(this.publishQueue, project.id, { force: true });
      await this.log.memberChange(
        project,
        user.id,
        'form-endpoint',
        `Changed where the site's forms send: ${before ?? 'Leads'} → ${url ?? 'Leads'}`,
        { from: before, to: url },
      );
    }
    return this.toDto({ id: project.id, formEndpointUrl: url }, project.formOrigins ?? []);
  }

  @Put()
  async set(
    @CurrentProject() project: ProjectEntity,
    @CurrentUser() user: CurrentUserPayload,
    @Body() body: SetFormOriginsRequestDto,
  ): Promise<FormOriginsDto> {
    const origins: string[] = [];
    for (const raw of body.origins) {
      const result = normalizeFormOrigin(raw);
      if (!result.ok) {
        throw new BadRequestException({
          code: 'INVALID_FORM_ORIGIN',
          message: `${raw}: ${result.message}`,
        });
      }
      if (isPlatformOrigin(result.origin, this.outside.platformDomains())) {
        throw new BadRequestException({
          code: 'INVALID_FORM_ORIGIN',
          message: `${raw}: forms on our own addresses already work. Add the other site's address.`,
        });
      }
      if (!origins.includes(result.origin)) {
        origins.push(result.origin);
      }
    }
    if (origins.length > MAX_FORM_ORIGINS) {
      throw new BadRequestException({
        code: 'TOO_MANY_FORM_ORIGINS',
        message: `Up to ${MAX_FORM_ORIGINS} sites.`,
      });
    }
    await this.projects.update(project.id, { formOrigins: origins });
    const before = project.formOrigins ?? [];
    const added = origins.filter((origin) => !before.includes(origin));
    const removed = before.filter((origin) => !origins.includes(origin));
    if (added.length > 0 || removed.length > 0) {
      await this.log.memberChange(
        project,
        user.id,
        'form-origins',
        [
          'Changed the outside sites whose forms send here',
          ...added.map((origin) => `+ ${origin}`),
          ...removed.map((origin) => `- ${origin}`),
        ].join('\n'),
        { added, removed },
      );
    }
    return this.toDto(project, origins);
  }

  private toDto(
    project: Pick<ProjectEntity, 'id' | 'formEndpointUrl'>,
    origins: string[],
  ): FormOriginsDto {
    return {
      origins,
      endpoint: `${this.config.get('core').APP_URL.replace(/\/$/, '')}/api/v1/forms/${project.id}`,
      ownEndpoint: project.formEndpointUrl ?? null,
    };
  }
}
