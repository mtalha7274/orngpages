import { BuilderChatPolicy } from '../../platform/builder-chat.policy';
import { withModelTier } from '../../ai/model-tier';
import { type CreditAction } from '@repo/shared/plans';
import {
  mergeProjectIntent,
  requirementLabel,
  UMBRELLA_REQUIREMENT_ID,
  capabilitiesNote,
  currencyForCountry,
  intentBlock,
  alternativeOptionId,
  effectiveKind,
  isGoAheadWithout,
  isImplementationFollowUp,
  isSampleMode,
  projectIntent,
  type RequirementResult,
  asksForStore,
  activeRequirements,
  APP_SCHEMA_PATH,
  featureBuildNote,
  type ResolvedFeature,
} from '@repo/shared/app';
import { type AgentUIMessage, BACKEND_ANSWERED_OPTION } from '@repo/shared/agent';
import { backendModeOf } from '@repo/shared/backend';
import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { createUIMessageStream, readUIMessageStream, type UIMessageChunk } from 'ai';
import { Repository } from 'typeorm';
import type { QueryDeepPartialEntity } from 'typeorm/query-builder/QueryPartialEntity';
import { uuidv7 } from 'uuidv7';
import { FeatureIntentService } from '../../apps/feature-intent.service';
import { ProjectCapabilitiesService } from '../../apps/capabilities/project-capabilities.service';
import { AiUsageService } from '../../ai/ai-usage.service';
import { ModelFactory } from '../../ai/model.factory';
import { HostPins } from '../../ai/host-pins';
import type { LlmError } from '../../ai/types';
import { structureProblems } from '../../code/tools/code.tools';
import {
  draftErrorFor,
  draftFor,
  dropDraft,
  editedPaths,
  keepDraft,
} from '../../code/tools/edit-drafts';
import {
  asksForSupabase,
  needsBackend,
  needsPayments,
  requestBehind,
  resumesBackend,
} from './backend-needs';
import { NO_BACKEND_NOTE } from '../prompts/backend-text';
import { greetingReply, greetsOnly } from './greeting';
import { attachedFilesBlock, attachedFilesForWords } from '../attachments/attached-files';
import { TextAttachmentsService } from '../attachments/text-attachments.service';
import { extractLinks } from '../../chat/links/link-reader';
import type { AgentTool } from '../../chat/tools/agent-tool.interface';
import { isOwnSiteCandidate, OWN_SITE_RE } from '../../chat/tools/import-site.tool';
import { agreesToCost, BACKEND_COST_NO } from '../../chat/tools/shared/backend-cost';
import { toToolMessageContent, wrapUntrusted } from '../../chat/tools/tool-executor';
import { ToolRegistry } from '../../chat/tools/tool-registry.service';
import { appEnv } from '../../config/app-config.module';
import { AppConfigService } from '../../config/app-config.service';
import {
  AgentRunEntity,
  AgentSessionEntity,
  ProjectEntity,
  type RunRequestItem,
} from '../../database/entities';
import { captureException } from '../../observability/sentry';
import { CodeStoreService } from '../../code/code-store.service';
import { MessageStore } from '../messages/message-store';
import { RunAbortService } from '../runs/run-abort.service';
import { RunHolds } from '../runs/run-holds';
import { RunService } from '../runs/run.service';
import { SteerInbox, type SteerItem } from '../runs/steer-inbox';
import { SessionTitleService } from '../sessions/session-title.service';
import { RunEventLog } from '../stream/run-event-log';
import {
  type AgentWriter,
  emptyRunToolState,
  executeAgentTool,
  NEW_PAGES_NEED_BUILD,
  planData,
  refillBudget,
  type ToolRunEnv,
  withinCostBudget,
} from '../tools/ai-sdk-adapter';
import { hasExplicitPublishIntent } from '../tools/approval-policy';
import { codeLockedCard } from '../tools/locked-refusals';
import {
  isChangeRequest,
  failedAfterChangesText,
  friendlyError,
  handOffNote,
  interruptedText,
  requestListNote,
} from './guardrails';
import {
  asksForFeature,
  asksForNewPageOrSection,
  LANES,
  LOOK_REQUEST_RE,
  type Lane,
  buildAction,
  type LaneSource,
  type RouteRequest,
  wantsPlan,
} from './lanes';
import {
  PLANNED_SUMMARY_REQUEST,
  plannedPartialSummaryRequest,
  plannedStepsNote,
  plannerBriefNote,
  ownerFactsForm,
  plannerFollowUp,
  projectOutline,
} from './planner';
import {
  FIRST_BUILD_RESUME_NOTE,
  carriedDraftNote,
  changeNotes,
  checkIdOf,
  firstBuildNotes,
  pickDirections,
  planItems,
  questionsIntro,
  type PlannedBuild,
} from './stages/plan';
import { featureOutcome } from './stages/requirements';
import { settledReply, textOf, type LanePass, type RunOutcome, writeText } from './stages/shared';
import { canContinue } from './stages/shared';
import { ProjectAccess } from '../../edition/ports';
import type { ProjectRight } from '@repo/shared';
import { COST_DECLINED_TEXT, RunBackend, supabaseNote } from './stages/backend';
import { BackendChooser } from './stages/backend-choice';
import { RunRouting } from './stages/route';
import { RunCharging } from './stages/charge';
import { RunPlanning, setPlanStatus } from './stages/plan';
import { RunRequirements } from './stages/requirements';
import { RunContext } from './stages/context';
import { RunStreamer } from './stages/stream';
import { RunChecks } from './stages/checks';
import {
  claimsDone,
  firstBuildMessage,
  lastOpenItems,
  notDoneTitles,
  openTitles,
  RunFinish,
  TEST_DATA_STEP_RE,
  unsavedTitle,
} from './stages/finish';
import { RunAppSeed } from './stages/app-seed';
import { answerCard } from './stages/approved-action';
import { type MakeRealOutcome, RunMakeReal } from './stages/make-real';
import { RunSampleMode, startsOnSampleData } from './stages/sample-mode';
import { RunStoreSetup, storeWanted } from './stages/store-setup';
import { RunSettling } from './stages/settle';
import { closingLines, outcomeLabel } from './stages/summary';
import { type LaneTurn, type LoopOut, RunBuildLoop } from './stages/build-loop';
import { projectKind, usesAppData } from '../prompts/fragments';
import {
  buildKindOf,
  currentBuildStatus,
  duringBuildPhase,
  addWriteAttempts,
  maxWriteAttempts,
  setWriteAttempts,
  startBuildStatus,
  writeBuildStatus,
} from './build-status';
import { promptVersionFor } from '../prompts/system-prompt';
import {
  continueOptions,
  firstBuildStatusLine,
  isNothingShowing,
  resumesFirstBuild,
  statusAnswer,
  tryItLine,
  MAKE_REAL_PUBLISH_ID,
  wantsMakeReal,
  heldScreensText,
  unsavedFirstBuildText,
} from './status-answers';
import { pendingItems } from './stages/shared';
import { RunDesignPack } from './stages/design-pack';
import { CloneStage } from '../../edition/ports';
import { STORE_ADDED_SUMMARY } from '../../apps/store/store-contract';
import { agentRunSeconds } from '../../observability/metrics';

const HEARTBEAT_MS = 20_000;
/** J11: how often a run looks for status questions to answer ("why is it taking so long"), at no model cost. */
const ASK_POLL_MS = 2_000;
const PERSIST_EVERY_MS = 1_500;
/** FOLLOW-THROUGH-PLAN T7.3: a resend after a silent first 20 s needs at least this much of the turn left. */
const RESEND_MIN_TIME_LEFT_MS = 30_000;

/** Writes a complete text part in one go (fallbacks, corrections, interruption notes). */

/**
 * A5.4–A5.8: executes one agent run in the worker. Builds context (compacting first when the chat is long),
 * streams a multi-step tool loop through Grok, and writes every UI chunk to the run's Redis event log
 * while persisting the assistant message as it grows. The run's outcome hands the project to the next
 * queued run.
 */
@Injectable()
export class AgentRunner {
  private readonly logger = new Logger(AgentRunner.name);

  constructor(
    @InjectRepository(AgentRunEntity) private readonly runs: Repository<AgentRunEntity>,
    @InjectRepository(AgentSessionEntity)
    private readonly sessionsRepo: Repository<AgentSessionEntity>,
    @InjectRepository(ProjectEntity) private readonly projects: Repository<ProjectEntity>,
    private readonly runService: RunService,
    private readonly messages: MessageStore,
    private readonly titles: SessionTitleService,
    private readonly log: RunEventLog,
    private readonly steer: SteerInbox,
    private readonly abortService: RunAbortService,
    private readonly registry: ToolRegistry,
    private readonly models: ModelFactory,
    private readonly usage: AiUsageService,
    private readonly config: AppConfigService,
    private readonly code: CodeStoreService,
    private readonly intent: FeatureIntentService,
    private readonly capabilities: ProjectCapabilitiesService,
    private readonly routing: RunRouting,
    private readonly charging: RunCharging,
    private readonly planning: RunPlanning,
    private readonly requirements: RunRequirements,
    private readonly backends: BackendChooser,
    private readonly backendStage: RunBackend,
    private readonly context: RunContext,
    private readonly streamer: RunStreamer,
    private readonly checks: RunChecks,
    private readonly finisher: RunFinish,
    private readonly storeSetup: RunStoreSetup,
    private readonly appSeed: RunAppSeed,
    private readonly sampleMode: RunSampleMode,
    private readonly makeReal: RunMakeReal,
    private readonly settling: RunSettling,
    private readonly buildLoop: RunBuildLoop,
    private readonly designPack: RunDesignPack,
    private readonly textAttachments: TextAttachmentsService,
    private readonly cloneStage: CloneStage,
    private readonly chatPolicy: BuilderChatPolicy,
    private readonly access: ProjectAccess,
    private readonly holds: RunHolds,
  ) {}

