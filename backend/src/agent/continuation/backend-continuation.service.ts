import {
  BACKEND_ANSWERED_OPTION,
  BACKEND_CONNECTED_OPTION,
  BACKEND_CONNECTED_TEXT,
} from '@repo/shared/agent';
import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { uuidv7 } from 'uuidv7';
import { AiBudgetService } from '../../ai/ai-budget.service';
import {
  AgentRunEntity,
  type BackendChangeEntity,
  type ProjectEntity,
} from '../../database/entities';
import { McpLeaseService } from '../../mcp/mcp-lease.service';
import { MessageStore } from '../messages/message-store';
import { RunService } from '../runs/run.service';
import { SessionService } from '../sessions/session.service';

/** A card left open longer than this waits for a tap on Continue instead: nobody expects the work to start then. */
const CONNECT_CARD_MS = 24 * 3_600_000;

/** What the answered change came to, as the owner's own words. Its name only: the summary was the AI's sentence and an
 * error can quote a visitor's row, and neither may come back as if the owner had said it (`get_backend` has both). */
function answerText({ name, status }: BackendChangeEntity): string {
  const change = `“${name}”`;
  switch (status) {
    case 'declined':
      return `No to ${change}: leave it as it is.`;
    case 'applied':
      return `Yes to ${change}. It’s done, carry on.`;
    case 'failed':
    case 'expired':
      return `Yes to ${change}, but it didn’t work. Look why.`;
    default:
      return `Yes to ${change}. Supabase is still working on it.`;
  }
}

/**
 * EXTERNAL-BACKEND-PLAN EB9.3: the owner did their part for the chat's work (approved their Supabase account, answered a
 * waiting change), wherever they did it, so the work goes on without them asking again. It's a message in the chat that
 * asked, as if they had written it: the same queue, credits and rights. The answer itself was taken by its own
 * endpoint; this only passes it on, and can't approve anything.
 */
@Injectable()
export class BackendContinuationService {
  private readonly logger = new Logger(BackendContinuationService.name);

  constructor(
    @InjectRepository(AgentRunEntity) private readonly runs: Repository<AgentRunEntity>,
    private readonly runService: RunService,
    private readonly sessions: SessionService,
    private readonly messages: MessageStore,
    private readonly budget: AiBudgetService,
    private readonly lease: McpLeaseService,
  ) {}

  async changeAnswered(project: ProjectEntity, change: BackendChangeEntity): Promise<void> {
    if (!change.agentRunId) return;
    const run = await this.runs.findOne({
      where: { id: change.agentRunId, projectId: project.id },
    });
    // Stopped by the owner: their yes still counted, but the work stays stopped.
    if (!run || run.status === 'ABORTED') return;
    await this.carryOn(project, run, {
      // One change is answered once: its id makes the message one too.
      id: change.id,
      key: `backend-change:${change.id}`,
      text: answerText(change),
      optionId: BACKEND_ANSWERED_OPTION,
    });
  }

  /** The account was approved. Goes on when the last thing in the owner's chat is the card that asked for it. */
  async connected(project: ProjectEntity): Promise<void> {
    const run = await this.runs
      .createQueryBuilder('run')
      .where('run.projectId = :projectId', { projectId: project.id })
      .andWhere('(run.actorUserId IS NULL OR run.actorUserId = :owner)', { owner: project.userId })
      .orderBy('run.queuedAt', 'DESC')
      .getOne();
    if (!run?.finishedAt || Date.now() - run.finishedAt.getTime() > CONNECT_CARD_MS) return;
    const reply = await this.messages.find(run.id);
    const asked = (reply?.parts as { type: string; data?: { kind?: string } }[] | undefined)?.some(
      (part) => part.type === 'data-backend' && part.data?.kind === 'connect',
    );
    if (!asked) return;
    await this.carryOn(project, run, {
      id: uuidv7(),
      key: `backend-connected:${run.id}`,
      text: BACKEND_CONNECTED_TEXT,
      optionId: BACKEND_CONNECTED_OPTION,
    });
  }

  /** Never fails what the owner just did: with the chat off, out of budget or busy elsewhere, the card stays. */
  private async carryOn(
    project: ProjectEntity,
    run: AgentRunEntity,
    message: { id: string; key: string; text: string; optionId: string },
  ): Promise<void> {
    try {
      if (await this.lease.holder(project.id)) return;
      await this.budget.assertWithinBudget(project.userId);
      const session = await this.sessions.require(project.id, run.sessionId, null);
      const { runId, disposition } = await this.runService.submit(project, session, {
        message: {
          id: message.id,
          text: message.text,
          sectionRefs: [],
          attachmentAssetIds: [],
          textFiles: [],
          files: [],
          optionId: message.optionId,
        },
        idempotencyKey: message.key,
        clientTimezone: run.clientTimezone,
        tier: run.modelTier,
      });
      this.logger.log(
        `agent.backend_continues runId=${runId} after=${run.id} disposition=${disposition}`,
      );
    } catch (error) {
      this.logger.warn(
        `agent.backend_continue_failed runId=${run.id} ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }
}
