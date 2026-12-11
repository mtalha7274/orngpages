import { dockedDetails } from '@repo/shared/agent';
import {
  DetailsCardSchema,
  LogDetailsAnswerSchema,
  type LogEntryDto,
  type LogPageDto,
  LogSecretAnswerSchema,
  OwnerLogMessageSchema,
  SecretCardSchema,
} from '@repo/shared/mcp';
import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpCode,
  NotFoundException,
  Param,
  Post,
  Query,
  Res,
  UseGuards,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { Response } from 'express';
import { createZodDto } from 'nestjs-zod';
import { AdminAuditService } from '../admin/admin-audit.service';
import { DetailsService } from '../agent/details/details.service';
import { CurrentProject } from '../auth/current-project.decorator';
import { CurrentUser, type CurrentUserPayload } from '../auth/current-user.decorator';
import { NeedsRight, ProjectAccessGuard } from '../auth/project-access.guard';
import type { ProjectEntity } from '../database/entities';
import { fileSlug } from '../data-export/data-export.format';
import { SiteSecretsService } from '../secrets/site-secrets.service';
import { timelineMarkdown } from './timeline-markdown';
import { ProjectLogService, toLogEntryDto } from './project-log.service';

class OwnerLogMessageDto extends createZodDto(OwnerLogMessageSchema) {}
class LogSecretAnswerDto extends createZodDto(LogSecretAnswerSchema) {}

const PAGE = 200;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function valueText(value: unknown): string {
  return typeof value === 'string' ? value : JSON.stringify(value);
}

/**
 * MCP-FIRST-PLAN MF4.6: the builder's log panel. The owner reads the log, writes to their AI, answers its cards and
 * downloads the whole log. Owner only (404 for anyone else's project). Our team, signed in as the owner, leaves an
 * audit row for every read, as for chats and downloads.
 */
@UseGuards(ProjectAccessGuard)
@Controller('projects/:projectId/log')
export class ProjectLogController {
  constructor(
    private readonly log: ProjectLogService,
    private readonly details: DetailsService,
    private readonly secrets: SiteSecretsService,
    private readonly audit: AdminAuditService,
  ) {}

  @Get()
  @NeedsRight('view')
  async page(
    @CurrentProject() project: ProjectEntity,
    @CurrentUser() user: CurrentUserPayload,
    @Query('before') before?: string,
  ): Promise<LogPageDto> {
    const cursor = before && UUID_RE.test(before) ? before : null;
    const page = await this.log.page(project.id, project.userId, cursor, PAGE);
    await this.audited(user, project, 'page', page.entries.length);
    return page;
  }

  @Get('download')
  @NeedsRight('view')
  async download(
    @CurrentProject() project: ProjectEntity,
    @CurrentUser() user: CurrentUserPayload,
    @Res() res: Response,
  ): Promise<void> {
    const entries = await this.log.all(project.id);
    await this.audited(user, project, 'download', entries.length);
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Content-Type', 'text/markdown; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${fileSlug(project.name)}-log.md"`);
    // MF11.9: the same cards the Changes panel shows, by day.
    const undone = new Set(await this.log.undone(project.id, entries));
    res.send(timelineMarkdown(project.name, entries, undone));
  }

  @Post('messages')
  @NeedsRight('chat')
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  async message(
    @CurrentProject() project: ProjectEntity,
    @CurrentUser() user: CurrentUserPayload,
    @Body() body: OwnerLogMessageDto,
  ): Promise<LogEntryDto> {
    return toLogEntryDto(await this.log.postOwnerMessage(project, body.text, user.id));
  }

  /** A form card answered (business details saved to the settings, as in our chat) or skipped. */
  @Post('cards/:entryId/details')
  @NeedsRight('chat')
  @HttpCode(200)
  async answerDetails(
    @CurrentProject() project: ProjectEntity,
    @CurrentUser() user: CurrentUserPayload,
    @Param('entryId') entryId: string,
    @Body() raw: unknown,
  ): Promise<LogEntryDto> {
    const card = UUID_RE.test(entryId) ? await this.log.openCard(project.id, entryId) : null;
    const form = DetailsCardSchema.safeParse(card?.data);
    if (!card || !form.success) throw new NotFoundException();
    const body = LogDetailsAnswerSchema.safeParse(raw);
    if (!body.success)
      throw new BadRequestException({ code: 'BAD_INPUT', message: 'Send values or skip.' });
    if ('skip' in body.data) {
      return toLogEntryDto(
        await this.log.answerCard(
          project,
          card,
          'skipped',
          `Skipped: ${form.data.title}`,
          { skipped: true },
          user.id,
        ),
      );
    }
    // The dock gives one text answer per field; the same conversion as our chat keeps each field's type when it fits.
    const { fields, values } = dockedDetails(form.data.fields, body.data.answers);
    if (Object.keys(values).length === 0) {
      throw new BadRequestException({
        code: 'BAD_INPUT',
        message: 'Answer at least one, or skip.',
      });
    }
    const { answer } = await this.details.save(project, {
      sessionId: null,
      formId: null,
      title: form.data.title,
      fields,
      values,
    });
    const text = [
      form.data.title,
      ...answer.values.map((value) => `- ${value.label}: ${valueText(value.value)}`),
    ].join('\n');
    return toLogEntryDto(
      await this.log.answerCard(project, card, 'saved', text, { answer }, user.id),
    );
  }

  /** A secret card: the value was already saved through the secrets route (never here), or skipped. */
  @Post('cards/:entryId/secret')
  @NeedsRight('secrets')
  @HttpCode(200)
  async answerSecret(
    @CurrentProject() project: ProjectEntity,
    @CurrentUser() user: CurrentUserPayload,
    @Param('entryId') entryId: string,
    @Body() body: LogSecretAnswerDto,
  ): Promise<LogEntryDto> {
    const card = UUID_RE.test(entryId) ? await this.log.openCard(project.id, entryId) : null;
    const request = SecretCardSchema.safeParse(card?.data);
    if (!card || !request.success) throw new NotFoundException();
    if (body.answer === 'saved' && !(await this.secrets.exists(project.id, request.data.name))) {
      throw new BadRequestException({
        code: 'SECRET_MISSING',
        message: `${request.data.name} isn't saved yet.`,
      });
    }
    const text =
      body.answer === 'saved' ? `Saved ${request.data.name}` : `Skipped ${request.data.name}`;
    return toLogEntryDto(
      await this.log.answerCard(
        project,
        card,
        body.answer,
        text,
        { secret: request.data.name, answer: body.answer },
        user.id,
      ),
    );
  }

  private async audited(
    user: CurrentUserPayload,
    project: ProjectEntity,
    view: 'page' | 'download',
    entries: number,
  ): Promise<void> {
    if (!user.impersonationId) return;
    await this.audit.record({
      action: 'project.log.read',
      targetType: 'project',
      targetId: project.id,
      after: { impersonationId: user.impersonationId, view, entries },
    });
  }
}