  async run(runId: string): Promise<void> {
    const run = await this.runs.findOne({ where: { id: runId } });
    if (!run || run.status !== 'RUNNING') {
      return; // Stale job: the run was cancelled, finished or reaped before the worker picked it up.
    }
    const [project, session] = await Promise.all([
      this.projects.findOneOrFail({ where: { id: run.projectId } }),
      this.sessionsRepo.findOneOrFail({ where: { id: run.sessionId } }),
    ]);
    // From here the watchdog counts heartbeats. Not affected: it was stopped or cancelled just before.
    const taken = await this.runs.update(
      { id: run.id, status: 'RUNNING' },
      { heartbeatAt: new Date() },
    );
    if (!taken.affected) {
      return;
    }
    this.logger.log(`agent.run.started runId=${run.id} projectId=${project.id}`);
    // TEAMS-PLAN TM1.3: a member's run works with that member's rights, read now; a member removed (or whose chat
    // right went) since sending stops here (TM0.10).
    const rights = await this.actorRights(run, project);
    if (rights === 'gone') {
      await this.log.append(run.id, { type: 'finish' }).catch(() => undefined);
      await this.runService.finish(run, 'ABORTED');
      return;
    }
    const controller = await this.abortService.register(run.id);
    await this.steer.open(run.id);
    const heartbeat = setInterval(() => {
      void this.runs.update(run.id, { heartbeatAt: new Date() }).catch(() => undefined);
    }, HEARTBEAT_MS);

    let outcome: RunOutcome;
    try {
      // AI-SETTINGS-PLAN AM2: every model call in this turn runs on the tier the owner picked.
      outcome = controller.signal.aborted
        ? await this.stoppedBeforeStart(run)
        : await withModelTier(run.modelTier, () =>
            this.execute(run, project, session, controller, rights),
          );
    } catch (error) {
      captureException(error);
      this.logger.error(
        `agent.run.crashed runId=${run.id} ${error instanceof Error ? (error.stack ?? error.message) : String(error)}`,
      );
      outcome = {
        status: 'FAILED',
        error: { code: 'UNKNOWN', message: 'Something went wrong on our end.', retryable: true },
      };
      await this.log
        .append(run.id, { type: 'error', errorText: friendlyError('UNKNOWN') })
        .then(() => this.log.append(run.id, { type: 'finish' }))
        .catch(() => undefined);
    } finally {
      clearInterval(heartbeat);
      await this.abortService.unregister(run.id);
    }

    const leftovers = await this.steer.close(run.id);
    await this.runService.finish(run, outcome.status, outcome.error);
    if (outcome.status === 'FAILED') {
      // A turn that crashed never settled its hold. One that did is left alone.
      await this.holds
        .release(run.id)
        .catch((error: unknown) =>
          this.logger.error(`agent.hold.release_failed runId=${run.id} ${String(error)}`),
        );
    }
    agentRunSeconds.observe(
      { status: outcome.status },
      (Date.now() - run.queuedAt.getTime()) / 1000,
    );
    if (leftovers.length > 0) {
      await this.startFromLeftovers(project, run, leftovers);
    }
    if (outcome.status === 'COMPLETED') {
      await this.titles.maybeTitle(session, run.id).catch((error: unknown) => {
        this.logger.warn(`agent.title_failed sessionId=${session.id} ${String(error)}`);
      });
      await this.context.compactBetweenTurns(session).catch((error: unknown) => {
        this.logger.warn(
          `agent.compaction.request_failed sessionId=${session.id} ${String(error)}`,
        );
      });
    }
  }

  /** Stopped while it waited for a worker: no model call, nothing held or charged. */
  private async stoppedBeforeStart(run: AgentRunEntity): Promise<RunOutcome> {
    await this.log.append(run.id, { type: 'finish' });
    return { status: 'ABORTED', error: null };
  }

  /** Messages steered in after the run's last step: nothing lost, they become the next run. */
  async startFromLeftovers(
    project: ProjectEntity,
    run: AgentRunEntity,
    leftovers: SteerItem[],
  ): Promise<void> {
    // MCP-FIRST-PLAN MF1.6: the chat was switched off while this run worked; what came in meanwhile isn't run.
    if (!(await this.chatPolicy.enabledForUserId(project.userId))) {
      for (const item of leftovers) {
        // eslint-disable-next-line no-await-in-loop -- a handful at most
        await this.messages.patchMetadata(item.messageId, { status: 'cancelled' });
      }
      return;
    }
    const last = leftovers[leftovers.length - 1]!;
    const next = await this.runService.createRun({
      project,
      sessionId: run.sessionId,
      triggerMessageId: last.messageId,
      idempotencyKey: null,
      clientTimezone: run.clientTimezone,
      pendingApproval: null,
      impersonationId: run.impersonationId,
      // AM2: messages sent during a Capable turn carry on on Capable.
      modelTier: run.modelTier,
      actorUserId: run.actorUserId,
    });
    for (const item of leftovers) {
      // eslint-disable-next-line no-await-in-loop -- a handful at most
      await this.messages.patchMetadata(item.messageId, {
        runId: next.id,
        status: next.status === 'QUEUED' ? 'queued' : 'complete',
      });
    }
  }

  /** The rights of whoever started the run: undefined for the owner (everything), 'gone' once they lost the chat. */
  private async actorRights(
    run: AgentRunEntity,
    project: ProjectEntity,
  ): Promise<ReadonlySet<ProjectRight> | undefined | 'gone'> {
    if (!run.actorUserId || run.actorUserId === project.userId) {
      return undefined;
    }
    const grant = await this.access.grant(run.actorUserId, project.id);
    return grant?.rights.has('chat') ? grant.rights : 'gone';
  }

