import { Injectable, Logger } from '@nestjs/common';
import type { AgentUIMessage } from '@repo/shared/agent';
import { InjectRepository } from '@nestjs/typeorm';
import { MoreThan, Not, Repository } from 'typeorm';
import { AiBudgetService } from '../../../ai/ai-budget.service';
import { AiUsageService } from '../../../ai/ai-usage.service';
import { conversationHeaders, ModelFactory } from '../../../ai/model.factory';
import {
  AgentRunEntity,
  AgentSessionEntity,
  type RunRequestItem,
} from '../../../database/entities';
import {
  FOLLOW_UP_RE,
  isConfirmation,
  type Lane,
  laneByRules,
  laneFor,
  type LaneSource,
  type RouteRequest,
  rulesOrRouter,
} from '../lanes';
import { callRouter } from '../router-call';
import { withFilesNote } from '../../attachments/attached-files';
import { promptVersionFor } from '../../prompts/system-prompt';
import { RunUsage } from './usage';

/** CHAT-BUILDER-PLAN Y1.3: a "why didn't you…" this soon after a turn counts as a correction of that turn. */
export const CORRECTION_WINDOW_MS = 10 * 60_000;

/** FOLLOW-THROUGH-PLAN T3.2: what a run left undone of the owner's requests. */
export function unfinishedItems(
  run: { requestItems?: RunRequestItem[] | null } | null,
): RunRequestItem[] {
  return (run?.requestItems ?? []).filter(
    (item) => item.status === 'pending' || item.status === 'in_progress',
  );
}

/** PRODUCT-REVIEW §2.1: The route stage: which lane a message runs in (word rules, then the router), what the owner's open checklist is, and corrections of the turn before. */
@Injectable()
export class RunRouting {
  private readonly logger = new Logger(RunRouting.name);

  constructor(
    @InjectRepository(AgentRunEntity) private readonly runs: Repository<AgentRunEntity>,
    private readonly models: ModelFactory,
    private readonly usage: AiUsageService,
    private readonly budget: AiBudgetService,
    private readonly runUsage: RunUsage,
  ) {}

  /**
   * Q2.1: rules first, then the router (one cheap utility call). CHAT-BUILDER-PLAN Y2.1 / FOLLOW-THROUGH-PLAN T2.1:
   * a message holding several requests goes to the router even when a rule matches, so each request gets its lane
   * and the turn its checklist. T3.2: a "why didn't you…" follow-up picks up what the last turn left undone.
   */
  async pickLane(
    run: AgentRunEntity,
    session: AgentSessionEntity,
    trigger: AgentUIMessage | null,
    text: string,
  ): Promise<{
    lane: Lane;
    /** A question rather than a change (the router's or the word rules' `ask`). */
    question: boolean;
    source: LaneSource;
    requests: RouteRequest[];
    carryOver: RunRequestItem[];
  }> {
    const none = { requests: [], carryOver: [] };
    if (!trigger) {
      // An answered confirmation card: publishing is a question turn, a removal a change.
      return {
        lane: 'quick',
        question: run.pendingApproval?.toolName === 'publish_site',
        source: 'default',
        ...none,
      };
    }
    if (isConfirmation(text)) {
      // "yes" to the AI's last offer ("Want me to try again?") continues in that turn's lane. Older runs may carry
      // the retired `ask` and `intake` lanes.
      const previous = await this.runs.findOne({
        where: { sessionId: session.id, id: Not(run.id) },
        order: { queuedAt: 'DESC' },
        select: { id: true, lane: true, requestItems: true },
      });
      const stored = previous?.lane;
      if (stored) {
        return {
          lane: stored === 'build' || stored === 'intake' ? 'build' : 'quick',
          question: false,
          source: 'rules',
          requests: [],
          carryOver: unfinishedItems(previous),
        };
      }
    }
    const pointed = (trigger.metadata?.sectionRefs ?? []).length > 0;
    // CHAT-ATTACHMENTS-PLAN FA5.5: the router reads the attached files' names, never their text, so routing stays
    // cheap. The word rules read the owner's own words only.
    const routerText = withFilesNote(text, trigger.metadata?.textFiles ?? []);
    const fallback: Lane = text.split(/\s+/).length > 25 ? 'build' : 'quick';
    if (FOLLOW_UP_RE.test(text)) {
      const carryOver = await this.openChecklist(session, run);
      if (carryOver.length > 0) {
        // The lane the unfinished items need: build only when one of them is build work (a 1-credit miss stays 1).
        return {
          lane: carryOver.some((item) => item.lane === 'build') ? 'build' : 'quick',
          question: false,
          source: 'rules',
          requests: [],
          carryOver,
        };
      }
      // No list to go on: the word rules would send "why didn't you add…" to quick on "add". Ask the router.
      return (
        (await this.route(run, session, routerText)) ?? {
          lane: fallback,
          question: false,
          source: 'default',
          ...none,
        }
      );
    }
    const decision = rulesOrRouter({ text, pointed });
    if (decision !== 'router') {
      return { lane: laneFor(decision), question: decision === 'ask', source: 'rules', ...none };
    }
    const routed = await this.route(run, session, routerText);
    if (routed) {
      return routed;
    }
    // The router failed: the word rules' kind for a multi-part message, else a lane by length.
    const byRules = laneByRules({ text, pointed });
    return byRules
      ? { lane: laneFor(byRules), question: byRules === 'ask', source: 'rules', ...none }
      : { lane: fallback, question: false, source: 'default', ...none };
  }

