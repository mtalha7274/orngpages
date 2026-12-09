import type { AgentUIMessage } from '@repo/shared/agent';
import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { LessThan, Repository } from 'typeorm';
import { AgentRunEntity } from '../../database/entities';
import { MessageStore, toUIMessage } from '../messages/message-store';
import { interruptedText } from '../runner/guardrails';
import { RunEventLog } from '../stream/run-event-log';
import { RunService } from './run.service';

/** A run whose worker hasn't checked in for this long is presumed dead (crash, OOM, killed pod). */
const STALE_AFTER_MS = 90_000;

/**
 * A5.8: reaps runs whose worker died mid-run. The run becomes `INTERRUPTED`, the owner gets a friendly note
 * of what was already done, and the project is handed to the next queued run so nothing waits forever.
 */
@Injectable()
export class RunWatchdogService {
  private readonly logger = new Logger(RunWatchdogService.name);

  constructor(
    @InjectRepository(AgentRunEntity) private readonly runs: Repository<AgentRunEntity>,
    private readonly runService: RunService,
    private readonly messages: MessageStore,
    private readonly log: RunEventLog,
  ) {}

  async sweep(): Promise<number> {
    const cutoff = new Date(Date.now() - STALE_AFTER_MS);
    const stale = await this.runs.find({
      where: { status: 'RUNNING', heartbeatAt: LessThan(cutoff) },
    });
    for (const run of stale) {
      // eslint-disable-next-line no-await-in-loop -- a handful of stale rows at most
      await this.reap(run);
    }
    if (stale.length > 0) {
      this.logger.warn(`agent.watchdog_recovered count=${stale.length}`);
    }
    return stale.length;
  }

  private async reap(run: AgentRunEntity): Promise<void> {
    const claimed = await this.runs.update(
      { id: run.id, status: 'RUNNING' },
      { heartbeatAt: new Date() },
    );
    if (!claimed.affected) {
      return;
    }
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
    await this.runService.finish(run, 'INTERRUPTED', {
      code: 'INTERRUPTED',
      message: 'The worker stopped mid-run.',
      retryable: true,
    });
  }
}