  private async execute(
    run: AgentRunEntity,
    project: ProjectEntity,
    session: AgentSessionEntity,
    controller: AbortController,
    rights: ReadonlySet<ProjectRight> | undefined,
  ): Promise<RunOutcome> {
    const aiConfig = this.config.get('ai');
    const history = await this.messages.listForSession(session.id);
    const trigger =
      history.find((message) => message.id === run.triggerMessageId && message.role === 'user') ??
      null;
    const triggerText = textOf(trigger);
    const keepRequirements = trigger?.metadata?.optionId === 'app-keep-request';
    const implementationFollowUp =
      Boolean(project.intakeAnswers.intent) && isImplementationFollowUp(triggerText);
    const capabilityStatusQuestion =
      Boolean(project.intakeAnswers.intent?.keptRequirementsFor) &&
      /\b(?:are you building|are you working|have you started|build status|building status|build progress)\b/i.test(
        triggerText,
      );
    // PLAN-MODE-PLAN PM3: the owner answering the planner's questions. Their request is the message the questions
    // were about; the answer goes back to the planner, in the build lane.
    const followUp = plannerFollowUp(history, trigger?.id ?? null);
    // CHAT-ATTACHMENTS-PLAN FA5.6: the text files of the message the plan is for (the request itself when the owner is
    // answering the planner's questions). The turn's own context reads the trigger's files itself (FA5.1).
    // EB9.4: once their Supabase is there, the request is what they asked before it had to come first.
    const planSource = requestBehind(
      history,
      followUp ? followUp.requestId : (trigger?.id ?? null),
    );
    const backendResumed = resumesBackend(trigger);
    const planFiles =
      planSource && (planSource.metadata?.textFiles ?? []).length > 0
        ? await this.textAttachments.forMessage(planSource.id)
        : [];
    const requestText =
      (followUp || backendResumed ? textOf(planSource) : '') ||
      (keepRequirements && project.intakeAnswers.intent
        ? project.intakeAnswers.intent.requests.join('\n\n') ||
          project.intakeAnswers.intent.originalRequest
        : triggerText);

    // AI-COST-PLAN Q2: the lane decides the model, tools, prompt addendum, context and step limit.
    // PRODUCT-REVIEW §1: a new project's first message goes straight to its first build (there's no intake lane).
    const newProject = !project.intakeCompletedAt;
    // BUILDER-ENHANCEMENTS J11: "nothing is showing" right after a first build that saved nothing is answered by code
    // (what happened, what's left, Continue), with no planner and no model call. The dating app's "Nothing is showing"
    // planned and wrote the whole app again ($0.225).
    const unsavedAsk =
      !newProject &&
      !project.firstBuildCompletedAt &&
      !trigger?.metadata?.optionId &&
      history.some((message) => message.role === 'assistant') &&
      isNothingShowing(triggerText) &&
      (await this.charging.siteNeverBuilt(project.id));
    // BUILDER-ENHANCEMENTS K3: "Make it real" on an app built on sample data (asked in the chat, picked under the first
    // build, or "Set up and publish" in the Publish flow) is done by code, with no planner; a model call only when a
    // screen's check has to move to the server.
    const makeRealAsk =
      !newProject &&
      Boolean(project.firstBuildCompletedAt) &&
      wantsMakeReal(triggerText, trigger?.metadata?.optionId) &&
      isSampleMode(await this.code.readFiles(project.id));
    // EB9.4: "Not now" to what Supabase bills needs no model either.
    const costDeclined = trigger?.metadata?.optionId === BACKEND_COST_NO;
    const routed =
      unsavedAsk || makeRealAsk || costDeclined
        ? {
            lane: 'quick' as Lane,
            question: true,
            source: 'rules' as LaneSource,
            requests: [] as RouteRequest[],
            carryOver: [] as RunRequestItem[],
          }
        : followUp ||
            keepRequirements ||
            implementationFollowUp ||
            newProject ||
            backendResumed ||
            trigger?.metadata?.optionId === BACKEND_ANSWERED_OPTION ||
            (asksForSupabase(triggerText) && (await this.backends.possible(project)))
          ? {
              lane: 'build' as Lane,
              question: false,
              source: (newProject ? 'default' : 'rules') as LaneSource,
              requests: [] as RouteRequest[],
              carryOver: [] as RunRequestItem[],
            }
          : await this.routing.pickLane(run, session, trigger, triggerText);
    let { lane, source } = routed;
    /** A question in the chat lane: answered rather than nudged into an edit, and billed as a question. */
    const asking = () => lane === 'quick' && routed.question;
    if (
      project.intakeCompletedAt &&
      lane === 'quick' &&
      !unsavedAsk &&
      !makeRealAsk &&
      !costDeclined &&
      projectIntent(triggerText).kind !== 'website'
    ) {
      lane = 'build';
      source = 'rules';
    }
    // APP-INTENT-PLAN AD10: a saved details form only needs its values put on the page: a quick edit.
    if (trigger?.metadata?.details && project.intakeCompletedAt && lane !== 'build') {
      lane = 'quick';
      source = 'rules';
    }
    await this.routing.markCorrection(run, session, triggerText).catch((error: unknown) => {
      this.logger.warn(`agent.correction_failed runId=${run.id} ${String(error)}`);
    });
    // LAUNCH-FIXES-PLAN L2.1: until the first build has finished, an edit request finishes the whole site in the
    // build lane (a question is still just answered).
    const firstBuildPending = Boolean(project.intakeCompletedAt) && !project.firstBuildCompletedAt;
    if (firstBuildPending && !asking()) {
      if (lane !== 'build') {
        this.logger.log(`agent.lane.first_build runId=${run.id} from=${lane}`);
      }
      lane = 'build';
      source = 'rules';
    }
    let requests = 0;
    const onRequest = () => {
      requests += 1;
    };
    // BUILDER-ENHANCEMENTS EN12: the run's calls stay on the host that served the last one, where its prompt is cached.
    const hosts = new HostPins();
    const state = emptyRunToolState();
    // FOLLOW-THROUGH-PLAN T7.3: a call that hears nothing for 20 s is resent once, if the turn can afford a resend.
    const canResend = () =>
      state.deadline - Date.now() > RESEND_MIN_TIME_LEFT_MS && withinCostBudget(state);
    // One text model serves every lane; a chat turn that carries images goes to the vision model, so the owner's
    // screenshots are still seen (the build lane gets their descriptions, as before).
    const hasImages = (trigger?.metadata?.attachmentAssetIds ?? []).length > 0;
    let resolved = this.models.create(
      LANES[lane].model === 'chat' && hasImages ? 'vision' : LANES[lane].model,
      { onRequest, canResend, hosts },
    );
    await this.routing.recordLane(run, lane, source, resolved.modelId);

    // PRICING-PLAN P2.1-P2.2: price the message and hold its credits before any model call. Short: nothing runs.
    const pointed = (trigger?.metadata?.sectionRefs ?? []).length > 0;
    const charge = await this.charging.startCharge(
      run,
      lane,
      asking(),
      requestText,
      pointed,
      firstBuildPending,
    );

    this.charging.applyBudget(run, charge, state);
    // FOLLOW-THROUGH-PLAN T2.1: a message with several requests (or what the last turn left undone) becomes the
    // turn's checklist, checked before the turn ends. Not for questions: answers aren't ticked off. PROTOTYPE-QUALITY-PLAN
    // PQ1.10: nor for a details form's answers, which code saved already: the Lahore Bakery's three saved answers
    // became three unticked items and the reply said "Not done yet" for all of them.
    const detailsAnswer = trigger?.role === 'user' && Boolean(trigger.metadata?.details);
    const requestItems: RunRequestItem[] =
      !asking() && !detailsAnswer
        ? routed.carryOver.length > 0
          ? routed.carryOver.map(({ id, title, lane: itemLane }) => ({
              id,
              title,
              lane: itemLane,
              status: 'pending' as const,
            }))
          : routed.requests.length >= 2
            ? routed.requests.map((request, index) => ({
                id: `r${index + 1}`,
                title: request.title,
                lane: request.lane,
                status: 'pending' as const,
              }))
            : []
        : [];
    if (requestItems.length > 0) {
      state.requestList = true;
      state.plan = requestItems.map(({ id, title, status }) => ({ id, title, status }));
      state.requestLanes = new Map(requestItems.map((item) => [item.id, item.lane]));
    }
    state.needsBuildTools =
      asksForNewPageOrSection(triggerText) ||
      asksForStore(triggerText) ||
      requestItems.some((item) => item.lane === 'build');
    /** APP-INTENT-PLAN AD3: the features this turn acts on, decided for this account (set when the build lane starts). */
    let features: ResolvedFeature[] = [];
    /** EB9.4: a shop that takes payments on their Supabase is built there, not as an order request form. */
    let paysThere = false;
    const featuresNow = async (firstBuild: boolean) =>
      (await this.requirements.featuresFor(project, triggerText, firstBuild)).filter(
        ({ feature }) => !(paysThere && feature === 'store'),
      );
    const addFeatureNote = async (firstBuild: boolean, notes: string[]) => {
      features = await featuresNow(firstBuild);
      const note = featureBuildNote(features, firstBuild);
      if (note) {
        notes.push(note);
      }
    };
    const toolList = this.registry.list();
    const startedAt = (run.startedAt ?? new Date()).toISOString();
    let latest: AgentUIMessage = {
      id: run.id,
      role: 'assistant',
      parts: [],
      metadata: {
        createdAt: startedAt,
        runId: run.id,
        status: 'streaming',
        sectionRefs: [],
        attachmentAssetIds: [],
        textFiles: [],
        optionId: null,
        model: resolved.modelId,
      },
    };
    let failure: LlmError | null = null;
    let finalText = '';
    let requirementResults: RequirementResult[] = [];
    /** The first build's plan (fresh from the planner or carried over), kept for the next run if this one ends early. */
    let firstBuildPlan: PlannedBuild | null = null;

    /** BUILDER-ENHANCEMENTS J11: the reply's writer while it's open, for status questions answered from the run's state. */
    let replyWriter: AgentWriter | null = null;
    const answerAsks = async (): Promise<void> => {
      const writer = replyWriter;
      if (!writer) {
        return;
      }
      const asks = await this.steer.drainAsks(run.id).catch(() => []);
      for (const item of asks) {
        // The owner's question joins the reply where it was answered (like a steered message), then code's answer.
        writer.write({
          type: 'data-steer',
          id: item.messageId,
          data: { messageId: item.messageId, text: item.text },
        });
        writeText(
          writer,
          statusAnswer({
            status: currentBuildStatus(state),
            startedAt: run.startedAt ?? run.queuedAt,
            now: Date.now(),
            left: openTitles(state),
          }),
        );
        this.logger.log(`agent.status_answer runId=${run.id} messageId=${item.messageId}`);
      }
    };
    /** EB9.1: whose project, who asked and what stops it, the same for every tool this run calls. `user` is whose
     * project it is (and who pays); `actorUserId` is who asked. */
    const caller = {
      user: { id: project.userId, email: '' },
      rights,
      actorUserId: run.actorUserId ?? project.userId,
      impersonated: run.impersonationId !== null,
      signal: controller.signal,
      project,
      runId: run.id,
      sessionId: session.id,
      clientTimezone: run.clientTimezone,
      explicitPublishIntent: false,
    };
    const executeReply = async ({ writer }: { writer: AgentWriter }): Promise<void> => {
      if (!charge.ok) {
        const answered = await answerCard(run.pendingApproval, toolList, {
          context: { ...caller, sectionRefs: [] },
          writer,
          state,
          assistantMessageId: run.id,
          explicitPublishIntent: false,
          liveUrl: project.customDomain,
          preApproved: new Set(),
          onMutation: (change) => this.settling.afterMutation(project, change.changeSetId),
        });
        if (answered) writeText(writer, answered.text);
        if (answered?.approved !== false) {
          await this.charging.writeOutOfCredits(writer, run, charge);
        }
        return;
      }
      this.charging.writeCredits(writer, run, charge);
      if (makeRealAsk) {
        const publishing = trigger?.metadata?.optionId === MAKE_REAL_PUBLISH_ID;
        const outcome = await this.makeReal.run({
          run,
          project,
          state,
          signal: controller.signal,
          hosts,
          publishing,
        });
        writeText(writer, outcome.text);
        if (outcome.ok && publishing && !controller.signal.aborted) {
          await this.makeReal.publish(run, project, writer, rights);
        }
        // Nothing set up is on us, unless the owner stopped it.
        const settleAs = outcome.ok || controller.signal.aborted ? 'done' : 'failed';
        await this.charging.settleCharge(run, charge, settleAs);
        this.charging.writeCredits(writer, run, charge);
        return;
      }
      if (unsavedAsk) {
        writeText(
          writer,
          unsavedFirstBuildText(buildKindOf(projectKind(project)), lastOpenItems(history)),
        );
        writer.write({
          type: 'data-options',
          id: `options-continue-${run.id}`,
          data: continueOptions(),
        });
        await this.charging.settleCharge(run, charge, 'done');
        this.charging.writeCredits(writer, run, charge);
        return;
      }
      if (costDeclined) {
        writeText(writer, COST_DECLINED_TEXT);
        await this.charging.settleCharge(run, charge, 'done');
        this.charging.writeCredits(writer, run, charge);
        return;
      }
      if (newProject) {
        // R6.1: a new project's chat that opens with only "hi" gets a warm, fixed reply: no model call, no credits.
        if (greetsOnly(triggerText, trigger?.metadata)) {
          writeText(writer, greetingReply(await this.requirements.ownerFirstName(project), run.id));
          await this.charging.settleCharge(run, charge, 'done');
          this.charging.writeCredits(writer, run, charge);
          return;
        }
        // PRODUCT-REVIEW §1: one small call names the project and lists what it must do; the planner and the
        // build follow in this same turn. (It used to be the intake lane's call to `start_building`.)
        const ownerText =
          history
            .filter((message) => message.role === 'user')
            .slice(-6)
            .map((message) => textOf(message))
            .join('\n')
            .trim() || triggerText;
        // FA5.6: a first message that is a brief file (or comes with one) names and scopes the project from it.
        const filesText = attachedFilesForWords(planFiles);
        await this.requirements.startProject(
          run,
          session,
          project,
          [ownerText, filesText].filter(Boolean).join('\n\n'),
          state,
          controller.signal,
          onRequest,
        );
        writer.write({ type: 'data-intake-complete', data: { done: true }, transient: true });
      }
      const selected = trigger?.metadata?.optionId;
      const previous = history.findLast((m) => m.role === 'assistant');
      const offered = (id: string | null | undefined) =>
        Boolean(
          id &&
          previous?.parts.some(
            (p) => p.type === 'data-options' && p.data.options.some((o) => o.id === id),
          ),
        );
      if (asksForSupabase(triggerText) && (await this.backends.possible(project))) {
        await this.backends.takeBack(project);
      }
      const intentNow = project.intakeAnswers.intent;
      // EB9.4: "Build the rest now" while their Supabase is what it waits for: without the parts that need it.
      const without =
        !selected &&
        isGoAheadWithout(triggerText) &&
        (await this.backends.choose(project).then((now) => now.tools && !now.connected));
      // The option, or the same go-ahead typed ("Build the rest now", as the kept-request reply tells them to).
      const approveAlternative = Boolean(
        intentNow &&
        (without ||
          (selected === alternativeOptionId(intentNow) && offered(selected)) ||
          (!selected &&
            isGoAheadWithout(triggerText) &&
            (intentNow.keptRequirementsFor || offered(alternativeOptionId(intentNow))))),
      );
      // CLEAN-APPS-PLAN CL4.1: the requirements that existed before this turn. A later turn answers (checks, tests,
      // reports as untested) only for what its own message added. A first build, and a turn that resumes the
      // original request (requirements kept until their capabilities came, "continue building", answers to the
      // planner's questions), answer for everything asked (null).
      const earlierRequirements =
        newProject ||
        firstBuildPending ||
        keepRequirements ||
        implementationFollowUp ||
        followUp ||
        backendResumed
          ? null
          : new Set((project.intakeAnswers.intent?.requirements ?? []).map((r) => r.id));
      // BUILDER-ENHANCEMENTS EN15: only a message with feature words (a store, bookings, sign-in, a database…) is
      // assessed: a colour or wording edit doesn't pay for the utility call. Steered messages go through here too.
      const assessRequest = async (request: string) => {
        if (!asksForFeature(request)) return;
        const candidate = mergeProjectIntent(project.intakeAnswers.intent, request);
        if ((await this.backends.blocked(project, candidate, { request })).missing.length) return;
        await this.requirements.assessRequest(
          run,
          session,
          project,
          request,
          state,
          controller.signal,
          onRequest,
        );
      };
      if (
        !newProject &&
        (!asking() || isChangeRequest(triggerText)) &&
        !approveAlternative &&
        !selected
      )
        await assessRequest(requestText);
      // An app's message goes to the build lane when it asks for new behavior. A data or wording change stays in
      // the chat lane, which has the app tools for it (PLAN-MODE-PLAN PM4): "Add 5 users in the preview" ran as a
      // build (2026-10-17).
      const newBehavior = (project.intakeAnswers.intent?.requirements ?? []).some(
        (r) => !earlierRequirements?.has(r.id) && r.capabilities.some((c) => c !== 'pages'),
      );
      if (
        lane === 'quick' &&
        project.intakeAnswers.intent &&
        project.intakeAnswers.intent.kind !== 'website' &&
        !approveAlternative &&
        (earlierRequirements === null || newBehavior)
      ) {
        lane = 'build';
        source = 'rules';
        resolved = this.models.create('build', { onRequest, canResend, hosts });
        await this.routing.recordLane(run, lane, source, resolved.modelId);
        await this.charging.reprice(
          run,
          charge,
          charge.firstBuild ? 'build' : buildAction({ text: requestText, pointed }),
        );
        this.charging.applyBudget(run, charge, state);
      }
      if (
        (!asking() || isChangeRequest(triggerText) || capabilityStatusQuestion) &&
        (await this.requirements.guardRequestedBehavior(
          project,
          keepRequirements || backendResumed ? '' : requestText,
          state,
          writer,
          approveAlternative,
          keepRequirements,
          without,
        ))
      ) {
        const available = await this.intent.availableCapabilities(project.userId, project);
        requirementResults = (project.intakeAnswers.intent?.requirements ?? []).map((r) => ({
          id: r.id,
          status:
            !r.capabilities.length || r.capabilities.some((c) => !available.includes(c))
              ? ('unsupported' as const)
              : ('incomplete' as const),
          codeVersionId: project.codeVersionId,
          evidence: [],
          capabilities: {
            requested: r.capabilities,
            supported: r.capabilities.filter((c) => available.includes(c)),
            implemented: [],
            verified: [],
          },
        }));
        await this.charging.settleCharge(run, charge, 'done');
        this.charging.writeCredits(writer, run, charge);
        return;
      }
      let firstChangeSeen = false;
      const env: ToolRunEnv = {
        context: {
          ...caller,
          agreedToCost: agreesToCost(trigger, previous),
          sectionRefs: trigger?.metadata?.sectionRefs ?? [],
          earlierRequirements: earlierRequirements ?? undefined,
        },
        writer,
        state,
        assistantMessageId: run.id,
        explicitPublishIntent: hasExplicitPublishIntent([triggerText]),
        liveUrl: project.customDomain,
        preApproved: new Set(),
        assessRequest,
        onMutation: (change) => {
          // CHAT-BUILDER-PLAN Y1.4: time to first visible change.
          if (!firstChangeSeen) {
            firstChangeSeen = true;
            void this.runs
              .update({ id: run.id }, { firstChangeAt: new Date() })
              .catch((error: unknown) =>
                this.logger.warn(`agent.first_change_failed runId=${run.id} ${String(error)}`),
              );
          }
          return this.settling.afterMutation(project, change.changeSetId);
        },
      };
      // BUILDER-ENHANCEMENTS J9: the run's phases in code's words, for the chat's live line and the building canvas.
      startBuildStatus(state, {
        kind: buildKindOf(projectKind(project)),
        firstBuild: !project.firstBuildCompletedAt,
        startedAt: run.startedAt,
      });
      // CLONE-IMPORT-PLAN CN2/CN7: a project started from the clone page is copied by code (the pages' markup and the
      // site's own CSS) and that copy is the first build: no model call, no credits. The AI fix passes made it worse
      // (Agency, 2026-11-17: stock photos, new copy and an overlay over a 99% copy, for 3.1 credits).
      const clone =
        lane === 'build' ? await this.cloneStage.prepare({ run, project, writer }) : null;
      if (clone) {
        if (clone.kind === 'copied') {
          project.firstBuildCompletedAt = new Date();
          await this.projects.update(project.id, {
            firstBuildCompletedAt: project.firstBuildCompletedAt,
          });
        }
        finalText = clone.text;
        writeText(writer, clone.text);
        await this.charging.settleCharge(run, charge, 'done');
        this.charging.writeCredits(writer, run, charge);
        return;
      }
      // EB9.4: where the project's sign-in, data and server work live, and their Supabase made before anything is built
      // on it.
      const backend = await this.backends.choose(project, undefined, requestText);
      const needsNow = (
        project.intakeAnswers.intent ? activeRequirements(project.intakeAnswers.intent) : []
      ).filter((r) => needsBackend(r) && !earlierRequirements?.has(r.id));
      if (
        lane === 'build' &&
        backend.tools &&
        (needsNow.length > 0 || asksForSupabase(requestText)) &&
        !(await this.backendStage.prepare({
          runId: run.id,
          env,
          writer,
          tools: toolList,
          needs: needsNow,
        }))
      ) {
        await this.charging.settleCharge(run, charge, 'done');
        this.charging.writeCredits(writer, run, charge);
        return;
      }
      const onSupabase = backend.kind === 'supabase';
      paysThere =
        backend.tools &&
        Boolean(
          project.intakeAnswers.intent &&
          activeRequirements(project.intakeAnswers.intent).some(needsPayments),
        );
      const notes = await this.prelude(run, trigger, triggerText, toolList, env);
      const runtimeEnabled = this.config.get('core').INTERACTIVE_APPS_ENABLED;
      notes.push(runtimeEnabled ? 'Interactive apps enabled.' : 'Interactive apps disabled.');
      // An app tests its own journeys with verify_project, so its plan's last step is the model's, not the runner's
      // page check: told that step was "done for you afterwards", the dating-app build (2026-10-16) never tested.
      const testsApp = () =>
        runtimeEnabled &&
        // The test members and their records are our own backend's.
        !onSupabase &&
        Boolean(project.intakeAnswers.intent && project.intakeAnswers.intent.kind !== 'website');
      // BUILDER-ENHANCEMENTS EN15: the app tools, the capabilities note and the backend reference only for a project
      // with data or asking for it.
      const filesNow = await this.code.readFiles(project.id);
      const appTools = usesAppData(project, filesNow, triggerText);
      // EB9.4: with our own backend off, only lists the project already has are left of it.
      const ownData = backend.kind === 'built-in' || filesNow.has(APP_SCHEMA_PATH);
      // CAPABILITIES-PLAN CB3: what exists, what's on, and enable_capability for the rest.
      const capabilityNote = appTools
        ? capabilitiesNote(
            project.capabilities ?? [],
            await this.capabilities.available(project.userId, project),
          )
        : null;
      if (capabilityNote) {
        notes.push(capabilityNote);
      }
      if (backend.tools && backendModeOf(filesNow) === 'supabase') {
        notes.push(supabaseNote(backendResumed ? requestText : null));
      } else if (backend.kind === 'none' && appTools) {
        notes.push(NO_BACKEND_NOTE);
      }
      // An unfinished first build's draft and plan, from the run before (FirstBuildCarry).
      const carry =
        lane === 'build' && (charge.firstBuild || firstBuildPending)
          ? await this.planning.takeFirstBuildCarry(project)
          : null;
      if (carry && carry.draft.length > 0) {
        keepDraft(run.id, carry.draft, carry.draftError);
        notes.push(carriedDraftNote(editedPaths(carry.draft), carry.draftError));
      }
      // J11: Continue on an unsaved first build fixes its draft; it doesn't plan again (the planner read the refusal
      // and told the owner about "a data field mismatch").
      const resumingDraft =
        Boolean(carry && carry.draft.length > 0) &&
        resumesFirstBuild(triggerText, trigger?.metadata?.optionId);
      const neverBuilt =
        lane === 'build' && (charge.firstBuild || firstBuildPending)
          ? await this.charging.siteNeverBuilt(project.id)
          : false;
      // BUILDER-QUALITY-PLAN BQ4.4: a never-built first build starts from a design pack, written before the planner
      // so the plan, the build and the owner's preview all start from a designed site.
      // BQ9 (2026-10-18): a mixed project (a website with a quote inbox or table bookings) is seen as a website
      // first, so it gets a website look; an electrician got the dark app look.
      const ownerWords = [
        project.businessType,
        ...history.filter((message) => message.role === 'user').map((message) => textOf(message)),
      ].join('\n');
      // PROTOTYPE-QUALITY-PLAN PQ5.3: a store's home page has its own recipe (the products go in with the store).
      const lookRequest = {
        text: ownerWords,
        store:
          asksForStore(ownerWords) ||
          Boolean(
            project.intakeAnswers.intent?.requirements.some((item) =>
              item.capabilities.includes('store'),
            ),
          ),
      };
      const chosen = this.designPack.choose(
        pickDirections(Math.random, projectKind(project) === 'app'),
        ownerWords,
        lookRequest.store,
      );
      const directions = chosen.directions;
      let pack = neverBuilt ? await this.designPack.applied(project.id, lookRequest) : null;
      if (
        !pack &&
        chosen.pack &&
        neverBuilt &&
        !carry &&
        (await this.checks.stillStarter(project.id, await this.code.readFiles(project.id)))
      ) {
        pack = await this.designPack.apply(run, project, chosen.pack, lookRequest, onSupabase);
      }
      const plannerOn = aiConfig.AI_PLANNER && !aiConfig.AI_FAKE_MODEL;
      // PLAN-MODE-PLAN PM2: a big request on a built project (a store, a new kind of data, a redesign, several pieces
      // of build work) is planned first too, as a change on top of what's there.
      const planChange =
        plannerOn &&
        !neverBuilt &&
        lane === 'build' &&
        !firstBuildPending &&
        Boolean(project.firstBuildCompletedAt) &&
        (followUp !== null ||
          wantsPlan(
            { text: requestText, pointed },
            requestItems.filter((item) => item.lane === 'build').length,
          ));
      if (state.requestList && state.plan && !planChange) {
        // CHAT-BUILDER-PLAN Y5.1: the owner sees the list straight away, ticked off as the work lands.
        writer.write({ type: 'data-plan', id: 'plan', data: planData(state) });
        notes.push(requestListNote(state.plan));
      }
      // Capability resolution (and a new project's assessment) finishes before the planner starts, so its brief
      // cannot replace requirements that haven't been classified yet.
      const planWords = { latest: '', emit: null as ((text: string) => void) | null };
      let plannerBrief: Promise<PlannedBuild | null> | null = null;
      const startPlan = async (): Promise<PlannedBuild | null> => {
        if (carry?.planned) {
          // The owner's requirements haven't changed since it was planned: carry on with that plan, not a new one.
          plannerBrief ??= Promise.resolve(carry.planned);
          return plannerBrief;
        }
        if (!(neverBuilt || planChange) || !plannerOn || resumingDraft) return null;
        if (plannerBrief) return plannerBrief;
        // fix/store-intent: the planner reads the feature note the build gets (it's added to `notes` after the plan),
        // so the plan the owner reads never promises a cart or checkout that the order request form replaces.
        const firstBuild = charge.firstBuild || firstBuildPending;
        const planFeatures = await featuresNow(firstBuild);
        const featureNote = featureBuildNote(planFeatures, firstBuild);
        plannerBrief = this.planning.plan(
          run,
          {
            message: requestText,
            attachedFiles: attachedFilesBlock(planFiles),
            notes: [
              ...notes,
              ...(featureNote ? [featureNote] : []),
              // The planner has no context builder: the owner's requirements go in its notes.
              ...(project.intakeAnswers.intent
                ? [
                    intentBlock(
                      project.intakeAnswers.intent,
                      !runtimeEnabled ? 'off' : backend.kind === 'none' ? 'browser' : backend.kind,
                    ),
                  ]
                : []),
            ],
            directions,
            pack,
            answered: followUp?.answered ?? null,
            // EN11/EN15.D1: a new store gets its sample catalog from the planner; no payment question first.
            store:
              neverBuilt && storeWanted(planFeatures)
                ? { currency: currencyForCountry(project.intakeAnswers.country) ?? null }
                : null,
            project: planChange
              ? projectOutline(project.name, await this.code.readFiles(project.id))
              : null,
            // K1: an app that starts (or still runs) on sample data plans screens and sample rows, no backend steps.
            sample: neverBuilt
              ? startsOnSamples(planFeatures)
              : isSampleMode(await this.code.readFiles(project.id)),
            backend: backend.kind,
          },
          state,
          controller.signal,
          (text) => {
            planWords.latest = text;
            planWords.emit?.(text);
          },
        );
        return plannerBrief;
      };
      /** BD1.2: the owner sees the plan and its checklist before any code; the build then works through it. */
      let plannedBuild = false;
      /** PM3: the planner asked questions instead of planning; the turn ends on them, with nothing built. */
      let planAsked = false;
      const awaitPlan = async (): Promise<PlannedBuild | null> => {
        if (!carry?.planned && (!(neverBuilt || planChange) || !plannerOn || resumingDraft))
          return null;
        const pending = startPlan();
        // PM1: the plan block is the "Planning…" state, with the plan's words fading in as they're written; once
        // the steps are known the same block becomes the outline. The words are never a reply text of their own.
        const showDraft = (draft: string) => {
          state.planDraft = draft;
          writer.write({ type: 'data-plan', id: 'plan', data: { items: [], draft } });
        };
        writer.write({ type: 'data-plan', id: 'plan', data: { items: [] } });
        writeBuildStatus(writer, state, 'plan');
        planWords.emit = showDraft;
        if (planWords.latest) {
          showDraft(planWords.latest);
        }
        const planned = await pending;
        planWords.emit = null;
        if (planned && planned.questions.length > 0) {
          planAsked = true;
          state.presentedOptions = true;
          state.planDraft = null;
          state.switchToBuild = null;
          finalText = questionsIntro(planned.questions.length);
          writeText(writer, finalText);
          planned.questions.forEach((question, index) => {
            writer.write({
              type: 'data-options',
              id: `options-plan-${run.id}-${index}`,
              data: {
                ...question,
                allowFreeText: true,
                multiSelect: false,
                answeredOptionId: null,
                answeredOptionIds: [],
                planner: true,
              },
            });
          });
          return planned;
        }
        if (planned && planned.steps.length > 0) {
          state.planDraft = planned.plan ?? state.planDraft;
          state.requestList = true;
          // A carried plan keeps the steps that were finished; the rest start again from where the code is.
          state.plan = planItems(planned.steps);
          for (const item of state.plan) {
            if (
              carry?.planned === planned &&
              carry.plan?.some((done) => done.id === item.id && done.status === 'done')
            ) {
              item.status = 'done';
            }
          }
          if (charge.firstBuild || firstBuildPending) firstBuildPlan = planned;
          state.requestLanes = new Map(state.plan.map((item) => [item.id, 'build' as const]));
          writer.write({ type: 'data-plan', id: 'plan', data: planData(state) });
          plannedBuild = true;
        } else {
          // No plan came back: the planning block goes, and the request list it stood in for shows again.
          state.planDraft = null;
          writer.write({ type: 'data-plan', id: 'plan', data: planData(state) });
          if (state.requestList && state.plan && state.plan.length > 0) {
            notes.push(requestListNote(state.plan));
          }
        }
        return planned;
      };
      // K1: an app starts on sample data only where our own backend makes it real afterwards.
      const startsOnSamples = (found: readonly ResolvedFeature[]) =>
        backend.kind === 'built-in' &&
        startsOnSampleData(projectKind(project), found, runtimeEnabled);
      /** BUILDER-ENHANCEMENTS EN14: a never-built project's first build is written in one reply. */
      let oneReply = false;
      /** K1/K2: that first build is an app's screens and sample data (the app runs on sample data). */
      let sampleFirstBuild = false;
      if (lane === 'build' && (charge.firstBuild || firstBuildPending)) {
        let catalog: PlannedBuild['catalog'] = null;
        if (neverBuilt) {
          const planned = await awaitPlan();
          if (!planAsked) {
            // A project marked built (imported, or made from sections) keeps the step-by-step agent.
            // EB9.4: nor one on their Supabase, whose tables and functions come before the screens that use them.
            oneReply = !project.firstBuildCompletedAt && !onSupabase;
            catalog = planned?.catalog ?? null;
            if (oneReply) {
              // Capabilities turn on with the save that uses them; the one-reply build has no switch for them.
              if (capabilityNote) {
                notes.splice(notes.indexOf(capabilityNote), 1);
              }
              // Its prompt is first-build.v3, not the build lane's.
              await this.runs.update(run.id, { promptVersion: promptVersionFor('build', true) });
            }
            notes.push(...firstBuildNotes(planned, directions, pack, oneReply));
          }
        } else if (carry?.planned && carry.planned.steps.length > 0) {
          // Code exists but the first build isn't finished: carry on with its plan (the run before was cut short
          // or waited for the owner), so the checklist continues instead of disappearing.
          const planned = (await awaitPlan())!;
          const items = planItems(planned.steps);
          notes.push(
            FIRST_BUILD_RESUME_NOTE,
            plannerBriefNote(planned.brief),
            plannedStepsNote(items, checkIdOf(items), testsApp()),
          );
        } else {
          notes.push(FIRST_BUILD_RESUME_NOTE);
        }
        if (!planAsked) {
          await addFeatureNote(true, notes);
          // BUILDER-ENHANCEMENTS K2: an app's first build is screens plus sample data: the app goes on sample data
          // before the write, so its save works out the schema from the seed and the screens.
          if (oneReply && startsOnSamples(features)) {
            sampleFirstBuild = await this.sampleMode.start(run, project);
          }
          // EN11: the store is set up by code (pages, the planner's sample products with photos), not by the model.
          if (storeWanted(features)) {
            await duringBuildPhase(writer, state, 'data', { samples: 'products' }, () =>
              this.storeSetup.setUp(toolList, env, catalog),
            );
          }
        }
      } else if (lane === 'build') {
        if (planChange) {
          const planned = await awaitPlan();
          if (planned && !planAsked) {
            notes.push(...changeNotes(planned, testsApp()));
          }
        }
        if (!planAsked) {
          await addFeatureNote(false, notes);
        }
      }
      this.charging.applyScope(run, charge, notes);

      // PRODUCT-REVIEW §2.1, the build loop stage: one pass in the current lane, with its nudges.
      const loopTurn = (): LaneTurn => ({
        run,
        session,
        project,
        history,
        trigger,
        triggerText,
        notes,
        toolList,
        appTools,
        ownData,
        supabase: backend.tools && (lane === 'build' || backend.connected),
        lane,
        question: routed.question,
        resolved,
        plannedBuild,
        testsApp: testsApp(),
        state,
        env,
        writer,
        signal: controller.signal,
        onRequest,
        canResend,
        hosts,
      });
      const runLane = async (): Promise<LanePass> => {
        const out: LoopOut = { failure, finalText };
        const result = await this.buildLoop.runLane(loopTurn(), out);
        ({ failure, finalText } = out);
        return result;
      };
      /** EN14: the one-reply build's write saved. */
      let firstBuildSaved = false;
      /** J4: an app's first build: its sample data as the preview loaded it (the reply's "Try it" comes from it). */
      let seeded = null as Awaited<ReturnType<RunAppSeed['afterFirstBuild']>>;
      let seedLoaded = false;
      /** Change sets before the first build's write (the store's setup writes come first). */
      let buildStart: number | null = null;
      /** What follows a first build's save: the app's sample data, the details form and the ticked checklist. `savedNow`:
       * this attempt saved something (a partial save loads the sample data too). */
      const afterFirstBuildSave = async (savedNow: boolean): Promise<void> => {
        // J4: an app's sample data, topped up by one cheap call where a list is short, loaded into the preview
        // before the checks and the finish pass look at it.
        if (
          !seedLoaded &&
          savedNow &&
          backend.kind === 'built-in' &&
          buildKindOf(projectKind(project)) === 'app' &&
          !controller.signal.aborted
        ) {
          seedLoaded = true;
          seeded = await this.appSeed.afterFirstBuild({
            run,
            project,
            state,
            writer,
            signal: controller.signal,
            hosts,
            brief: firstBuildPlan?.brief || triggerText,
          });
        }
        // EN15: the details form comes from the brief's "Owner facts", made by code (no request_details call).
        if (firstBuildSaved && firstBuildPlan) {
          state.heldDetails ??= ownerFactsForm(firstBuildPlan.brief, project.siteSettings, run.id, {
            store: storeWanted(features),
          });
        }
        // EN14: the checklist is ticked by code: every step once the write saved, the check after the checks.
        if (firstBuildSaved && state.plan) {
          const checkId = checkIdOf(state.plan);
          // J8: the check step is the runner's, never one of the owner's "Not done yet" items.
          state.checkItemId = checkId;
          // J4: a test data step is done once the sample data loaded into the preview, not when the write saved.
          const sampleRows = Object.values(seeded?.rows ?? {}).some((count) => count > 0);
          for (const item of state.plan) {
            if (TEST_DATA_STEP_RE.test(item.title) && !sampleRows) {
              continue;
            }
            if (item.id !== checkId && item.status !== 'done') {
              setPlanStatus(state, writer, item.id, 'done');
            }
          }
          if (checkId) {
            setPlanStatus(state, writer, checkId, 'in_progress');
          }
        }
      };
      /** K3.7: `retry` is the build's second try from its kept draft, after the first and the finish pass left it
       * unsaved: the attempts count on ("try 5 of 8") and the first try's message stays the reply. */
      const runFirstBuild = async (retry = false): Promise<LanePass> => {
        const out: LoopOut = { failure, finalText };
        const before = state.changeSetIds.length;
        buildStart ??= before;
        const firstReply = finalText;
        // J9: "Writing your app", then "The first draft had 3 problems. Fixing them, try 2 of 4" on a refusal.
        const attempts = maxWriteAttempts(buildKindOf(projectKind(project)));
        if (retry) {
          addWriteAttempts(state, attempts);
        } else {
          setWriteAttempts(state, attempts);
        }
        writeBuildStatus(writer, state, retry ? 'fix' : 'write');
        const result = await this.buildLoop.runFirstBuild(
          loopTurn(),
          out,
          projectKind(project),
          sampleFirstBuild,
        );
        ({ failure, finalText } = out);
        if (retry && firstReply.trim()) {
          finalText = firstReply;
        }
        firstBuildSaved ||= state.changeSetIds.length > before && !state.failedEdit;
        await afterFirstBuildSave(state.changeSetIds.length > before);
        return result;
      };
      let pass: LanePass | null = planAsked
        ? null
        : oneReply
          ? await runFirstBuild()
          : await runLane();
      const switching = () =>
        Boolean(state.switchToBuild) &&
        lane !== 'build' &&
        !failure &&
        !state.cutOff &&
        !controller.signal.aborted;
      if (switching() && !planAsked) {
        // Q2: the request needs design work; start the turn over in the build lane (its own step budget).
        this.logger.log(
          `agent.lane.switch runId=${run.id} from=${lane} why=${JSON.stringify(state.switchToBuild)} auto=${state.switchToBuild === NEW_PAGES_NEED_BUILD}`,
        );
        const why = state.switchToBuild;
        // FOLLOW-THROUGH-PLAN T1.1a: carry on from what the chat lane already did, without redoing it.
        notes.push(
          handOffNote(
            state.completedSummaries,
            pendingItems(state).map((item) => item.title),
          ),
        );
        await addFeatureNote(false, notes);
        // Z3.4: the bigger job raises the hold to its own cap. No price is shown as it starts (Z0.8); what it really
        // used shows when it's done.
        const action: CreditAction = charge.firstBuild
          ? 'build'
          : buildAction({ text: triggerText, pointed });
        await this.charging.reprice(run, charge, action);
        // CHAT-BUILDER-PLAN Y5.3: the reason, before the build model starts.
        writer.write({
          type: 'data-step',
          id: `switch-${run.id}`,
          data: {
            toolCallId: `switch-${run.id}`,
            label: 'Moving to design mode…',
            status: 'done',
            summary: why,
            changeSetId: null,
            affectedSectionIds: [],
            before: null,
            after: null,
            undone: false,
          },
        });
        state.failedEdits = 0;
        state.failedEdit = null;
        this.charging.applyBudget(run, charge, state);
        this.charging.applyScope(run, charge, notes);
        lane = 'build';
        source = 'switch';
        resolved = this.models.create('build', { onRequest, canResend, hosts });
        state.switchToBuild = null;
        finalText = '';
        await this.routing.recordLane(run, lane, source, resolved.modelId);
        pass = await runLane();
      }
      // BUILDER-ENHANCEMENTS K3.6 (the owner's call, 2026-11-11): an app built on sample data is set up for real
      // people (sign-in, saved data, who sees what) right after its first build, without asking, so the checks and
      // the finish pass below try the real thing. If it can't be done the app stays on sample data and the reply says
      // so; the owner can still ask for it.
      const real: { outcome: MakeRealOutcome | null } = { outcome: null };
      const makeRealNow = async (): Promise<void> => {
        if (
          real.outcome ||
          !pass ||
          lane !== 'build' ||
          !(charge.firstBuild || firstBuildPending) ||
          state.changeSetIds.length === 0 ||
          state.notSaved ||
          state.failedEdit ||
          failure ||
          state.cutOff ||
          state.pendingApproval ||
          controller.signal.aborted ||
          !isSampleMode(await this.code.readFiles(project.id))
        ) {
          return;
        }
        const outcome = await this.makeReal.run({
          run,
          project,
          state,
          signal: controller.signal,
          hosts,
          auto: true,
        });
        real.outcome = outcome;
        if (outcome.ok) {
          state.changeSetIds.push(outcome.changeSetId);
          state.mutationHappened = true;
          for (const path of outcome.paths) state.changedFiles.add(path);
        }
      };
      // BUILDER-ENHANCEMENTS EN15: one finish pass. What's still wrong (the site's own problems, a buyer stuck in the
      // store, open checklist items, an edit that didn't save, and the browser and design review of the pages that
      // changed) is found first and fixed in at most one pass on the run's cached conversation. Q3.3 / PRODUCT-REVIEW
      // §2.5: the review runs only when the design could have moved (new or rewritten files, sections, pages, styles
      // or the theme; not copy edits) or the owner asked how it looks, and never on a page already broken or empty.
      let storeFailures: string[] = [];
      const finishPass = async (): Promise<void> => {
        const realBefore = real.outcome;
        await makeRealNow();
        if (!pass) {
          return;
        }
        // The files code rewrote setting the app up for real, when that happened just now.
        const madeRealPaths = !realBefore && real.outcome?.ok ? real.outcome.paths : [];
        const looksRequested = LOOK_REQUEST_RE.test(triggerText);
        const designChanged = state.layoutChanges > 0 || state.themeChanged;
        // BQ6.3: the review model looks at the screenshots (`AI_MODEL_REVIEW`, else the vision model); one that
        // can't see leaves only the browser's own findings for the builder.
        const review = this.models.create('review', { onRequest, canResend, hosts });
        const reviewSite =
          lane === 'build' &&
          aiConfig.AI_VISUAL_REVIEW &&
          // BQ6.1: app screens are reviewed too once they can be opened signed in (interactive apps on).
          (effectiveKind(project.intakeAnswers.intent) === 'website' ||
            this.config.get('core').INTERACTIVE_APPS_ENABLED) &&
          (designChanged || looksRequested) &&
          !failure &&
          !state.cutOff &&
          !state.pendingApproval &&
          !controller.signal.aborted &&
          // The reviewer's call isn't one of the lane's steps (a one-reply build may have used both of its own).
          Date.now() < state.deadline &&
          (await refillBudget(state)) &&
          structureProblems(await this.code.readFiles(project.id)).length === 0;
        const out: LoopOut = { failure, finalText };
        storeFailures = await this.finisher.finish(loopTurn(), out, pass, {
          planned: oneReply || (plannedBuild && lane === 'build'),
          review: reviewSite,
          reviewer: review.supportsVision ? review : null,
          madeReal: madeRealPaths,
        });
        ({ failure, finalText } = out);
      };
      await finishPass();
      // K3.7 (the owner's call, 2026-11-11): a first build never ends on "press Continue" the first time. One whose
      // write still didn't save after its repairs and the finish pass (2 of 10 in that day's eval), or that still holds
      // a screen back, tries once more by itself from the kept draft, as Continue would, then is checked again. Only a
      // second miss asks the owner.
      const savedSinceStart = () =>
        buildStart !== null && state.changeSetIds.length > buildStart && !state.failedEdit;
      if (oneReply && !firstBuildSaved && savedSinceStart()) {
        // The finish pass saved the refused write.
        firstBuildSaved = true;
        await afterFirstBuildSave(true);
      }
      // A write the model sent again and again unchanged ends the run as a loop (the caterer, 2026-11-11 eval: two
      // files named "placeholder", four times), and a model call that took too long ends it on time (the boutique, the
      // same day, before its first write): a build that saved nothing starts over once on the fallback model, a loop's
      // draft dropped.
      const restart = () =>
        (state.cutOff === 'loop' || state.cutOff === 'step_time') && !firstBuildSaved;
      const firstBuildStuck = () =>
        oneReply &&
        !failure &&
        (!state.cutOff || restart()) &&
        !state.pendingApproval &&
        !state.presentedOptions &&
        !controller.signal.aborted &&
        ((!firstBuildSaved && (state.failedEdits > 0 || restart())) || Boolean(state.notSaved));
      if (firstBuildStuck()) {
        const fresh = restart();
        const reason = fresh ? state.cutOff : firstBuildSaved ? 'held' : 'unsaved';
        if (fresh) {
          if (state.cutOff === 'loop') {
            state.callCounts.clear();
            state.callOutcomes.clear();
            dropDraft(run.id);
          }
          state.cutOff = null;
        }
        const draft = draftFor(run.id);
        this.logger.warn(
          `agent.first_build.retry runId=${run.id} reason=${reason} draft=${draft.length}`,
        );
        if (draft.length > 0) {
          notes.push(carriedDraftNote(editedPaths(draft), draftErrorFor(run.id)));
        } else if (!fresh) {
          notes.push(FIRST_BUILD_RESUME_NOTE);
        }
        const primary = resolved;
        if (fresh) {
          resolved =
            this.models.createFallback('build', { onRequest, canResend, hosts }) ?? primary;
        }
        pass = await runFirstBuild(true);
        resolved = primary;
        await finishPass();
      }

      requirementResults = asking()
        ? []
        : await this.requirements.requirementResultsFor(project, earlierRequirements);
      const unverified = requirementResults.filter((r) => r.status !== 'verified');
      // What the owner reads about checks: the specific requirements in a few words each, never the catch-all
      // (it's the whole first message) unless it's the only one.
      const untestedLabels = unverified
        .filter(
          (r) =>
            r.status === 'incomplete' &&
            (r.id !== UMBRELLA_REQUIREMENT_ID || unverified.length === 1),
        )
        .map((r) =>
          requirementLabel(
            project.intakeAnswers.intent?.requirements.find((item) => item.id === r.id)
              ?.description ?? r.id,
          ),
        );
      // CP2.2: the check step is done (structure check and visual review ran above), then the summary is
      // written once, after everything.
      if (plannedBuild && lane === 'build' && state.plan && pass) {
        const checkId = checkIdOf(state.plan ?? []);
        // EN7: an edit that still didn't save after the done gate's turn is said, never summarized as done.
        const unsaved = unsavedTitle(state);
        if (checkId && (unverified.length || storeFailures.length || unsaved)) {
          setPlanStatus(state, writer, checkId, 'pending');
        }
        const open = state.plan.filter(
          (item) =>
            item.id !== checkId && (item.status === 'pending' || item.status === 'in_progress'),
        );
        // AGENT-QUALITY-PLAN AQ3.2: a build that stopped with steps open still gets its summary (what's ready),
        // told not to claim it's finished; the "Not done yet" line under it comes from the checklist.
        if (
          (open.length === 0 || state.mutationHappened) &&
          !failure &&
          !state.cutOff &&
          !state.pendingApproval &&
          !controller.signal.aborted
        ) {
          if (
            checkId &&
            open.length === 0 &&
            unverified.length === 0 &&
            storeFailures.length === 0 &&
            !unsaved
          ) {
            setPlanStatus(state, writer, checkId, 'done');
          }
          state.activeStep = null;
          // EN15.D4: a first build's reply is the build call's own, written before its files: no summary call.
        }
        if (
          !oneReply &&
          (open.length === 0 || state.mutationHappened) &&
          !failure &&
          !state.cutOff &&
          !state.pendingApproval &&
          !controller.signal.aborted
        ) {
          // The owner's reply always gets its call, first builds included (the visual check caps a first build's steps
          // at what it has used plus its own, which left none for the summary's retry in the golden runs).
          state.maxSteps = Math.max(state.maxSteps, state.stepsUsed + 1);
          // The summary holds more of the balance like any other call (BQ0.4): checking only what the run held
          // skipped it after the Lahore Bakery's golden build spent its hold, and the owner read the raw change list.
          if (await refillBudget(state)) {
            const summarize = (model: typeof resolved) =>
              this.streamer.stream({
                run,
                session,
                resolved: model,
                built: {
                  ...pass.built,
                  messages: [
                    ...pass.conversation,
                    {
                      role: 'user',
                      content:
                        open.length === 0 &&
                        unverified.length === 0 &&
                        storeFailures.length === 0 &&
                        !unsaved
                          ? PLANNED_SUMMARY_REQUEST
                          : plannedPartialSummaryRequest([
                              ...open.map((item) => item.title),
                              ...(unsaved ? [unsaved] : []),
                              ...untestedLabels.map((label) => `testing ${label}`),
                              ...(storeFailures.length > 0
                                ? ['a checkout that works for buyers']
                                : []),
                            ]),
                    },
                  ],
                },
                tools: pass.tools,
                env,
                thresholds: pass.thresholds,
                writer,
                signal: controller.signal,
                maxSteps: 1,
                toolChoice: 'none',
                hideText: false,
              });
            let summary = await summarize(resolved);
            // The golden runs (2026-10-23): GLM sometimes writes a tool call as text when it may not call one, which
            // the reply filter cuts, leaving no summary. One more try on the fallback model; the closing lines cover
            // a second empty one from the plan's steps.
            const fallback =
              !summary.error && !summary.text.trim()
                ? this.models.createFallback('build', { onRequest, canResend, hosts })
                : null;
            state.maxSteps = Math.max(state.maxSteps, state.stepsUsed + 1);
            if (fallback && (await canContinue(state))) {
              this.logger.warn(
                `agent.fallback runId=${run.id} reason=empty_summary from=${resolved.modelId} to=${fallback.modelId}`,
              );
              summary = await summarize(fallback);
            }
            failure = summary.error;
            finalText = summary.text;
          }
        }
        state.activeStep = null;
      }

      if (controller.signal.aborted) {
        return;
      }
      // L2.1: a build that ends clean finishes the first build. CL4.2: behavior its browser checks didn't confirm is
      // said as untested and doesn't keep the project in its first build: that made every later message resume it
      // and run the checks again (10 of the 11 calls of "Add 5 users in the preview", 2026-10-17).
      if (!project.firstBuildCompletedAt) {
        if (
          lane === 'build' &&
          state.mutationHappened &&
          !failure &&
          !state.cutOff &&
          storeFailures.length === 0 &&
          (
            await this.checks.siteProblems(project, {
              storeAdded: state.completedSummaries.includes(STORE_ADDED_SUMMARY),
            })
          ).length === 0
        ) {
          project.firstBuildCompletedAt = new Date();
          await this.projects.update(project.id, {
            firstBuildCompletedAt: project.firstBuildCompletedAt,
          });
        }
      }
      const firstBuildIncomplete = charge.firstBuild && !project.firstBuildCompletedAt;
      // Z3.3: the real cost is charged, whether or not the site changed; an error or a timeout is free.
      const timedOut = state.cutOff === 'turn_time' || state.cutOff === 'step_time';
      await this.charging.settleCharge(run, charge, failure || timedOut ? 'failed' : 'done');
      this.charging.writeCredits(writer, run, charge);
      if (failure) {
        if (state.mutationHappened) {
          writeText(writer, failedAfterChangesText(state.completedSummaries));
        }
        writer.write({ type: 'error', errorText: friendlyError(failure.code) });
        return;
      }
      if (state.cutOff) {
        this.logger.warn(`agent.run.cut_off runId=${run.id} reason=${state.cutOff}`);
      }
      // EN15.D4: the one-reply build's own message, held until the checks were done, is the reply. One that says
      // it's ready while its write never saved isn't shown: the closing lines say what happened instead.
      // J8: in code's words around it: a status line first, then the build's message, then a short "Try it" line; a
      // build that saved nothing says so with what's left and a Continue, never "say it another way".
      let firstBuildUnsaved: string | null = null;
      let tryIt: string | null = null;
      /** J8: code's status line sits above a first build's message, so the message isn't "corrected" under it. */
      let statusSaid = false;
      if (oneReply) {
        const kind = buildKindOf(projectKind(project));
        if (firstBuildSaved && !state.cutOff) {
          // J8: one status line that matches what's left: "with a few things still to finish" only when the reply
          // lists something (an open item, a page problem, the store); untested journeys have their own line.
          const leftToDo =
            firstBuildIncomplete ||
            storeFailures.length > 0 ||
            notDoneTitles(state).length > 0 ||
            Boolean(state.notSaved);
          const status = leftToDo ? 'unfinished' : unverified.length > 0 ? 'untested' : 'ready';
          writeText(writer, firstBuildStatusLine(kind, status));
          statusSaid = true;
          finalText = firstBuildMessage(finalText);
          if (finalText.trim()) {
            writeText(writer, finalText);
          }
          // J4: a concrete first thing to try from the sample data ("like Ana back...").
          tryIt = tryItLine(kind, seeded?.tryIt ?? undefined);
          // J2: a screen still held back after the repair and the finish pass: say which, and offer Continue.
          if (state.notSaved) {
            firstBuildUnsaved = heldScreensText(kind, state.notSaved);
            tryIt = null;
          }
        } else {
          finalText = '';
          // A write the build refused and never saved (a model that only talked keeps the closing lines).
          if (!firstBuildSaved && !state.cutOff && state.failedEdits > 0) {
            firstBuildUnsaved = unsavedFirstBuildText(kind, openTitles(state));
          }
        }
      }
      // PRODUCT-REVIEW §2.1, the summary stage: what's said under the model's own reply, in fixed words.
      for (const line of closingLines({
        finalText,
        cutOff: state.cutOff,
        completedSummaries: state.completedSummaries,
        // EN7: the open checklist items and an edit that didn't save, under the reply as "Not done yet".
        pendingTitles: notDoneTitles(state),
        claimedDone: !statusSaid && claimsDone(finalText, state),
        usedTools: state.usedTools,
        changeSucceeded: state.changeSucceeded,
        mutationHappened: state.mutationHappened,
        pendingApproval: state.pendingApproval !== null,
        presentedOptions: state.presentedOptions,
        changeRequest: isChangeRequest(triggerText),
        untestedLabels,
        unverifiedCount: unverified.length,
        firstBuildIncomplete,
        overBudget: !withinCostBudget(state),
        storeBroken: storeFailures.length > 0,
        doneSteps: (state.plan ?? [])
          .filter((item) => item.status === 'done' && item.id !== checkIdOf(state.plan ?? []))
          .map((item) => item.title),
        firstBuildUnsaved,
        tryIt,
      })) {
        writeText(writer, line);
      }
      // K3.6: a first build whose held files only saved in the finish pass is set up for real now; then what changed
      // (or why it couldn't be) is said under the reply.
      if (!firstBuildUnsaved) {
        await makeRealNow();
      }
      if (real.outcome && (real.outcome.ok || !real.outcome.nothing)) {
        writeText(writer, real.outcome.text);
      }
      if (firstBuildUnsaved) {
        // Continue resumes from the kept draft, without planning again (`resumesFirstBuild`).
        writer.write({
          type: 'data-options',
          id: `options-continue-${run.id}`,
          data: continueOptions(),
        });
      }
      // CODE-EXPORT-PLAN CE1.13.5: an edit hit a file the owner locked: the Unlock card, with the locks as they are
      // now (one lifted during the run isn't offered again).
      if (state.lockedPaths.size > 0) {
        const fresh = await this.projects.findOne({
          where: { id: project.id },
          select: { id: true, codeLockedPaths: true },
        });
        const card = codeLockedCard(state.lockedPaths, fresh?.codeLockedPaths ?? []);
        if (card) {
          writer.write({ type: 'data-card', id: `card-locked-${run.id}`, data: card });
        }
      }
      // BQ0.4: the balance ran out mid-run: the top-up card, with Continue once there are credits again.
      if (state.cutOff === 'credits') {
        await this.charging.writeRanOut(writer, run, charge);
      }
      // APP-INTENT-PLAN AD4/AD5: what was asked for and not set up is said in fixed words, never left to the model.
      if (!state.cutOff && !state.pendingApproval) {
        this.requirements.featureFollowUp(features, state, writer);
        // EN19: once the shop works, where the owner puts their own product photos (fixed words, no model call).
        if (storeFailures.length === 0) {
          await this.requirements.storePhotosFollowUp(project, state, writer);
        }
      }
      // PQ1.11: the details form asked for during the build, last, once the site is built.
      if (state.heldDetails && !state.pendingApproval) {
        writer.write({
          type: 'data-details',
          id: state.heldDetails.formId,
          data: state.heldDetails,
        });
      }
    };

    const uiStream = createUIMessageStream<AgentUIMessage>({
      execute: async ({ writer }) => {
        replyWriter = writer;
        const askTimer = setInterval(() => void answerAsks(), ASK_POLL_MS);
        try {
          await executeReply({ writer });
          await answerAsks();
        } finally {
          clearInterval(askTimer);
          replyWriter = null;
        }
      },
      onError: (error) => {
        this.logger.error(
          `agent.stream_error runId=${run.id} ${error instanceof Error ? error.stack : String(error)}`,
        );
        return friendlyError('UNKNOWN');
      },
    });

    // Every chunk goes to the event log (for any number of readers) and through the AI SDK's own message
    // reducer, so what's persisted is exactly what the client rendered.
    const logged = uiStream.pipeThrough(
      new TransformStream<UIMessageChunk, UIMessageChunk>({
        transform: async (chunk, out) => {
          // A tool call's input as it's typed: nobody reads it, and a whole site written in one call is far more
          // pieces than the log keeps, so a reload during a build found the start of the reply cut off.
          if (chunk.type !== 'tool-input-delta') {
            await this.log.append(run.id, chunk);
          }
          out.enqueue(chunk);
        },
      }),
    );
    let lastPersist = 0;
    let streamError = false;
    const finalModel = () => resolved.modelId;
    for await (const snapshot of readUIMessageStream<AgentUIMessage>({
      message: latest,
      stream: logged,
      onError: () => {
        streamError = true;
      },
      terminateOnError: false,
    })) {
      latest = snapshot;
      if (Date.now() - lastPersist > PERSIST_EVERY_MS) {
        lastPersist = Date.now();
        // eslint-disable-next-line no-await-in-loop -- throttled checkpoint of the growing reply
        await this.settling.persist(run, session, latest, 'streaming');
      }
    }

    // Stopped or crashed before the stream settled: settle now. The owner's stop pays what was measured; a crash
    // or a shutdown is on us.
    await this.charging.settleCharge(
      run,
      charge,
      streamError || this.abortService.isShuttingDown() ? 'failed' : 'done',
    );
    this.charging.forget(run.id);
    latest = settledReply(latest);

    // The model that answered (a switch to the build lane changes it), and every provider request (Q1.4).
    // Development only: every model the turn called, shown under the reply. Production never stores it.
    const models =
      appEnv() === 'dev' ? await this.usage.runModels(run.id).catch(() => undefined) : undefined;
    latest = {
      ...latest,
      metadata: { ...latest.metadata!, model: finalModel(), ...(models ? { models } : {}) },
    };
    if (requests > 0) {
      await this.runs.increment({ id: run.id }, 'requests', requests);
    }

    let outcome: RunOutcome;
    if (controller.signal.aborted && this.abortService.isShuttingDown()) {
      outcome = { status: 'INTERRUPTED', error: null };
      await this.settling.persist(
        run,
        session,
        this.settling.withText(latest, interruptedText(state.completedSummaries), true),
        'stopped',
      );
    } else if (controller.signal.aborted) {
      outcome = { status: 'ABORTED', error: null };
      await this.settling.persist(run, session, latest, 'stopped');
    } else if (failure || streamError) {
      const code = (failure as LlmError | null)?.code ?? 'UNKNOWN';
      outcome = {
        status: 'FAILED',
        error: {
          code,
          message: (failure as LlmError | null)?.message ?? 'Stream error',
          retryable: !state.mutationHappened,
        },
      };
      await this.settling.persist(
        run,
        session,
        this.settling.withText(latest, friendlyError(code)),
        'failed',
      );
    } else if (state.pendingApproval) {
      await this.runs.update(run.id, {
        pendingApproval: state.pendingApproval,
      } as QueryDeepPartialEntity<AgentRunEntity>);
      outcome = { status: 'AWAITING_APPROVAL', error: null };
      await this.settling.persist(run, session, latest, 'complete');
    } else {
      outcome = { status: 'COMPLETED', error: null };
      await this.settling.persist(run, session, latest, 'complete');
    }
    await this.planning.keepFirstBuildCarry(
      run,
      project,
      state,
      charge.firstBuild ? firstBuildPlan : null,
    );
    // CHAT-BUILDER-PLAN Y1.2 / FOLLOW-THROUGH-PLAN T2.4: how the turn ended, and the owner's list as it stands.
    const label = outcomeLabel({
      chargeOk: charge.ok && state.cutOff !== 'credits',
      status: outcome.status,
      cutOff: state.cutOff !== null,
      pendingApproval: state.pendingApproval !== null,
      presentedOptions: state.presentedOptions,
      unverified: requirementResults.some((result) => result.status !== 'verified'),
      firstBuildIncomplete: charge.firstBuild && !project.firstBuildCompletedAt,
      pendingItems: notDoneTitles(state).length > 0,
      mutationHappened: state.mutationHappened,
      question: asking(),
    });
    this.logger.log(`agent.run.outcome runId=${run.id} outcome=${label} lane=${lane}`);
    // APP-INTENT-PLAN AD8: what the owner asked for, what code decided and what happened, for the admin's count.
    const featureIntent = features.map((feature) => ({
      feature: feature.feature,
      strength: feature.strength,
      status: feature.status,
      evidence: feature.evidence,
      outcome: featureOutcome(feature, state.succeededTools.has('add_feature')),
    }));
    if (featureIntent.length > 0) {
      this.logger.log(
        `apps.intent.run runId=${run.id} ${featureIntent.map((f) => `${f.feature}:${f.strength}:${f.status}:${f.outcome}`).join(' ')}`,
      );
    }
    await this.runs
      .update(run.id, {
        outcome: label,
        requirementResults,
        ...(featureIntent.length > 0 ? { featureIntent } : {}),
        // BQ0.4 / OFFER-PLAN OF5.4: a run that stopped with steps still open (the balance ran out, or a step or time
        // limit cut it off) keeps them, so "Continue" picks them up (`unfinishedItems`), not starting over.
        requestItems:
          state.requestList ||
          (state.plan?.some((item) => item.status === 'pending' || item.status === 'in_progress') ??
            false)
            ? (state.plan ?? []).map(({ id, title, status }) => ({
                id,
                title,
                status,
                lane: state.requestLanes.get(id) ?? (lane === 'build' ? 'build' : 'quick'),
              }))
            : null,
      })
      .catch((error: unknown) =>
        this.logger.warn(`agent.run.outcome_failed runId=${run.id} ${String(error)}`),
      );
    await this.log.append(run.id, {
      type: 'finish',
      messageMetadata: { ...latest.metadata!, status: this.settling.statusFor(outcome.status) },
    });
    return outcome;
  }