  /** Y2.1: the router call. Its JSON splits the message into requests; null when it fails or can't be read. When
   * unsure the router itself answers quick (PRICING: the cheaper price wins), and T1 hands over if needed. */
  async route(
    run: AgentRunEntity,
    session: AgentSessionEntity,
    text: string,
  ): Promise<{
    lane: Lane;
    question: boolean;
    source: LaneSource;
    requests: RouteRequest[];
    carryOver: RunRequestItem[];
  } | null> {
    try {
      const { routed, usage, modelId } = await callRouter(
        this.models,
        text,
        conversationHeaders(session.id),
      );
      await Promise.all([
        this.usage.record({
          userId: run.userId,
          projectId: run.projectId,
          runId: run.id,
          purpose: 'lane',
          model: modelId,
          usage,
        }),
        usage.costUsd > 0 ? this.budget.addSpend(run.userId, usage.costUsd) : Promise.resolve(),
        // The router's call is part of the job: the owner pays for it, so the run's own cost counts it too.
        this.runUsage.addToRun(run.id, usage),
      ]);
      if (!routed) {
        this.logger.warn(`agent.lane.router_unreadable runId=${run.id}`);
        return null;
      }
      this.logger.log(
        `agent.lane.routed runId=${run.id} lane=${routed.lane} requests=${routed.requests.length}`,
      );
      return {
        lane: laneFor(routed.lane),
        question: routed.lane === 'ask',
        requests: routed.requests,
        source: 'classifier',
        carryOver: [],
      };
    } catch (error) {
      this.logger.warn(`agent.lane.classifier_failed runId=${run.id} ${String(error)}`);
      return null;
    }
  }

  /**
   * T3.2 / PRODUCT-REVIEW §2.8: what's still open on the owner's latest checklist in this chat (the last 10 runs of
   * the past week). Runs without a list (a question, a single edit) are skipped, so "you forgot the terms page" still
   * finds it after a question in between, a day later, or once the chat was summarized.
   */
  async openChecklist(session: AgentSessionEntity, run: AgentRunEntity): Promise<RunRequestItem[]> {
    const recent = await this.runs.find({
      where: {
        sessionId: session.id,
        id: Not(run.id),
        queuedAt: MoreThan(new Date(Date.now() - 7 * 24 * 60 * 60_000)),
      },
      order: { queuedAt: 'DESC' },
      take: 10,
      select: { id: true, requestItems: true },
    });
    return unfinishedItems(recent.find((item) => (item.requestItems?.length ?? 0) > 0) ?? null);
  }

  /** CHAT-BUILDER-PLAN Y1.3: the owner's message says the last turn missed something. That turn, if it ended in
   * the last 10 minutes, is marked corrected (the first-try success metric counts these). */
  async markCorrection(run: AgentRunEntity, session: AgentSessionEntity, text: string) {
    if (!FOLLOW_UP_RE.test(text)) {
      return;
    }
    const previous = await this.runs.findOne({
      where: { sessionId: session.id, id: Not(run.id) },
      order: { queuedAt: 'DESC' },
      select: { id: true, finishedAt: true },
    });
    if (previous?.finishedAt && Date.now() - previous.finishedAt.getTime() < CORRECTION_WINDOW_MS) {
      await this.runs.update(previous.id, { correctedAt: new Date() });
      this.logger.log(`agent.correction runId=${previous.id} by=${run.id}`);
    }
  }

  async recordLane(
    run: AgentRunEntity,
    lane: Lane,
    source: LaneSource,
    model: string,
  ): Promise<void> {
    this.logger.log(`agent.lane runId=${run.id} lane=${lane} source=${source} model=${model}`);
    await this.runs.update(run.id, {
      lane,
      laneSource: source,
      model,
      promptVersion: promptVersionFor(lane),
    });
  }
}
