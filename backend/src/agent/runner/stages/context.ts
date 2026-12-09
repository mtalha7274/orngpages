import { Injectable, Logger } from '@nestjs/common';
import type { AgentUIMessage } from '@repo/shared/agent';
import { type ToolSet } from 'ai';
import { type ResolvedModel } from '../../../ai/model.factory';
import { draftFor } from '../../../code/tools/edit-drafts';
import { AgentRunEntity, AgentSessionEntity, ProjectEntity } from '../../../database/entities';
import { CompactionService } from '../../context/compaction.service';
import {
  AgentContextBuilder,
  type BuiltContext,
  EARLIER_REQUESTS_MAX_TOKENS,
  earlierRequests,
  lastRuns,
  selectHistory,
} from '../../context/context-builder';
import { estimateTokens } from '../../../ai/estimate-tokens';
import { LANES } from '../lanes';
import { messageTokens } from '../../context/compaction-boundary';
import { shouldCompact, type BudgetThresholds } from '../../context/token-budget';
import { MessageStore } from '../../messages/message-store';
import { RunService } from '../../runs/run.service';
import { type AgentWriter } from '../../tools/ai-sdk-adapter';
import { type Lane } from '../lanes';
import { RunCharging } from './charge';

/** Q2: turns kept word for word (the most any lane shows); older ones are summarized once they pass this size. */

const KEPT_TURNS = 3;

/** Summarizing rewrites the start of the prompt, which the cache then has to write again, so it waits until the
 * older turns are worth it: at 3k (with old reasoning counted) it ran after nearly every turn (2026-10-17). */
export const COMPACT_OLDER_THAN_TOKENS = 20_000;

/** PRODUCT-REVIEW §2.1: What the model is sent: the lane's context, compacted when the chat is long. */
@Injectable()
export class RunContext {
  private readonly logger = new Logger(RunContext.name);

  constructor(
    private readonly contextBuilder: AgentContextBuilder,
    private readonly compaction: CompactionService,
    private readonly messages: MessageStore,
    private readonly runService: RunService,
    private readonly charging: RunCharging,
  ) {}

  buildContext(
    lane: Lane,
    project: ProjectEntity,
    session: AgentSessionEntity,
    history: AgentUIMessage[],
    trigger: AgentUIMessage | null,
    notes: string[],
    run: AgentRunEntity,
    tools: ToolSet,
    resolved: ResolvedModel,
    budgetTokens: number,
    /** BUILDER-ENHANCEMENTS EN14: a new project's one-reply first build, with its own small prompt. */
    firstBuild = false,
  ): Promise<BuiltContext> {
    return this.compaction.activeSummary(session).then((summary) =>
      this.contextBuilder.build({
        lane,
        project,
        sessionId: session.id,
        history,
        summary,
        trigger,
        notes,
        clientTimezone: run.clientTimezone,
        tools,
        model: resolved,
        budgetTokens,
        scope: this.charging.scopes.get(run.id),
        firstBuild,
        // J3: an unsaved draft (carried from the run before, or refused earlier in this run) is the project now.
        draft: draftFor(run.id),
      }),
    );
  }

  /** §7.3.2 pre-run compaction, falling back to dropping the oldest runs if the summary can't be made. */
  async compactBeforeRun(
    lane: Lane,
    project: ProjectEntity,
    session: AgentSessionEntity,
    history: AgentUIMessage[],
    trigger: AgentUIMessage | null,
    notes: string[],
    run: AgentRunEntity,
    tools: ToolSet,
    resolved: ResolvedModel,
    built: BuiltContext,
    thresholds: BudgetThresholds,
    writer: AgentWriter,
  ): Promise<BuiltContext> {
    const outcome = await this.compaction.compact({
      session,
      messages: built.includedHistory,
      trigger: 'PRE_RUN',
      budget: thresholds.budget,
      runId: run.id,
    });
    if (outcome) {
      writer.write({
        type: 'data-compaction',
        id: `compaction-${outcome.compaction.id}`,
        data: {
          compactionId: outcome.compaction.id,
          createdAt: outcome.compaction.createdAt.toISOString(),
        },
      });
      const rebuilt = await this.buildContext(
        lane,
        project,
        session,
        history,
        trigger,
        notes,
        run,
        tools,
        resolved,
        thresholds.budget,
      );
      if (!shouldCompact(rebuilt.estimatedTokens, thresholds)) {
        return rebuilt;
      }
      built = rebuilt;
    }
    // Fallback (§7.3): drop the oldest messages from the model's view until it fits. Never fatal.
    this.logger.warn(`agent.compaction_fallback sessionId=${session.id}`);
    let trimmed = history;
    let current = built;
    while (
      shouldCompact(current.estimatedTokens, thresholds) &&
      current.includedHistory.length > 4
    ) {
      const drop = new Set(
        current.includedHistory
          .slice(0, Math.ceil(current.includedHistory.length / 4))
          .map((m) => m.id),
      );
      trimmed = trimmed.filter((message) => !drop.has(message.id));
      // eslint-disable-next-line no-await-in-loop -- each pass depends on the previous one's size
      current = await this.buildContext(
        lane,
        project,
        session,
        trimmed,
        trigger,
        notes,
        run,
        tools,
        resolved,
        thresholds.budget,
      );
    }
    return current;
  }

  /**
   * AI-COST-PLAN Q2: turns older than the lanes keep word for word are summarized between turns, in the worker,
   * once they're worth it, so the next turn starts small and its prefix stays cacheable (no mid-turn trimming).
   */
  async compactBetweenTurns(session: AgentSessionEntity): Promise<void> {
    const summary = await this.compaction.activeSummary(session);
    const history = selectHistory(
      await this.messages.listForSession(session.id),
      null,
      summary?.throughCreatedAt ?? null,
    );
    const kept = new Set(lastRuns(history, KEPT_TURNS).map((message) => message.id));
    const olderTokens = history
      .filter((message) => !kept.has(message.id))
      .reduce((sum, message) => sum + messageTokens(message), 0);
    // AGENT-CONTEXT-PLAN AC6: the owner's earlier requests (for the lane that shows the fewest turns) are summarized
    // before their block reaches its cap, so none is cut.
    const narrowest = Math.min(...Object.values(LANES).map((lane) => lane.historyRuns));
    const earlierTokens = estimateTokens(earlierRequests(history, narrowest).join('\n'));
    if (
      olderTokens > COMPACT_OLDER_THAN_TOKENS ||
      earlierTokens > EARLIER_REQUESTS_MAX_TOKENS * 0.8
    ) {
      await this.runService.requestCompaction(session.id, 'AUTO');
    }
  }
}
