import {
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  HttpCode,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  type RawBodyRequest,
  Req,
  UseGuards,
} from '@nestjs/common';
import { SkipThrottle, Throttle } from '@nestjs/throttler';
import {
  type AnswerBackendChange,
  AnswerBackendChangeSchema,
  type BackendChange,
  type BackendChanges,
  type BackendConnectResult,
  type BackendConnectStart,
  BackendOptionsSchema,
  type ChooseBackend,
  ChooseBackendSchema,
  type BackendOverviewDto,
  BackendOverviewDtoSchema,
  type FinishBackendConnect,
  FinishBackendConnectSchema,
  ProjectBackendStateSchema,
  type SetBackendStep,
  SetBackendStepSchema,
  type StartBackendConnect,
  StartBackendConnectSchema,
  SupabaseAccountSchema,
} from '@repo/shared/backend';
import { InjectRepository } from '@nestjs/typeorm';
import type { Request } from 'express';
import type { Repository } from 'typeorm';
import { createZodDto, ZodSerializerDto, ZodValidationPipe } from 'nestjs-zod';
import { BackendContinuationService } from '../../agent/continuation/backend-continuation.service';
import { CurrentProject } from '../../auth/current-project.decorator';
import { CurrentUser, type CurrentUserPayload } from '../../auth/current-user.decorator';
import { NoImpersonation } from '../../auth/no-impersonation.decorator';
import { Public } from '../../auth/public.decorator';
import { NeedsRight, ProjectAccessGuard } from '../../auth/project-access.guard';
import { ProjectEntity } from '../../database/entities';
import { SupabaseBackendService } from './supabase-backend.service';
import { SupabaseChangesService, toBackendChange } from './supabase-changes.service';
import { type EmailHookAnswer, SupabaseEmailHookService } from './supabase-email-hook.service';
import { SupabaseOverviewService } from './supabase-overview.service';
import { SupabaseStepsService } from './supabase-steps.service';

class ProjectBackendStateDto extends createZodDto(ProjectBackendStateSchema) {}
class BackendOverviewResponse extends createZodDto(BackendOverviewDtoSchema) {}
class BackendOptionsDto extends createZodDto(BackendOptionsSchema) {}
class SupabaseAccountDto extends createZodDto(SupabaseAccountSchema) {}

/**
 * EXTERNAL-BACKEND-PLAN EB2.4: a project's Supabase page. Anyone on the project sees how the backend is doing; only its
 * owner connects, changes or disconnects, and never through "Open as user".
 */
@Controller('projects/:projectId/backend')
@UseGuards(ProjectAccessGuard)
export class ProjectBackendController {
  constructor(
    private readonly backends: SupabaseBackendService,
    private readonly changes: SupabaseChangesService,
    private readonly overviews: SupabaseOverviewService,
    private readonly steps: SupabaseStepsService,
    private readonly chat: BackendContinuationService,
  ) {}

  @Get()
  @NeedsRight('view')
  @ZodSerializerDto(ProjectBackendStateDto)
  state(@CurrentProject() project: ProjectEntity, @CurrentUser() user: CurrentUserPayload) {
    return this.backends.state(project, { userId: user.id });
  }

  /** "Try again": asks Supabase now. */
  @Post('check')
  @HttpCode(200)
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @ZodSerializerDto(ProjectBackendStateDto)
  check(@CurrentProject() project: ProjectEntity, @CurrentUser() user: CurrentUserPayload) {
    return this.backends.state(project, { userId: user.id }, { fresh: true });
  }

  /** Where to send the owner to approve on Supabase. */
  @Post('connect')
  @HttpCode(200)
  @NoImpersonation()
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  connect(
    @CurrentProject() project: ProjectEntity,
    @CurrentUser() user: CurrentUserPayload,
    @Body(new ZodValidationPipe(StartBackendConnectSchema)) body: StartBackendConnect,
  ): Promise<BackendConnectStart> {
    return this.backends.startConnect(project, user.id, body.returnTo);
  }

  @Get('options')
  @NoImpersonation()
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @ZodSerializerDto(BackendOptionsDto)
  options(
    @CurrentProject() project: ProjectEntity,
    @Query('connectionId', ParseUUIDPipe) connectionId: string,
  ) {
    return this.backends.options(project, connectionId);
  }

  @Post()
  @HttpCode(200)
  @NoImpersonation()
  @Throttle({ default: { limit: 6, ttl: 60_000 } })
  @ZodSerializerDto(ProjectBackendStateDto)
  async choose(
    @CurrentProject() project: ProjectEntity,
    @CurrentUser() user: CurrentUserPayload,
    @Body(new ZodValidationPipe(ChooseBackendSchema)) body: ChooseBackend,
  ) {
    await this.backends.choose(project, body);
    return this.backends.state(project, { userId: user.id });
  }

