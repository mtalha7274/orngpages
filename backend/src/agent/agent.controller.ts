import { McpLeaseService } from '../mcp/mcp-lease.service';
import type {
  ActiveRunsResponse,
  AgentSession,
  AgentSessionList,
  MessagesPage,
  SaveDetailsResponse,
  SubmitMessageResponse,
  TextFileDto,
} from '@repo/shared/agent';
import {
  Body,
  ConflictException,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  Headers,
  HttpCode,
  NotFoundException,
  Param,
  Patch,
  Post,
  Query,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { Request, Response } from 'express';
import { AiBudgetService } from '../ai/ai-budget.service';
import { CurrentGrant, CurrentProject } from '../auth/current-project.decorator';
import type { ProjectGrant } from '../edition/ports';
import { CurrentUser, type CurrentUserPayload } from '../auth/current-user.decorator';
import { NeedsRight, ProjectAccessGuard } from '../auth/project-access.guard';
import { TooManyRequestsException } from '../common/exceptions/too-many-requests.exception';
import { AppConfigService } from '../config/app-config.service';
import type { ProjectEntity } from '../database/entities';
import { TextAttachmentsService } from './attachments/text-attachments.service';
import { DetailsService } from './details/details.service';
import {
  ApprovalRequestDto,
  DetailsSubmissionDto,
  CreateSessionRequestDto,
  ListMessagesQueryDto,
  ListSessionsQueryDto,
  SubmitMessageRequestDto,
  UpdateSessionRequestDto,
} from './dto';
import { MessageStore } from './messages/message-store';
import { RunService } from './runs/run.service';
import { SessionService } from './sessions/session.service';
import { RunEventLog } from './stream/run-event-log';
import { AgentStreamRegistry } from './stream/agent-stream.registry';

/** Same bucket the old chat endpoint had: 20 submits a minute per user. */
const SUBMIT_THROTTLE = { default: { limit: 20, ttl: 60_000 } };
const PING_INTERVAL_MS = 15_000;

/** AGENT-PLAN §6: chats, messages, runs and the resumable run stream. Every route is project-scoped and
 * owner-guarded. */
@UseGuards(ProjectAccessGuard)
@NeedsRight('chat')
@Controller('projects/:projectId')
export class AgentController {
  constructor(
    private readonly sessions: SessionService,
    private readonly runs: RunService,
    private readonly messages: MessageStore,
    private readonly log: RunEventLog,
    private readonly streams: AgentStreamRegistry,
    private readonly budget: AiBudgetService,
    private readonly config: AppConfigService,
    private readonly details: DetailsService,
    private readonly textAttachments: TextAttachmentsService,
    private readonly mcpLease: McpLeaseService,
  ) {}

  /** APP-INTENT-PLAN AD10: a details form saved, with no AI call and no credits. Business details go to the
   * settings; the answer is then sent with a chat message so the AI puts them on the page. */
  @Post('details')
  @HttpCode(200)
  @Throttle(SUBMIT_THROTTLE)
  async saveDetails(
    @CurrentProject() project: ProjectEntity,
    @CurrentGrant() grant: ProjectGrant,
    @Body() body: DetailsSubmissionDto,
  ): Promise<SaveDetailsResponse> {
    if (body.sessionId) {
      await this.sessions.require(project.id, body.sessionId, grant);
    }
    return this.details.save(project, body, grant.owner);
  }

  /** AD10: Skip on a form card: it closes quietly; placeholders stay. */
  @Post('sessions/:sessionId/details/:formId/skip')
  @HttpCode(204)
  async skipDetails(
    @CurrentProject() project: ProjectEntity,
    @CurrentGrant() grant: ProjectGrant,
    @Param('sessionId') sessionId: string,
    @Param('formId') formId: string,
  ): Promise<void> {
    const session = await this.sessions.require(project.id, sessionId, grant);
    await this.details.skip(session.id, formId);
  }

  @Get('sessions')
  async listSessions(
    @CurrentProject() project: ProjectEntity,
    @CurrentGrant() grant: ProjectGrant,
    @Query() query: ListSessionsQueryDto,
  ): Promise<AgentSessionList> {
    return { items: await this.sessions.list(project.id, query.status, grant) };
  }

  @Post('sessions')
  createSession(
    @CurrentProject() project: ProjectEntity,
    @CurrentGrant() grant: ProjectGrant,
    @Body() body: CreateSessionRequestDto,
  ): Promise<AgentSession> {
    return this.sessions.create(project, body.title, grant.userId);
  }

  @Patch('sessions/:sessionId')
  updateSession(
    @CurrentProject() project: ProjectEntity,
    @CurrentGrant() grant: ProjectGrant,
    @Param('sessionId') sessionId: string,
    @Body() body: UpdateSessionRequestDto,
  ): Promise<AgentSession> {
    return this.sessions.update(project, sessionId, body, grant);
  }

  @Get('sessions/:sessionId/messages')
  async listMessages(
    @CurrentProject() project: ProjectEntity,
    @CurrentGrant() grant: ProjectGrant,
    @Param('sessionId') sessionId: string,
    @Query() query: ListMessagesQueryDto,
  ): Promise<MessagesPage> {
    const session = await this.sessions.require(project.id, sessionId, grant);
    const live = await this.runs.liveRunIds(session.id);
    return this.messages.page(session.id, query.before ?? null, query.limit, live);
  }

  /** CHAT-ATTACHMENTS-PLAN FA4.3: one attached file's text, fetched when the owner opens its chip. */
  @Get('sessions/:sessionId/messages/:messageId/files/:fileId')
  async textFile(
    @CurrentProject() project: ProjectEntity,
    @CurrentGrant() grant: ProjectGrant,
    @Param('sessionId') sessionId: string,
    @Param('messageId') messageId: string,
    @Param('fileId') fileId: string,
  ): Promise<TextFileDto> {
    const session = await this.sessions.require(project.id, sessionId, grant);
    const file = await this.textAttachments.findInMessage(session.id, messageId, fileId);
    if (!file) {
      throw new NotFoundException({
        code: 'NOT_FOUND',
        message: 'That file is no longer available.',
      });
    }
    return {
      id: file.id,
      name: file.name,
      mediaType: file.mediaType,
      chars: file.chars,
      lines: file.lines,
      outlined: file.outlined,
      text: file.text,
    };
  }

  /** A5.1: submit a message. `202` with how it was handled: started, queued behind another chat, or steered
   * into the run already going in this chat. */
  @Post('sessions/:sessionId/messages')
  @HttpCode(202)
  @Throttle(SUBMIT_THROTTLE)
  async submit(
    @CurrentProject() project: ProjectEntity,
    @CurrentGrant() grant: ProjectGrant,
    @CurrentUser() user: CurrentUserPayload,
    @Param('sessionId') sessionId: string,
    @Body() body: SubmitMessageRequestDto,
  ): Promise<SubmitMessageResponse> {
    const session = await this.sessions.require(project.id, sessionId, grant);
    await this.budget.assertWithinBudget(project.userId);
    // MCP-SERVER-PLAN 6.3 (MC0.3): an outside AI tool is changing the project; the owner takes over first. Only with
    // the MCP server on (otherwise this isn't reached), and one Redis read when nobody holds the project.
    if (this.config.get('core').MCP_SERVER_ENABLED) {
      const holder = await this.mcpLease.holder(project.id);
      if (holder) {
        throw new ConflictException({
          code: 'MCP_EDITING',
          message: `${holder.clientName} is changing this project right now.`,
          details: { clientName: holder.clientName, until: new Date(holder.until).toISOString() },
        });
      }
    }
    return this.runs.submit(project, session, body, user.impersonationId ?? null);
  }

  /**
   * A7.2: the chat's live run as a UI message stream (SSE). Replays from `Last-Event-ID` (or the start), then
   * follows until the run ends. `204` when nothing is running or queued in this chat.
   */
  @Get('sessions/:sessionId/stream')
  async stream(
    @CurrentProject() project: ProjectEntity,
    @CurrentGrant() grant: ProjectGrant,
    @Param('sessionId') sessionId: string,
    @Headers('last-event-id') lastEventId: string | undefined,
    @Query('runId') runIdParam: string | undefined,
    @Req() req: Request,
    @Res() res: Response,
  ): Promise<void> {
    const session = await this.sessions.require(project.id, sessionId, grant);
    const [, runPart, entryPart] = /^(?:([^:]+):)?(.+)$/.exec(lastEventId ?? '') ?? [];
    const requested = runIdParam ?? runPart;
    const run = requested
      ? await this.runs.find(requested)
      : await this.runs.liveRunForSession(session.id);
    if (!run || run.sessionId !== session.id || !(await this.log.exists(run.id))) {
      res.status(204).end();
      return;
    }
    const afterId = requested && runPart === run.id ? (entryPart ?? null) : null;
    if (!this.streams.hasRoom(grant.userId, project.id)) {
      throw new TooManyRequestsException({
        code: 'TOO_MANY_STREAMS',
        message: 'Too many people are watching this project right now.',
      });
    }

    res.status(200);
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.setHeader('x-vercel-ai-ui-message-stream', 'v1');
    res.setHeader('x-orngpages-run-id', run.id);
    res.flushHeaders();

    const controller = new AbortController();
    const ping = setInterval(() => res.write(': ping\n\n'), PING_INTERVAL_MS);
    const deregister = this.streams.register(grant.userId, project.id, () => controller.abort());
    req.on('close', () => controller.abort());
    try {
      await this.log.follow(
        run.id,
        afterId,
        (entry) => {
          if (entry.chunk === null) {
            res.write(`id: ${run.id}:${entry.id}\ndata: [DONE]\n\n`);
            return;
          }
          res.write(`id: ${run.id}:${entry.id}\ndata: ${JSON.stringify(entry.chunk)}\n\n`);
        },
        controller.signal,
      );
    } finally {
      clearInterval(ping);
      deregister();
      res.end();
    }
  }

  @Get('runs/active')
  activeRuns(@CurrentProject() project: ProjectEntity): Promise<ActiveRunsResponse> {
    return this.runs.active(project.id);
  }

  @Post('runs/:runId/abort')
  @HttpCode(200)
  async abort(
    @CurrentProject() project: ProjectEntity,
    @CurrentGrant() grant: ProjectGrant,
    @Param('runId') runId: string,
  ): Promise<{ ok: true }> {
    await this.runs.abort(project, runId, grant);
    return { ok: true };
  }

  @Delete('runs/:runId')
  @HttpCode(200)
  async cancel(
    @CurrentProject() project: ProjectEntity,
    @CurrentGrant() grant: ProjectGrant,
    @Param('runId') runId: string,
  ): Promise<{ ok: true }> {
    await this.runs.cancelQueued(project, runId, grant);
    return { ok: true };
  }

  @Post('runs/:runId/approvals')
  @HttpCode(202)
  async approve(
    @CurrentProject() project: ProjectEntity,
    @CurrentGrant() grant: ProjectGrant,
    @CurrentUser() user: CurrentUserPayload,
    @Param('runId') runId: string,
    @Body() body: ApprovalRequestDto,
  ): Promise<SubmitMessageResponse> {
    await this.budget.assertWithinBudget(project.userId);
    return this.runs.answerApproval(project, runId, body, grant, user.impersonationId ?? null);
  }

  /** Ops/test only (§6): force-compact a chat. Refused in production. */
  @Post('sessions/:sessionId/compact')
  @HttpCode(202)
  async compact(
    @CurrentProject() project: ProjectEntity,
    @CurrentGrant() grant: ProjectGrant,
    @Param('sessionId') sessionId: string,
  ): Promise<{ queued: true }> {
    if (this.config.get('core').NODE_ENV === 'production') {
      throw new ForbiddenException({ code: 'FORBIDDEN', message: 'Not available.' });
    }
    const session = await this.sessions.require(project.id, sessionId, grant);
    await this.runs.requestCompaction(session.id);
    return { queued: true };
  }
}
