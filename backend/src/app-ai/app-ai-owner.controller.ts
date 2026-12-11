import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  UseGuards,
} from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { Throttle } from '@nestjs/throttler';
import {
  APP_AI_PATH,
  AppAiSchema,
  type AiTaskSummary,
  type CreateAiKey,
  CreateAiKeySchema,
  CreatedAiKeySchema,
  type ProjectAiState,
  ProjectAiStateSchema,
  type UpdateAiKey,
  UpdateAiKeySchema,
  AiKeyDtoSchema,
} from '@repo/shared/app';
import { MICROS_PER_CREDIT } from '@repo/shared/plans';
import { createZodDto, ZodSerializerDto, ZodValidationPipe } from 'nestjs-zod';
import { DataSource } from 'typeorm';
import { CurrentProject } from '../auth/current-project.decorator';
import { NoImpersonation } from '../auth/no-impersonation.decorator';
import { ProjectAccessGuard } from '../auth/project-access.guard';
import { AppConfigService } from '../config/app-config.service';
import { ProjectEntity } from '../database/entities';
import { aiKeyDto, AiKeysService } from './ai-keys.service';
import { currentMonth, startOfMonthUtc } from './ai-key-format';

class ProjectAiStateDto extends createZodDto(ProjectAiStateSchema) {}
class CreatedAiKeyDto extends createZodDto(CreatedAiKeySchema) {}
class AiKeyDto extends createZodDto(AiKeyDtoSchema) {}

/** AI-KEYS-PLAN AK7: the project panel's AI tab (`/projects/:id/ai`). Turning AI on goes through the capabilities. */
@Controller('projects/:projectId/ai')
@UseGuards(ProjectAccessGuard)
export class AppAiOwnerController {
  constructor(
    private readonly keys: AiKeysService,
    private readonly config: AppConfigService,
    @InjectDataSource() private readonly db: DataSource,
  ) {}

  @Get()
  @ZodSerializerDto(ProjectAiStateDto)
  async state(@CurrentProject() project: ProjectEntity): Promise<ProjectAiState> {
    const ai = this.config.get('ai');
    const keys = await this.keys.list(project.id);
    const [month] = await this.db.query<{ micros: string; calls: string }[]>(
      `SELECT COALESCE(SUM("spentMicros"), 0) AS micros, COALESCE(SUM(calls), 0) AS calls
         FROM ai_keys WHERE "projectId" = $1 AND "spentMonth" = $2`,
      [project.id, currentMonth()],
    );
    const { tasks, error } = await this.tasks(project.id);
    return {
      on: (project.capabilities ?? []).includes('ai'),
      available: ai.AI_APP_ENABLED,
      month: {
        credits: Math.round((Number(month?.micros ?? 0) / MICROS_PER_CREDIT) * 10_000) / 10_000,
        calls: Number(month?.calls ?? 0),
      },
      tasks,
      tasksError: error,
      keys: keys.map(aiKeyDto),
      baseUrl: `${this.config.get('core').API_URL.replace(/\/$/, '')}/api/v1/ai`,
      keysLimit: ai.AI_APP_KEYS_PER_PROJECT,
    };
  }

  /** AK7.3: the one time the key is shown. Not from an admin's impersonated session. */
  @Post('keys')
  @NoImpersonation()
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @ZodSerializerDto(CreatedAiKeyDto)
  create(
    @CurrentProject() project: ProjectEntity,
    @Body(new ZodValidationPipe(CreateAiKeySchema)) body: CreateAiKey,
  ) {
    return this.keys.create(project.id, body, 'owner');
  }

  @Patch('keys/:keyId')
  @NoImpersonation()
  @ZodSerializerDto(AiKeyDto)
  async update(
    @CurrentProject() project: ProjectEntity,
    @Param('keyId', ParseUUIDPipe) keyId: string,
    @Body(new ZodValidationPipe(UpdateAiKeySchema)) body: UpdateAiKey,
  ) {
    return aiKeyDto(await this.keys.update(project.id, keyId, body));
  }

  @Delete('keys/:keyId')
  @HttpCode(204)
  @NoImpersonation()
  async revoke(
    @CurrentProject() project: ProjectEntity,
    @Param('keyId', ParseUUIDPipe) keyId: string,
  ): Promise<void> {
    await this.keys.revoke(project.id, keyId);
  }

  /** The saved `app/ai.json`'s tasks with this month's calls; the file's problem when the rules refuse it. */
  private async tasks(
    projectId: string,
  ): Promise<{ tasks: AiTaskSummary[]; error: string | null }> {
    const [file] = await this.db.query<{ content: string }[]>(
      `SELECT content FROM project_files WHERE "projectId" = $1 AND path = $2`,
      [projectId, APP_AI_PATH],
    );
    if (!file) return { tasks: [], error: null };
    let parsed;
    try {
      parsed = AppAiSchema.safeParse(JSON.parse(file.content));
    } catch {
      return { tasks: [], error: "app/ai.json isn't valid JSON." };
    }
    if (!parsed.success) {
      return { tasks: [], error: parsed.error.issues[0]?.message ?? 'app/ai.json has a problem.' };
    }
    const counts = new Map(
      (
        await this.db.query<{ task: string; calls: string }[]>(
          `SELECT "aiTask" AS task, COUNT(*) AS calls FROM ai_usages
            WHERE "projectId" = $1 AND purpose = 'app' AND "aiTask" IS NOT NULL AND "createdAt" >= $2
            GROUP BY "aiTask"`,
          [projectId, startOfMonthUtc()],
        )
      ).map((row) => [row.task, Number(row.calls)]),
    );
    return {
      error: null,
      tasks: Object.entries(parsed.data.tasks).map(([name, task]) => ({
        name,
        access: task.access,
        inputs: (['text', 'image', 'history'] as const).filter((input) => task.input[input]),
        output: task.output === 'text' ? 'text' : 'fields',
        calls: counts.get(name) ?? 0,
      })),
    };
  }
}
