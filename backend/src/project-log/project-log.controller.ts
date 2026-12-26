import { dockedDetails } from '@repo/shared/agent';
import {
  DetailsCardSchema,
  type LogAttachmentDto,
  LogDetailsAnswerSchema,
  type LogEntryDto,
  type LogPageDto,
  LogSecretAnswerSchema,
  LogTextAttachmentSchema,
  OwnerLogMessageSchema,
  SecretCardSchema,
} from '@repo/shared/mcp';
import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Delete,
  Get,
  Headers,
  HttpCode,
  HttpException,
  NotFoundException,
  Param,
  Post,
  Put,
  Query,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { Request, Response } from 'express';
import { createZodDto } from 'nestjs-zod';
import { AdminAuditService } from '../admin/admin-audit.service';
import { AssetsService } from '../assets/assets.service';
import { NoImpersonation } from '../auth/no-impersonation.decorator';
import { DetailsService } from '../agent/details/details.service';
import { CurrentProject } from '../auth/current-project.decorator';
import { CurrentUser, type CurrentUserPayload } from '../auth/current-user.decorator';
import { NeedsRight, ProjectAccessGuard } from '../auth/project-access.guard';
import type { ProjectEntity } from '../database/entities';
import { fileSlug } from '../data-export/data-export.format';
import { SiteSecretsService } from '../secrets/site-secrets.service';
import { LogAttachmentError, LogAttachmentsService } from './log-attachments.service';
import { timelineMarkdown } from './timeline-markdown';
import { LogWithdrawError, ProjectLogService, toLogEntryDto } from './project-log.service';

class OwnerLogMessageDto extends createZodDto(OwnerLogMessageSchema) {}
class LogTextAttachmentDto extends createZodDto(LogTextAttachmentSchema) {}
class LogSecretAnswerDto extends createZodDto(LogSecretAnswerSchema) {}

const PAGE = 200;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function valueText(value: unknown): string {
  return typeof value === 'string' ? value : JSON.stringify(value);
}

