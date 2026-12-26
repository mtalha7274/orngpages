import { BuilderChatPolicy } from '../../platform/builder-chat.policy';
import type {
  ActiveRunsResponse,
  ApprovalRequest,
  AgentUIMessage,
  ModelTier,
  RunSummary,
  SubmitMessageRequest,
  SubmitMessageResponse,
} from '@repo/shared/agent';
import { SubmitMessageRequestSchema } from '@repo/shared/agent';
import { scrubSecrets } from '@repo/shared/app';
import { InjectQueue } from '@nestjs/bullmq';
import { ConflictException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import type { Queue } from 'bullmq';
import { In, IsNull, Repository } from 'typeorm';
import { uuidv7 } from 'uuidv7';
import {
  type AgentMessageEntity,
  AgentRunEntity,
  type AgentSessionEntity,
  type PendingApproval,
  type ProjectEntity,
  type RunErrorInfo,
  type RunStatus,
} from '../../database/entities';
import { EventBus } from '../../events/event-bus.service';
import { QUEUE_NAMES } from '../../queue/queue-names';
import { PROMPT_VERSION } from '../prompts/system-prompt';
import { TextAttachmentsService } from '../attachments/text-attachments.service';
import { TextFileQuota } from '../attachments/text-file-quota';
import { prepareTextFiles, toMeta, uniqueInChat } from '../attachments/text-files';
import { MessageStore } from '../messages/message-store';
import { type SessionViewer, SessionService } from '../sessions/session.service';
import { RunEventLog } from '../stream/run-event-log';
import { isStatusQuestion } from '../runner/status-answers';
import { RunAbortService } from './run-abort.service';
import { SteerInbox } from './steer-inbox';

export const AGENT_RUN_JOB = 'run';
export const AGENT_COMPACT_JOB = 'compact';
export const AGENT_WATCHDOG_JOB = 'watchdog';
const LIVE: RunStatus[] = ['QUEUED', 'RUNNING'];

function isUniqueViolation(error: unknown): boolean {
  return (error as { code?: string } | null)?.code === '23505';
}

function toSummary(run: AgentRunEntity): RunSummary {
  return {
    id: run.id,
    sessionId: run.sessionId,
    status: run.status,
    queuedAt: run.queuedAt.toISOString(),
    startedAt: run.startedAt?.toISOString() ?? null,
  };
}

/**
 * The per-project run queue (A5.1, A5.2). Only one run edits a project at a time (the unique partial index
 * on `RUNNING` is the lock); everything else waits `QUEUED`, FIFO. A message into the chat that's already
 * running is steered into that run rather than queued behind it. Used by both processes: the api submits,
 * aborts and approves; the worker finishes runs and dispatches the next one.
 */
@Injectable()
export class RunService {
  private readonly logger = new Logger(RunService.name);

  constructor(
    @InjectRepository(AgentRunEntity) private readonly runs: Repository<AgentRunEntity>,
    @InjectQueue(QUEUE_NAMES.agent) private readonly queue: Queue,
    private readonly messages: MessageStore,
    private readonly sessions: SessionService,
    private readonly log: RunEventLog,
    private readonly steer: SteerInbox,
    private readonly abortService: RunAbortService,
    private readonly events: EventBus,
    private readonly textAttachments: TextAttachmentsService,
    private readonly textFileQuota: TextFileQuota,
    private readonly chatPolicy: BuilderChatPolicy,
  ) {}

  async submit(
    project: ProjectEntity,
    session: AgentSessionEntity,
    raw: SubmitMessageRequest,
    impersonationId: string | null = null,
  ): Promise<SubmitMessageResponse> {
    const request = SubmitMessageRequestSchema.parse(raw);
    // DYNAMIC-SITES-PLAN §16, DY4.2: a pasted key never reaches storage or a model (keys go in Settings → Store).
    request.message.text = scrubSecrets(request.message.text).text;
    for (const entry of request.message.details?.values ?? []) {
      if (typeof entry.value === 'string') {
        entry.value = scrubSecrets(entry.value).text;
      }
    }
    // CHAT-ATTACHMENTS-PLAN FA3.3: the files are read again here, whatever the browser decided.
    let textFiles = prepareTextFiles(request.message.textFiles);
    const existing = await this.messages.find(request.message.id);
    if (existing) {
      const unstarted = await this.startUnstarted(
        project,
        session,
        existing,
        request,
        impersonationId,
      );
      return (
        unstarted ??
        this.priorResponse(existing.runId, existing.metadata.status as string | undefined)
      );
    }
    const byKey = await this.runs.findOne({ where: { idempotencyKey: request.idempotencyKey } });
    if (byKey) {
      return { runId: byKey.id, disposition: 'started', queuePosition: null };
    }
    // MCP-FIRST-PLAN MF1.3: every way into a run comes through here; nothing is stored.
    await this.chatPolicy.assertEnabled(project.userId);
    if (textFiles.length > 0) {
      // FA3.4: a resend (caught above) isn't counted twice.
      await this.textFileQuota.charge(
        project.id,
        textFiles.reduce((sum, file) => sum + file.chars, 0),
      );
      textFiles = uniqueInChat(textFiles, await this.textAttachments.idsInSession(session.id));
    }

    const now = new Date();
    const userMessage: AgentUIMessage = {
      id: request.message.id,
      role: 'user',
      parts: [
        { type: 'text', text: request.message.text },
        ...request.message.files.map((file) => ({
          type: 'file' as const,
          url: file.url,
          mediaType: file.mediaType,
          ...(file.filename ? { filename: file.filename } : {}),
        })),
      ],
      metadata: {
        createdAt: now.toISOString(),
        runId: null,
        status: 'complete',
        sectionRefs: request.message.sectionRefs,
        attachmentAssetIds: request.message.attachmentAssetIds,
        // FA4.1: the chat gets the files without their text; the text is kept beside the message.
        textFiles: textFiles.map(toMeta),
        optionId: request.message.optionId,
        ...(request.message.details ? { details: request.message.details } : {}),
      },
    };

    if (request.message.optionId) {
      await this.messages.markOptionAnswered(session.id, request.message.optionId);
    }

    // Steering: this chat is the one running right now.
    const running = await this.runs.findOne({
      where: { projectId: project.id, status: 'RUNNING' },
    });
    if (running?.sessionId === session.id) {
      userMessage.metadata = { ...userMessage.metadata!, runId: running.id, status: 'steered' };
      await this.messages.save({
        message: userMessage,
        sessionId: session.id,
        projectId: project.id,
        runId: running.id,
      });
      await this.textAttachments.save(userMessage.id, textFiles);
      const item = { messageId: userMessage.id, text: request.message.text };
      // BUILDER-ENHANCEMENTS J11: "why is it taking so long" is answered by the run from its own state, at no model cost;
      // folded into the build, it went into a call whose words are hidden and could never be answered (2026-11-09).
      const statusOnly =
        textFiles.length === 0 &&
        request.message.files.length === 0 &&
        request.message.attachmentAssetIds.length === 0 &&
        isStatusQuestion(request.message.text);
      const pushed = statusOnly
        ? await this.steer.pushAsk(running.id, item)
        : await this.steer.push(running.id, item);
      if (pushed) {
        await this.sessions.touch(session.id);
        this.logger.log(`agent.steer runId=${running.id} messageId=${userMessage.id}`);
        return { runId: running.id, disposition: 'steered', queuePosition: null };
      }
      // The run closed its inbox between our read and the push: it's finishing. Start a new run instead.
    }

    const runId = uuidv7();
    userMessage.metadata = { ...userMessage.metadata!, runId, status: 'complete' };
    await this.messages.save({
      message: userMessage,
      sessionId: session.id,
      projectId: project.id,
      runId,
    });
    await this.textAttachments.save(userMessage.id, textFiles);
    await this.sessions.touch(session.id);
    const run = await this.createRun({
      id: runId,
      project,
      sessionId: session.id,
      triggerMessageId: userMessage.id,
      idempotencyKey: request.idempotencyKey,
      clientTimezone: request.clientTimezone,
      pendingApproval: null,
      impersonationId,
      modelTier: request.tier,
      // TEAMS-PLAN TM1.3: a chat is one person's (TM0.6), so its runs are theirs.
      actorUserId: session.actorUserId,
    });
    if (run.status === 'QUEUED') {
      await this.messages.patchMetadata(userMessage.id, { status: 'queued' });
      return { runId: run.id, disposition: 'queued', queuePosition: await this.position(run) };
    }
    return { runId: run.id, disposition: 'started', queuePosition: null };
  }

  /**
   * A resend of a message that was stored but whose run never was (the request failed between the two): its run starts
   * now. Null when the run is there, so the same message never runs twice.
   */
  private async startUnstarted(
    project: ProjectEntity,
    session: AgentSessionEntity,
    message: AgentMessageEntity,
    request: SubmitMessageRequest,
    impersonationId: string | null,
  ): Promise<SubmitMessageResponse | null> {
    if (
      message.role !== 'user' ||
      message.sessionId !== session.id ||
      !message.runId ||
      (await this.runs.existsBy({ id: message.runId }))
    ) {
      return null;
    }
    await this.chatPolicy.assertEnabled(project.userId);
    const run = await this.createRun({
      id: message.runId,
      project,
      sessionId: session.id,
      triggerMessageId: message.id,
      idempotencyKey: request.idempotencyKey,
      clientTimezone: request.clientTimezone,
      pendingApproval: null,
      impersonationId,
      modelTier: request.tier,
      actorUserId: session.actorUserId,
    });
    if (run.status === 'QUEUED') {
      await this.messages.patchMetadata(message.id, { status: 'queued' });
      return { runId: run.id, disposition: 'queued', queuePosition: await this.position(run) };
    }
    return { runId: run.id, disposition: 'started', queuePosition: null };
  }

  /** Inserts a run as `RUNNING` if the project is free, else `QUEUED`, and opens its event log. */
  async createRun(params: {
    id?: string;
    project: ProjectEntity;
    sessionId: string;
    triggerMessageId: string;
    idempotencyKey: string | null;
    clientTimezone: string;
    pendingApproval: PendingApproval | null;
    /** ADMIN-PLAN A4.3: started by our team during "Open as user"; the run is never charged. */
    impersonationId?: string | null;
    /** AI-SETTINGS-PLAN AM2: Fast unless the owner picked Capable; a continuation keeps its run's. */
    modelTier?: ModelTier;
    /** TEAMS-PLAN TM1.3: the person who started it (null: the owner, or the owner's tools). */
    actorUserId?: string | null;
  }): Promise<AgentRunEntity> {
    const id = params.id ?? uuidv7();
    const base = {
      id,
      sessionId: params.sessionId,
      projectId: params.project.id,
      userId: params.project.userId,
      actorUserId: params.actorUserId ?? null,
      triggerMessageId: params.triggerMessageId,
      idempotencyKey: params.idempotencyKey,
      clientTimezone: params.clientTimezone,
      promptVersion: PROMPT_VERSION,
      pendingApproval: params.pendingApproval,
      impersonationId: params.impersonationId ?? null,
      modelTier: params.modelTier ?? 'fast',
    };
    const queuedAhead = await this.runs.count({
      where: { projectId: params.project.id, status: 'QUEUED' },
    });
    let run: AgentRunEntity;
    if (queuedAhead === 0) {
      try {
        run = await this.runs.save(
          this.runs.create({
            ...base,
            status: 'RUNNING',
            startedAt: new Date(),
            // Set by the worker that takes it: until then the run waits for one, it isn't stuck.
            heartbeatAt: null,
          }),
        );
      } catch (error) {
        if (!isUniqueViolation(error)) {
          throw error;
        }
        run = await this.runs.save(this.runs.create({ ...base, status: 'QUEUED' }));
      }
    } else {
      run = await this.runs.save(this.runs.create({ ...base, status: 'QUEUED' }));
    }

    await this.log.append(run.id, {
      type: 'start',
      messageId: run.id,
      messageMetadata: {
        createdAt: run.queuedAt.toISOString(),
        runId: run.id,
        status: 'streaming',
        sectionRefs: [],
        attachmentAssetIds: [],
        textFiles: [],
        optionId: null,
      },
    });
    if (run.status === 'QUEUED') {
      const blocking = await this.runs.findOne({
        where: { projectId: params.project.id, status: 'RUNNING' },
      });
      await this.log.append(run.id, {
        type: 'data-queue',
        data: {
          state: 'queued',
          position: await this.position(run),
          blockingSessionTitle: blocking
            ? await this.sessionTitle(blocking.projectId, blocking.sessionId)
            : null,
        },
        transient: true,
      });
      this.logger.log(`agent.run.queued runId=${run.id} projectId=${run.projectId}`);
    } else {
      await this.enqueue(run.id);
    }
    await this.publish(run);
    return run;
  }

  /** A5.2: start the oldest queued run, if the project is free. Safe to call from anywhere, any time. */
  async dispatchNext(projectId: string): Promise<void> {
    const next = await this.runs.findOne({
      where: { projectId, status: 'QUEUED' },
      order: { queuedAt: 'ASC' },
    });
    if (!next) {
      return;
    }
    try {
      const result = await this.runs.update(
        { id: next.id, status: 'QUEUED' },
        { status: 'RUNNING', startedAt: new Date(), heartbeatAt: null },
      );
      if (!result.affected) {
        return;
      }
    } catch (error) {
      if (isUniqueViolation(error)) {
        return; // Another run grabbed the project first; it will dispatch us when it finishes.
      }
      throw error;
    }
    await this.messages.patchMetadata(next.triggerMessageId, { status: 'complete' });
    await this.log.append(next.id, {
      type: 'data-queue',
      data: { state: 'started', position: null, blockingSessionTitle: null },
      transient: true,
    });
    await this.enqueue(next.id);
    await this.publish(next, 'RUNNING');
    this.logger.log(`agent.run.dequeued runId=${next.id} projectId=${projectId}`);
  }

  /** Marks a run finished, ends its stream and hands the project to the next queued run. False when it was over
   * already (the watchdog and a worker that came back both end it: the first one's word stands). */
  async finish(
    run: AgentRunEntity,
    status: RunStatus,
    error: RunErrorInfo | null = null,
    /** Only when no worker has taken it yet. */
    unstartedOnly = false,
  ): Promise<boolean> {
    const finished = await this.runs.update(
      { id: run.id, status: 'RUNNING', ...(unstartedOnly ? { heartbeatAt: IsNull() } : {}) },
      {
        status,
        error,
        finishedAt: new Date(),
        ...(status === 'AWAITING_APPROVAL' ? {} : { pendingApproval: null }),
      },
    );
    if (!finished.affected) {
      return false;
    }
    await this.log.end(run.id);
    await this.publish(run, status);
    this.logger.log(`agent.run.finished runId=${run.id} status=${status}`);
    await this.dispatchNext(run.projectId);
    return true;
  }

  /** Whether the run's job is still there to be worked on: waiting for a free worker, or just taken by one. */
  async hasJob(runId: string): Promise<boolean> {
    const state = await (await this.queue.getJob(runId))?.getState();
    return (
      state !== undefined && state !== 'completed' && state !== 'failed' && state !== 'unknown'
    );
  }

  /** `viewer`: the person asking; the owner may stop any run in their project, anyone else only their own
   * (TEAMS-PLAN §6). */
  async abort(project: ProjectEntity, runId: string, viewer: SessionViewer): Promise<void> {
    const run = await this.requireRun(project.id, runId, viewer);
    if (run.status === 'RUNNING') {
      await this.abortService.requestAbort(run.id);
      // Still waiting for a free worker: it's over now, not when one gets to it.
      if (!run.heartbeatAt) {
        await this.finish(run, 'ABORTED', null, true);
      }
      return;
    }
    if (run.status === 'QUEUED') {
      await this.cancelQueued(project, runId, viewer);
      return;
    }
    if (run.status === 'AWAITING_APPROVAL') {
      await this.runs.update(run.id, { status: 'ABORTED', pendingApproval: null });
      await this.publish(run, 'ABORTED');
    }
  }

  async cancelQueued(project: ProjectEntity, runId: string, viewer: SessionViewer): Promise<void> {
    const run = await this.requireRun(project.id, runId, viewer);
    const result = await this.runs.update(
      { id: run.id, status: 'QUEUED' },
      { status: 'CANCELLED', finishedAt: new Date() },
    );
    if (!result.affected) {
      throw new ConflictException({
        code: 'RUN_ALREADY_STARTED',
        message: 'That one has already started.',
      });
    }
    await this.messages.patchMetadata(run.triggerMessageId, { status: 'cancelled' });
    await this.log.append(run.id, {
      type: 'data-queue',
      data: { state: 'cancelled', position: null, blockingSessionTitle: null },
      transient: true,
    });
    await this.log.append(run.id, { type: 'finish' });
    await this.log.end(run.id);
    await this.publish(run, 'CANCELLED');
  }

  /**
   * A5.8: the owner answered a confirmation card. The paused run is closed out and a short continuation run
   * carries the answer: it executes the approved tool first, then lets the AI confirm or carry on.
   */
  async answerApproval(
    project: ProjectEntity,
    runId: string,
    request: ApprovalRequest,
    viewer: SessionViewer,
    impersonationId: string | null = null,
  ): Promise<SubmitMessageResponse> {
    const run = await this.requireRun(project.id, runId, viewer);
    const pending = run.pendingApproval;
    if (
      run.status !== 'AWAITING_APPROVAL' ||
      !pending ||
      pending.toolCallId !== request.toolCallId
    ) {
      throw new ConflictException({
        code: 'NO_PENDING_APPROVAL',
        message: 'That question has already been answered.',
      });
    }
    await this.chatPolicy.assertEnabled(project.userId);
    const claimed = await this.runs.update(
      { id: run.id, status: 'AWAITING_APPROVAL' },
      { status: 'COMPLETED', pendingApproval: null },
    );
    if (!claimed.affected) {
      throw new ConflictException({
        code: 'NO_PENDING_APPROVAL',
        message: 'That question has already been answered.',
      });
    }
    await this.markApprovalAnswered(pending, request.approved);
    await this.publish(run, 'COMPLETED');

    const continuation = await this.createRun({
      project,
      sessionId: run.sessionId,
      triggerMessageId: pending.assistantMessageId,
      idempotencyKey: null,
      clientTimezone: run.clientTimezone,
      pendingApproval: { ...pending, approved: request.approved },
      impersonationId: impersonationId ?? run.impersonationId,
      modelTier: run.modelTier,
      actorUserId: run.actorUserId,
    });
    await this.sessions.touch(run.sessionId);
    return {
      runId: continuation.id,
      disposition: continuation.status === 'QUEUED' ? 'queued' : 'started',
      queuePosition: continuation.status === 'QUEUED' ? await this.position(continuation) : null,
    };
  }

  async active(projectId: string): Promise<ActiveRunsResponse> {
    const rows = await this.runs.find({
      where: { projectId, status: In(['QUEUED', 'RUNNING', 'AWAITING_APPROVAL']) },
      order: { queuedAt: 'ASC' },
    });
    const running = rows.find((run) => run.status === 'RUNNING');
    return {
      running: running ? toSummary(running) : null,
      queued: rows.filter((run) => run.status === 'QUEUED').map(toSummary),
      awaitingApproval: rows.filter((run) => run.status === 'AWAITING_APPROVAL').map(toSummary),
    };
  }

  /** The run a chat's stream endpoint should follow: the running one, else the oldest queued one. */
  async liveRunForSession(sessionId: string): Promise<AgentRunEntity | null> {
    const rows = await this.runs.find({
      where: { sessionId, status: In(LIVE) },
      order: { queuedAt: 'ASC' },
    });
    return rows.find((run) => run.status === 'RUNNING') ?? rows[0] ?? null;
  }

  async liveRunIds(sessionId: string): Promise<string[]> {
    const rows = await this.runs.find({
      where: { sessionId, status: In(LIVE) },
      select: { id: true },
    });
    return rows.map((row) => row.id);
  }

  async find(runId: string): Promise<AgentRunEntity | null> {
    return this.runs.findOne({ where: { id: runId } });
  }

  /** To the owner, and to the person who started it when that's someone else (TEAMS-PLAN TM1.3). */
  async publish(
    run: Pick<
      AgentRunEntity,
      'id' | 'userId' | 'actorUserId' | 'projectId' | 'sessionId' | 'status'
    >,
    status: RunStatus = run.status,
  ): Promise<void> {
    const event = {
      type: 'agent.run.updated' as const,
      projectId: run.projectId,
      sessionId: run.sessionId,
      runId: run.id,
      status,
    };
    await this.events.publish(run.userId, event);
    if (run.actorUserId && run.actorUserId !== run.userId) {
      await this.events.publish(run.actorUserId, event);
    }
  }

  private async markApprovalAnswered(pending: PendingApproval, approved: boolean): Promise<void> {
    const message = await this.messages.find(pending.assistantMessageId);
    if (!message) {
      return;
    }
    const parts = [
      ...(message.parts as { type: string; id?: string; data?: Record<string, unknown> }[]),
    ];
    const index = parts.findIndex(
      (part) => part.type === 'data-approval' && part.id === pending.toolCallId,
    );
    if (index === -1) {
      return;
    }
    parts[index] = {
      ...parts[index]!,
      data: { ...parts[index]!.data, answer: approved ? 'approved' : 'declined' },
    };
    await this.messages.replaceParts(message.id, parts);
  }

  /** Ops/test only: compact a chat in the worker, outside any run. */
  async requestCompaction(sessionId: string, trigger: 'MANUAL' | 'AUTO' = 'MANUAL'): Promise<void> {
    await this.queue.add(
      AGENT_COMPACT_JOB,
      { sessionId, trigger },
      // One pending compaction per chat is enough; a second request while it waits is the same work. A failed one goes
      // too: kept (7 days by default), its id would refuse every compaction of the chat until then.
      {
        attempts: 1,
        removeOnComplete: true,
        removeOnFail: true,
        jobId: `compact-${sessionId}-${trigger}`,
      },
    );
  }

  private async enqueue(runId: string): Promise<void> {
    await this.queue.add(
      AGENT_RUN_JOB,
      { runId },
      {
        jobId: runId,
        attempts: 1,
        removeOnComplete: { age: 60 * 60 },
        removeOnFail: { age: 24 * 60 * 60 },
      },
    );
  }

  private async position(run: AgentRunEntity): Promise<number> {
    const ahead = await this.runs
      .createQueryBuilder('run')
      .where('run.projectId = :projectId', { projectId: run.projectId })
      .andWhere(`run.status = 'QUEUED'`)
      .andWhere('run.queuedAt <= :queuedAt', { queuedAt: run.queuedAt })
      .getCount();
    return Math.max(ahead, 1);
  }

  private async sessionTitle(projectId: string, sessionId: string): Promise<string | null> {
    try {
      return (await this.sessions.require(projectId, sessionId, null)).title;
    } catch {
      return null;
    }
  }

  private async requireRun(
    projectId: string,
    runId: string,
    viewer: SessionViewer,
  ): Promise<AgentRunEntity> {
    const run = await this.runs.findOne({ where: { id: runId, projectId } });
    const theirs = !viewer || viewer.owner || (run && run.actorUserId === viewer.userId);
    if (!run || !theirs) {
      throw new NotFoundException({
        code: 'RUN_NOT_FOUND',
        message: 'That request no longer exists.',
      });
    }
    return run;
  }

  private priorResponse(runId: string | null, status: string | undefined): SubmitMessageResponse {
    return {
      runId,
      disposition: status === 'steered' ? 'steered' : status === 'queued' ? 'queued' : 'started',
      queuePosition: null,
    };
  }
}
