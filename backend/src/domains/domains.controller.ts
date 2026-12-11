import type { DomainEmailCheck } from '@repo/shared/domains';
import { normalizeDomainInput } from '@repo/shared/domains';
import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Post,
  Put,
  Query,
  UseGuards,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { ZodSerializerDto } from 'nestjs-zod';
import { CurrentProject } from '../auth/current-project.decorator';
import { NeedsRight, ProjectAccessGuard } from '../auth/project-access.guard';
import type { ProjectEntity } from '../database/entities';
import { DomainsService } from './domains.service';
import { checkDomainEmail } from './email-safety';
import { ConnectDomainRequestDto, DomainStateDto } from './dto';
import { CurrentUser, type CurrentUserPayload } from '../auth/current-user.decorator';
import { ProjectLogService } from '../project-log/project-log.service';

/** B12.3.3's "throttled 6/min" for the manual re-check button, overriding the default 120/min bucket. */
const CHECK_THROTTLE = { default: { limit: 6, ttl: 60_000 } };

@UseGuards(ProjectAccessGuard)
@NeedsRight('domains')
@Controller('projects/:projectId/domain')
export class DomainsController {
  constructor(
    private readonly domains: DomainsService,
    private readonly log: ProjectLogService,
  ) {}

  /** EXPERIENCE-PLAN U8.1: the email on this domain, before connecting (it stays working). */
  @Get('email-check')
  @NeedsRight('view')
  @Throttle(CHECK_THROTTLE)
  async emailCheck(@Query('domain') domain: string | undefined): Promise<DomainEmailCheck> {
    const normalized = normalizeDomainInput(domain ?? '');
    if (!normalized) {
      throw new BadRequestException({ code: 'INVALID_DOMAIN', message: 'Enter a valid domain.' });
    }
    return checkDomainEmail(normalized.apexHostname);
  }

  @Get()
  @NeedsRight('view')
  @ZodSerializerDto(DomainStateDto)
  get(@CurrentProject() project: ProjectEntity) {
    return this.domains.get(project);
  }

  @Put()
  @ZodSerializerDto(DomainStateDto)
  async connect(
    @CurrentProject() project: ProjectEntity,
    @CurrentUser() user: CurrentUserPayload,
    @Body() body: ConnectDomainRequestDto,
  ) {
    const state = await this.domains.connect(project, body.domain);
    await this.log.memberChange(project, user.id, 'domain', `Connected the domain ${body.domain}`, {
      from: project.customDomain,
      to: body.domain,
    });
    return state;
  }

  @Post('check')
  @Throttle(CHECK_THROTTLE)
  @ZodSerializerDto(DomainStateDto)
  checkNow(@CurrentProject() project: ProjectEntity) {
    return this.domains.checkNow(project);
  }

  @Delete()
  @HttpCode(204)
  async remove(
    @CurrentProject() project: ProjectEntity,
    @CurrentUser() user: CurrentUserPayload,
  ): Promise<void> {
    await this.domains.remove(project);
    await this.log.memberChange(project, user.id, 'domain', 'Removed the custom domain', {
      from: project.customDomain,
      to: null,
    });
  }
}