  @Post('wake')
  @HttpCode(200)
  @NoImpersonation()
  @Throttle({ default: { limit: 6, ttl: 60_000 } })
  @ZodSerializerDto(ProjectBackendStateDto)
  async wake(@CurrentProject() project: ProjectEntity, @CurrentUser() user: CurrentUserPayload) {
    await this.backends.wake(project);
    return this.backends.state(project, { userId: user.id });
  }

  /** EB6.1: what's in it, read from Supabase now, and what only the owner can do. */
  @Get('overview')
  @NeedsRight('code')
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @ZodSerializerDto(BackendOverviewResponse)
  overview(@CurrentProject() project: ProjectEntity): Promise<BackendOverviewDto> {
    return this.overviews.page(project.id);
  }

  @Post('steps/:stepId')
  @HttpCode(204)
  async setStep(
    @CurrentProject() project: ProjectEntity,
    @Param('stepId', ParseUUIDPipe) stepId: string,
    @Body(new ZodValidationPipe(SetBackendStepSchema)) body: SetBackendStep,
  ): Promise<void> {
    if (!(await this.steps.setDone(project.id, stepId, body.done))) throw new NotFoundException();
  }

  @Delete('steps/:stepId')
  @HttpCode(204)
  async removeStep(
    @CurrentProject() project: ProjectEntity,
    @Param('stepId', ParseUUIDPipe) stepId: string,
  ): Promise<void> {
    if (!(await this.steps.remove(project.id, stepId))) throw new NotFoundException();
  }

  /** EB4.3: what the project's AI changed, or wants to. */
  @Get('changes')
  @NeedsRight('code')
  async list(@CurrentProject() project: ProjectEntity): Promise<BackendChanges> {
    return { changes: (await this.changes.list(project.id)).map(toBackendChange) };
  }

  /** EB4.3: the owner's yes or no. The one place it's taken: signed in, here, for exactly what was shown. */
  @Post('changes/:changeId/answer')
  @HttpCode(200)
  @NoImpersonation()
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  async answer(
    @CurrentProject() project: ProjectEntity,
    @CurrentUser() user: CurrentUserPayload,
    @Param('changeId', ParseUUIDPipe) changeId: string,
    @Body(new ZodValidationPipe(AnswerBackendChangeSchema)) body: AnswerBackendChange,
  ): Promise<BackendChange> {
    const change = await this.changes.answer(project, user.id, changeId, body);
    await this.chat.changeAnswered(project, change);
    return toBackendChange(change);
  }

  /** EB2.6: our side only; the Supabase project and its data stay the owner's. */
  @Delete()
  @HttpCode(204)
  @NoImpersonation()
  async disconnect(@CurrentProject() project: ProjectEntity): Promise<void> {
    await this.backends.disconnect(project);
  }
}

/** EB2.1: the callback page (`/connect/supabase/callback`) hands back what Supabase sent. EB6.8: the signed-in
 * account's own approvals, for the steps after sign-up, when there is no project yet. */
@Controller('integrations/supabase')
export class SupabaseCallbackController {
  constructor(
    private readonly backends: SupabaseBackendService,
    private readonly chat: BackendContinuationService,
    @InjectRepository(ProjectEntity) private readonly projects: Repository<ProjectEntity>,
  ) {}

  @Get()
  @NoImpersonation()
  @ZodSerializerDto(SupabaseAccountDto)
  account(@CurrentUser() user: CurrentUserPayload) {
    return this.backends.account(user.id);
  }

  @Post('connect')
  @HttpCode(200)
  @NoImpersonation()
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  connect(@CurrentUser() user: CurrentUserPayload): Promise<BackendConnectStart> {
    return this.backends.startAccountConnect(user.id);
  }

  @Post('callback')
  @HttpCode(200)
  @NoImpersonation()
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  async finish(
    @CurrentUser() user: CurrentUserPayload,
    @Body(new ZodValidationPipe(FinishBackendConnectSchema)) body: FinishBackendConnect,
  ): Promise<BackendConnectResult> {
    const result = await this.backends.finishConnect(user.id, body);
    const project =
      result.outcome === 'connected' && result.projectId
        ? await this.projects.findOne({ where: { id: result.projectId, userId: user.id } })
        : null;
    if (project) await this.chat.connected(project);
    return result;
  }
}

/** EB6.3: Supabase calls this for every sign-in email of an app. Signed (Standard Webhooks); no session. */
@Controller('integrations/supabase')
export class SupabaseEmailHookController {
  constructor(private readonly hook: SupabaseEmailHookService) {}

  @Public()
  @SkipThrottle()
  @Post('emails/:backendId')
  @HttpCode(200)
  send(
    @Param('backendId', ParseUUIDPipe) backendId: string,
    @Req() req: RawBodyRequest<Request>,
    @Headers('webhook-id') id = '',
    @Headers('webhook-timestamp') timestamp = '',
    @Headers('webhook-signature') signature = '',
  ): Promise<EmailHookAnswer> {
    return this.hook.accept(backendId, { id, timestamp, signature, rawBody: req.rawBody });
  }
}
