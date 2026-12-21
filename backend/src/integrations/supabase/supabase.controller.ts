import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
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
  type FinishBackendConnect,
  FinishBackendConnectSchema,
  ProjectBackendStateSchema,
  type StartBackendConnect,
  StartBackendConnectSchema,
} from '@repo/shared/backend';
import { createZodDto, ZodSerializerDto, ZodValidationPipe } from 'nestjs-zod';
import { CurrentProject } from '../../auth/current-project.decorator';
import { CurrentUser, type CurrentUserPayload } from '../../auth/current-user.decorator';
import { NoImpersonation } from '../../auth/no-impersonation.decorator';
import { NeedsRight, ProjectAccessGuard } from '../../auth/project-access.guard';
import { ProjectEntity } from '../../database/entities';
import { SupabaseBackendService } from './supabase-backend.service';
import { SupabaseChangesService, toBackendChange } from './supabase-changes.service';

class ProjectBackendStateDto extends createZodDto(ProjectBackendStateSchema) {}
class BackendOptionsDto extends createZodDto(BackendOptionsSchema) {}

/**
 * EXTERNAL-BACKEND-PLAN EB2.4: a project's Backend page. Anyone on the project sees how the backend is doing; only its
 * owner connects, changes or disconnects, and never through "Open as user".
 */
@Controller('projects/:projectId/backend')
@UseGuards(ProjectAccessGuard)
export class ProjectBackendController {
  constructor(
    private readonly backends: SupabaseBackendService,
    private readonly changes: SupabaseChangesService,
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
    return toBackendChange(await this.changes.answer(project, user.id, changeId, body));
  }

  /** EB2.6: our side only; the Supabase project and its data stay the owner's. */
  @Delete()
  @HttpCode(204)
  @NoImpersonation()
  async disconnect(@CurrentProject() project: ProjectEntity): Promise<void> {
    await this.backends.disconnect(project);
  }
}

/** EB2.1: the callback page (`/connect/supabase/callback`) hands back what Supabase sent. */
@Controller('integrations/supabase')
export class SupabaseCallbackController {
  constructor(private readonly backends: SupabaseBackendService) {}

  @Post('callback')
  @HttpCode(200)
  @NoImpersonation()
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  finish(
    @CurrentUser() user: CurrentUserPayload,
    @Body(new ZodValidationPipe(FinishBackendConnectSchema)) body: FinishBackendConnect,
  ): Promise<BackendConnectResult> {
    return this.backends.finishConnect(user.id, body);
  }
}