  /** Continuation runs execute the owner's answer first; links in a new message are read up front (A4.8). */
  private async prelude(
    run: AgentRunEntity,
    trigger: AgentUIMessage | null,
    triggerText: string,
    toolList: readonly AgentTool[],
    env: ToolRunEnv,
  ): Promise<string[]> {
    const notes: string[] = [];
    const pending = run.pendingApproval;
    if (pending && pending.approved !== undefined) {
      const tool = toolList.find((candidate) => candidate.name === pending.toolName);
      if (tool && pending.approved) {
        env.preApproved.add(pending.toolCallId);
        const result = await executeAgentTool(tool, pending.input, pending.toolCallId, env);
        notes.push(
          `(The owner confirmed on the card, so this was done for you: ${pending.toolName}. Result: ${toToolMessageContent(result)}. Tell them briefly how it went, then carry on with anything left from their request.)`,
        );
      } else {
        notes.push(
          `(The owner chose not to go ahead with ${pending.toolName}. Don't do it. Acknowledge that in one short sentence.)`,
        );
      }
    }
    if (trigger) {
      const readLink = toolList.find((candidate) => candidate.name === 'read_link');
      const importSite = toolList.find((candidate) => candidate.name === 'import_site');
      // SITE-IMPORT-PLAN I4.1: before the first build, a link the owner calls their own site is imported (its
      // pages and details), not just previewed. Only one, and only when their words say it's theirs: a site they
      // merely like still gets read_link.
      let ownSite =
        importSite && !env.context.project.firstBuildCompletedAt && OWN_SITE_RE.test(triggerText)
          ? (extractLinks(triggerText).find(isOwnSiteCandidate) ?? null)
          : null;
      for (const url of readLink ? extractLinks(triggerText) : []) {
        if (url === ownSite) {
          ownSite = null;
          // eslint-disable-next-line no-await-in-loop -- at most a couple of links, read in order
          const result = await executeAgentTool(
            importSite!,
            { url },
            `import_site_${uuidv7()}`,
            env,
          );
          notes.push(
            `(You already imported the owner's website ${url}: ${toToolMessageContent(
              wrapUntrusted(result, importSite!.untrustedFields),
              importSite!.maxResultChars,
            )})`,
          );
          continue;
        }
        // eslint-disable-next-line no-await-in-loop -- at most a couple of links, read in order
        const result = await executeAgentTool(readLink!, { url }, `read_link_${uuidv7()}`, env);
        notes.push(
          `(You already read ${url}: ${toToolMessageContent(wrapUntrusted(result, readLink!.untrustedFields))})`,
        );
      }
    }
    return notes;
  }
}
