import type { AgentUIMessage } from '@repo/shared/agent';
import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { IsNull, LessThan, Repository } from 'typeorm';
import { AgentRunEntity, ProjectEntity } from '../../database/entities';
import { MessageStore, toUIMessage } from '../messages/message-store';
import { AgentRunner } from '../runner/agent-runner';
import { interruptedText } from '../runner/guardrails';
import { RunEventLog } from '../stream/run-event-log';
import { RunAbortService } from './run-abort.service';
import { RunHolds } from './run-holds';
import { RunService } from './run.service';
import { SteerInbox } from './steer-inbox';

/** A run whose worker hasn't checked in for this long is presumed dead (crash, OOM, killed pod). */
const STALE_AFTER_MS = 90_000;
const HOLD_SWEEP_EVERY_MS = 10 * 60_000;

/**
 * A5.8: reaps runs whose worker died mid-run. The run becomes `INTERRUPTED`, the owner gets a friendly note
 * of what was already done, and the project is handed to the next queued run so nothing waits forever.
 */
@Injectable()
export class RunWatchdogService {
  private readonly logger = new Logger(RunWatchdogService.name);
  private lastHoldSweep = 0;

  constructor(
    @InjectRepository(AgentRunEntity) private readonly runs: Repository<AgentRunEntity>,
    private readonly runService: RunService,
    private readonly messages: MessageStore,
    private readonly log: RunEventLog,
    @InjectRepository(ProjectEntity) private readonly projects: Repository<ProjectEntity>,
    private readonly runner: AgentRunner,
    private readonly holds: RunHolds,
    private readonly steer: SteerInbox,
    private readonly abortService: RunAbortService,
  ) {}

  async sweep(): Promise<number> {
    const cutoff = new Date(Date.now() - STALE_AFTER_MS);
    const stale = await this.runs.find({
      where: [
        { status: 'RUNNING', heartbeatAt: LessThan(cutoff) },
        // No heartbeat yet: it waits for a free worker, however long that takes, unless its job is lost.
        { status: 'RUNNING', heartbeatAt: IsNull(), startedAt: LessThan(cutoff) },
      ],
    });
    let reaped = 0;
    for (const run of stale) {
      try {
        // eslint-disable-next-line no-await-in-loop -- a handful of stale rows at most
        if (run.heartbeatAt || !(await this.runService.hasJob(run.id))) {
          // eslint-disable-next-line no-await-in-loop
          reaped += (await this.reap(run)) ? 1 : 0;
        }
      } catch (error) {
        this.logger.error(`agent.watchdog_reap_failed runId=${run.id} ${String(error)}`);
      }
    }
    if (reaped > 0) {
      this.logger.warn(`agent.watchdog_recovered count=${reaped}`);
    }
    if (Date.now() - this.lastHoldSweep >= HOLD_SWEEP_EVERY_MS) {
      this.lastHoldSweep = Date.now();
      await this.holds.releaseForgotten();
    }
    return reaped;
  }

  private async reap(run: AgentRunEntity): Promise<boolean> {
    // Claimed on the heartbeat just read: a worker that beat since, or another sweep, keeps it.
    const claimed = await this.runs.update(
      { id: run.id, status: 'RUNNING', heartbeatAt: run.heartbeatAt ?? IsNull() },
      { heartbeatAt: new Date() },
    );
    if (!claimed.affected) {
      return false;
    }
    await this.holds.release(run.id);
    // If the worker is alive after all (cut off from the database for a while), it stops at its next step.
    await this.abortService.requestAbort(run.id);
    const row = await this.messages.find(run.id);
    const message: AgentUIMessage = row
      ? toUIMessage(row)
      : {
          id: run.id,
          role: 'assistant',
          parts: [],
          metadata: {
            createdAt: (run.startedAt ?? new Date()).toISOString(),
            runId: run.id,
            status: 'stopped',
            sectionRefs: [],
            attachmentAssetIds: [],
            textFiles: [],
            optionId: null,
          },
        };
    const summaries = message.parts.flatMap((part) =>
      part.type === 'data-step' && part.data.status === 'done' && part.data.summary
        ? [part.data.summary]
        : [],
    );
    const note = interruptedText(summaries);
    await this.messages.save({
      message: {
        ...message,
        parts: [...message.parts, { type: 'text', text: note, state: 'done' }],
        metadata: { ...message.metadata!, status: 'stopped' },
      },
      sessionId: run.sessionId,
      projectId: run.projectId,
      runId: run.id,
    });
    const id = `text-interrupted-${run.id}`;
    await this.log.append(run.id, { type: 'text-start', id });
    await this.log.append(run.id, { type: 'text-delta', id, delta: note });
    await this.log.append(run.id, { type: 'text-end', id });
    await this.log.append(run.id, { type: 'finish' });
    // As the worker does when it ends a run: whatever was sent into it since its last step becomes the next one.
    const leftovers = await this.steer.close(run.id);
    const finished = await this.runService.finish(run, 'INTERRUPTED', {
      code: 'INTERRUPTED',
      message: 'The worker stopped mid-run.',
      retryable: true,
    });
    if (leftovers.length > 0) {
      const project = await this.projects.findOneOrFail({ where: { id: run.projectId } });
      await this.runner.startFromLeftovers(project, run, leftovers);
    }
    return finished;
  }
}