/** YA1.2: an attachment's refusal, as the dashboard shows it. */
function attachmentHttpError(error: unknown): never {
  if (error instanceof LogAttachmentError) {
    const status =
      error.code === 'NOT_FOUND'
        ? 404
        : error.code === 'EXPIRED'
          ? 410
          : error.code === 'TOO_LARGE'
            ? 413
            : 400;
    throw new HttpException({ code: error.code, message: error.message }, status);
  }
  throw error;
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
    private readonly files: LogAttachmentsService,
    private readonly assets: AssetsService,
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

  /**
   * YA1.5: the owner's (or a member's) message to their AI, with what it points at and its files. Our team, signed in
   * as the owner, can't instruct the owner's AI in their name.
   */
  @Post('messages')
  @NeedsRight('chat')
  @NoImpersonation()
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  async message(
    @CurrentProject() project: ProjectEntity,
    @CurrentUser() user: CurrentUserPayload,
    @Body() body: OwnerLogMessageDto,
  ): Promise<LogEntryDto> {
    try {
      return toLogEntryDto(
        await this.log.postOwnerMessage(project, body.text, user.id, {
          refs: body.refs,
          attachmentIds: body.attachmentIds,
        }),
      );
    } catch (error) {
      return attachmentHttpError(error);
    }
  }

  /** YA1.6: an unread message taken back; 409 when an app read it first. */
  @Post('messages/:entryId/withdraw')
  @NeedsRight('chat')
  @NoImpersonation()
  @HttpCode(200)
  async withdraw(
    @CurrentProject() project: ProjectEntity,
    @CurrentUser() user: CurrentUserPayload,
    @Param('entryId') entryId: string,
  ): Promise<LogEntryDto> {
    if (!UUID_RE.test(entryId)) throw new NotFoundException();
    try {
      return toLogEntryDto(await this.log.withdraw(project, entryId, user.id));
    } catch (error) {
      if (error instanceof LogWithdrawError) {
        if (error.code === 'NOT_FOUND') throw new NotFoundException();
        throw new ConflictException({ code: 'ALREADY_READ', message: error.message });
      }
      throw error;
    }
  }

  /** YA1.2: this person's uploads still waiting in their composer (kept across reloads). */
  @Get('attachments')
  @NeedsRight('chat')
  async unsent(
    @CurrentProject() project: ProjectEntity,
    @CurrentUser() user: CurrentUserPayload,
  ): Promise<LogAttachmentDto[]> {
    return this.files.unsent(project.id, user.id);
  }

  /** YA1.2: a text file for a message, read in the browser (the chat's FA rules apply again here). */
  @Post('attachments')
  @NeedsRight('chat')
  @NoImpersonation()
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  async addText(
    @CurrentProject() project: ProjectEntity,
    @CurrentUser() user: CurrentUserPayload,
    @Body() body: LogTextAttachmentDto,
  ): Promise<LogAttachmentDto> {
    return this.files.addText(project, user.id, body).catch(attachmentHttpError);
  }

  /** YA1.2: an image for a message, its bytes as the body (`upload-body.ts`), its name in `?name=`. */
  @Put('attachments/image')
  @NeedsRight('chat')
  @NoImpersonation()
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  async addImage(
    @CurrentProject() project: ProjectEntity,
    @CurrentUser() user: CurrentUserPayload,
    @Req() req: Request,
    @Headers('content-type') contentType: string | undefined,
    @Query('name') name: string | undefined,
  ): Promise<LogAttachmentDto> {
    if (!Buffer.isBuffer(req.body)) {
      throw new BadRequestException({ code: 'EMPTY_UPLOAD', message: 'That image is empty.' });
    }
    return this.files
      .addImage(project, user.id, {
        buffer: req.body,
        mimeType: contentType ?? '',
        name: (name ?? 'image').slice(0, 200),
      })
      .catch(attachmentHttpError);
  }

  /**
   * YA1.2: an image's file for the panel (`preview`, the default) or the original; a text file's text. Private:
   * only through this signed-in route. An admin signed in as the owner leaves an audit row.
   */
  @Get('attachments/:attachmentId/file')
  @NeedsRight('view')
  async file(
    @CurrentProject() project: ProjectEntity,
    @CurrentUser() user: CurrentUserPayload,
    @Param('attachmentId') attachmentId: string,
    @Query('size') size: string | undefined,
    @Res() res: Response,
  ): Promise<void> {
    const attachment = UUID_RE.test(attachmentId)
      ? await this.files.find(project.id, attachmentId)
      : null;
    // A draft is seen only by the person who attached it.
    if (!attachment || (!attachment.entryId && attachment.createdBy !== user.id)) {
      throw new NotFoundException();
    }
    if (user.impersonationId) {
      await this.audit.record({
        action: 'project.log.read',
        targetType: 'project',
        targetId: project.id,
        after: { impersonationId: user.impersonationId, view: 'attachment', attachmentId },
      });
    }
    res.setHeader('Cache-Control', 'private, max-age=300');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    if (attachment.kind === 'text') {
      if (attachment.expiredAt || attachment.text === null) {
        throw new HttpException({ code: 'EXPIRED', message: `${attachment.name} expired.` }, 410);
      }
      res.setHeader('Content-Type', 'text/plain; charset=utf-8');
      res.send(attachment.text);
      return;
    }
    const { buffer, mimeType } = await this.files
      .imageBytes(attachment, size === 'original' ? 'original' : 'preview')
      .catch(attachmentHttpError);
    res.setHeader('Content-Type', mimeType);
    res.send(buffer);
  }

  /** YA1.4, YA3.5: "Add to my images": a sent image saved to the site's images (YA0.5). */
  @Post('attachments/:attachmentId/save-to-site')
  @NeedsRight('edit')
  @NoImpersonation()
  @HttpCode(200)
  async saveToSite(
    @CurrentProject() project: ProjectEntity,
    @Param('attachmentId') attachmentId: string,
  ): Promise<{ assetId: string; url: string }> {
    if (!UUID_RE.test(attachmentId)) throw new NotFoundException();
    const saved = await this.files
      .saveToSite(project.id, attachmentId, (buffer, mimeType, alt) =>
        this.assets.importImageBuffer(project.id, buffer, mimeType, alt, 'UPLOAD'),
      )
      .catch(attachmentHttpError);
    await this.log.changed(project);
    return saved;
  }

  /**
   * YA1.2, YA3.5: removes an attachment: a draft from the composer (the person's own), or a sent message's file (its
   * writer or the owner), deleted now; the message keeps the name.
   */
  @Delete('attachments/:attachmentId')
  @NeedsRight('chat')
  @NoImpersonation()
  @HttpCode(204)
  async removeAttachment(
    @CurrentProject() project: ProjectEntity,
    @CurrentUser() user: CurrentUserPayload,
    @Param('attachmentId') attachmentId: string,
  ): Promise<void> {
    const attachment = UUID_RE.test(attachmentId)
      ? await this.files.find(project.id, attachmentId)
      : null;
    if (!attachment) throw new NotFoundException();
    if (!attachment.entryId) {
      if (!(await this.files.removeUnsent(project.id, user.id, attachmentId))) {
        throw new NotFoundException();
      }
      return;
    }
    if (attachment.createdBy !== user.id && project.userId !== user.id) {
      throw new NotFoundException();
    }
    await this.files.expireNow(project.id, attachmentId);
    await this.log.changed(project);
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
    const { answer } = await this.details.save(
      project,
      { sessionId: null, formId: null, title: form.data.title, fields, values },
      user.id === project.userId,
    );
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
