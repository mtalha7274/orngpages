import {
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  HttpCode,
  Post,
  Query,
  type RawBodyRequest,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import { SkipThrottle, Throttle } from '@nestjs/throttler';
import {
  type GitHubCallbackRequest,
  GitHubCallbackRequestSchema,
  type GitHubConnectRequest,
  GitHubConnectRequestSchema,
  type GitHubLinkRequest,
  GitHubLinkRequestSchema,
  type GitHubPushAnywayRequest,
  GitHubPushAnywayRequestSchema,
  type GitHubResolveRequest,
  GitHubResolveRequestSchema,
} from '@repo/shared';
import type { Request, Response } from 'express';
import { ZodValidationPipe } from 'nestjs-zod';
import { z } from 'zod';
import { CurrentProject } from '../../auth/current-project.decorator';
import { CurrentUser, type CurrentUserPayload } from '../../auth/current-user.decorator';
import { NoImpersonation } from '../../auth/no-impersonation.decorator';
import { ProjectAccessGuard } from '../../auth/project-access.guard';
import { Public } from '../../auth/public.decorator';
import type { ProjectEntity } from '../../database/entities';
import { GitHubService } from './github.service';
import { GitHubWebhookService } from './webhook';

const RepoQuerySchema = z.object({ installationId: z.coerce.number().int().positive() });

/** CODE-EXPORT-PLAN CE5.9: one project's GitHub card. */
@Controller('projects/:projectId/github')
@UseGuards(ProjectAccessGuard)
export class ProjectGitHubController {
  constructor(private readonly github: GitHubService) {}

  @Get()
  state(@CurrentUser() user: CurrentUserPayload, @CurrentProject() project: ProjectEntity) {
    return this.github.state(user.id, project);
  }

  @Get('repos')
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  repos(
    @CurrentUser() user: CurrentUserPayload,
    @Query(new ZodValidationPipe(RepoQuerySchema)) query: { installationId: number },
  ) {
    return this.github.repos(user.id, query.installationId);
  }

  @Post('link')
  @NoImpersonation()
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  link(
    @CurrentUser() user: CurrentUserPayload,
    @CurrentProject() project: ProjectEntity,
    @Body(new ZodValidationPipe(GitHubLinkRequestSchema)) body: GitHubLinkRequest,
  ) {
    return this.github.link(user.id, project, body);
  }

  /** Sync now. It can bring commits into the draft, so only the owner themselves (GC11.1). */
  @Post('push')
  @NoImpersonation()
  @HttpCode(202)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  push(@CurrentUser() user: CurrentUserPayload, @CurrentProject() project: ProjectEntity) {
    return this.github.pushNow(user.id, project);
  }

  /** CE1.19: yes to pushing secret-looking files to a public repo; only the owner themselves. */
  @Post('push-anyway')
  @NoImpersonation()
  @HttpCode(202)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  pushAnyway(
    @CurrentUser() user: CurrentUserPayload,
    @CurrentProject() project: ProjectEntity,
    @Body(new ZodValidationPipe(GitHubPushAnywayRequestSchema)) body: GitHubPushAnywayRequest,
  ) {
    return this.github.pushAnyway(user.id, project, body);
  }

  /** GC11.5 to GC11.7: the owner's answer to a conflict, a commit that can't come in, or one that opens data. */
  @Post('resolve')
  @NoImpersonation()
  @HttpCode(202)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  resolve(
    @CurrentUser() user: CurrentUserPayload,
    @CurrentProject() project: ProjectEntity,
    @Body(new ZodValidationPipe(GitHubResolveRequestSchema)) body: GitHubResolveRequest,
  ) {
    return this.github.resolve(user.id, project, body);
  }

  @Delete()
  @NoImpersonation()
  disconnect(@CurrentUser() user: CurrentUserPayload, @CurrentProject() project: ProjectEntity) {
    return this.github.disconnect(user.id, project);
  }
}

/** CE5.2, CE5.7: connecting GitHub and GitHub's webhook. */
@Controller('integrations/github')
export class GitHubIntegrationController {
  constructor(
    private readonly github: GitHubService,
    private readonly webhooks: GitHubWebhookService,
  ) {}

  @Post('connect')
  @NoImpersonation()
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  connect(
    @CurrentUser() user: CurrentUserPayload,
    @Body(new ZodValidationPipe(GitHubConnectRequestSchema)) body: GitHubConnectRequest,
  ) {
    return this.github.connect(user.id, body);
  }

  @Post('callback')
  @NoImpersonation()
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  callback(
    @CurrentUser() user: CurrentUserPayload,
    @Body(new ZodValidationPipe(GitHubCallbackRequestSchema)) body: GitHubCallbackRequest,
  ) {
    return this.github.callback(user.id, body);
  }

  /** GITHUB-CONNECT-PLAN GC6.2: forget the user's GitHub sign-in (revokes our grant); links keep pushing. */
  @Delete('authorization')
  @NoImpersonation()
  @HttpCode(204)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  async forget(@CurrentUser() user: CurrentUserPayload): Promise<void> {
    await this.github.forget(user.id);
  }

  /** CE5.7: answered at once; the event is handled on the queue. Its own 1 MB body limit is set in `main.ts`. */
  @Public()
  @SkipThrottle()
  @Post('webhook')
  async webhook(
    @Req() req: RawBodyRequest<Request>,
    @Headers('x-hub-signature-256') signature: string | undefined,
    @Headers('x-github-event') event: string | undefined,
    @Headers('x-github-delivery') deliveryId: string | undefined,
    @Res() res: Response,
  ): Promise<void> {
    const outcome = await this.webhooks.accept({
      rawBody: req.rawBody,
      signature,
      event,
      deliveryId,
    });
    if (outcome === 'bad_signature') {
      res.status(401).json({ received: false });
      return;
    }
    if (outcome === 'off') {
      res.status(404).json({ received: false });
      return;
    }
    res.status(202).json({ received: true });
  }
}
