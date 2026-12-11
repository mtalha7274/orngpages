import {
  AddRedirectRequestSchema,
  SearchSettingsSchema,
  type SeoReviewResponse,
  UpdateSearchSettingsRequestSchema,
  UpdateSeoPageRequestSchema,
} from '@repo/shared';
import { InjectQueue } from '@nestjs/bullmq';
import {
  Body,
  Controller,
  Delete,
  Get,
  Header,
  HttpCode,
  Patch,
  Post,
  Put,
  Query,
  UnprocessableEntityException,
  UseGuards,
} from '@nestjs/common';
import type { Queue } from 'bullmq';
import { createZodDto, ZodSerializerDto } from 'nestjs-zod';
import { CurrentProject } from '../auth/current-project.decorator';
import { CurrentUser, type CurrentUserPayload } from '../auth/current-user.decorator';
import { NeedsRight, ProjectAccessGuard } from '../auth/project-access.guard';
import type { ProjectEntity } from '../database/entities';
import { queueSiteRerender } from '../publishing/project-jobs';
import { QUEUE_NAMES } from '../queue/queue-names';
import { SiteRedirectsService } from './redirects/site-redirects.service';
import { SearchSettingsService } from './search-settings.service';
import { SeoReviewService } from './seo-review.service';

class SearchSettingsDto extends createZodDto(SearchSettingsSchema) {}
class UpdateSearchSettingsDto extends createZodDto(UpdateSearchSettingsRequestSchema) {}
class UpdateSeoPageDto extends createZodDto(UpdateSeoPageRequestSchema) {}
class AddRedirectDto extends createZodDto(AddRedirectRequestSchema) {}

/** ANALYTICS-SEO-PLAN AS1.7.6, AS1.9-AS1.11, AS4.3: the SEO & AI search page. */
@UseGuards(ProjectAccessGuard)
@NeedsRight('edit')
@Controller('projects/:projectId')
export class SeoController {
  constructor(
    private readonly settings: SearchSettingsService,
    private readonly review: SeoReviewService,
    private readonly redirects: SiteRedirectsService,
    @InjectQueue(QUEUE_NAMES.publishing) private readonly publishQueue: Queue,
  ) {}

  @Get('seo')
  @NeedsRight('view')
  @Header('Cache-Control', 'no-store')
  read(@CurrentProject() project: ProjectEntity): Promise<SeoReviewResponse> {
    return this.review.review(project);
  }

  @Patch('seo/pages')
  @HttpCode(204)
  async updatePage(
    @CurrentProject() project: ProjectEntity,
    @CurrentUser() user: CurrentUserPayload,
    @Body() body: UpdateSeoPageDto,
  ): Promise<void> {
    await this.review.updatePage(project, project.userId, body, user.id);
  }

  @Post('seo/redirects')
  @HttpCode(204)
  async addRedirect(
    @CurrentProject() project: ProjectEntity,
    @Body() body: AddRedirectDto,
  ): Promise<void> {
    const review = await this.review.review(project);
    const paths = review.pages.map((page) => page.path);
    // The target must be a page (or, on a site with record pages, could be one: `/shop/blue-candle`).
    const target = body.toPath.split(/[?#]/)[0]!.replace(/\/+$/, '') || '/';
    if (!paths.includes(target) && !paths.some((path) => path.includes(':'))) {
      throw new UnprocessableEntityException({
        code: 'REDIRECT_REFUSED',
        message: `${target} isn't a page on your site. Pick one of your pages.`,
      });
    }
    const refused = await this.redirects.addOwner(project.id, body, paths);
    if (refused) {
      throw new UnprocessableEntityException({ code: 'REDIRECT_REFUSED', message: refused });
    }
    await this.afterRedirectChange(project);
  }

  @Delete('seo/redirects')
  @HttpCode(204)
  async removeRedirect(
    @CurrentProject() project: ProjectEntity,
    @Query('from') from: string | undefined,
  ): Promise<void> {
    if (from && (await this.redirects.remove(project.id, from))) {
      await this.afterRedirectChange(project);
    }
  }

  @Get('search-settings')
  @NeedsRight('view')
  @ZodSerializerDto(SearchSettingsDto)
  getSettings(@CurrentProject() project: ProjectEntity) {
    return this.settings.get(project);
  }

  @Put('search-settings')
  @ZodSerializerDto(SearchSettingsDto)
  updateSettings(@CurrentProject() project: ProjectEntity, @Body() body: UpdateSearchSettingsDto) {
    return this.settings.update(project, body);
  }

  /** Redirects ship with the live render, so a change re-renders it (the next publish would too). */
  private async afterRedirectChange(project: ProjectEntity): Promise<void> {
    if (project.activeDeploymentId) {
      await queueSiteRerender(this.publishQueue, project.id, { force: true });
    }
  }
}
