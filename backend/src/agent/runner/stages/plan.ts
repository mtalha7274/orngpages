import { Inject, Injectable, Logger } from '@nestjs/common';
import { requirementsRevision, FEATURE_LABELS, scanFeatureIntents } from '@repo/shared/app';
import type { PlanItem } from '@repo/shared/agent';
import type Redis from 'ioredis';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { AiBudgetService } from '../../../ai/ai-budget.service';
import { AiUsageService } from '../../../ai/ai-usage.service';
import { ModelFactory } from '../../../ai/model.factory';
import { draftErrorFor, draftFor, dropDraft, editedPaths } from '../../../code/tools/edit-drafts';
import type { FileEdit } from '../../../code/code-store.service';
import { REDIS_CLIENT } from '../../../redis/redis.module';
import { AgentRunEntity, ProjectEntity } from '../../../database/entities';
import { type AgentWriter, planData, type RunToolState } from '../../tools/ai-sdk-adapter';
import {
  planFirstBuild,
  plannedChangeNote,
  plannedStepsNote,
  plannerBriefNote,
  type PlannedCatalog,
  type PlannerInput,
  type PlannerQuestion,
} from '../planner';
import { type AppliedPack, packBuildNote } from '../../../code/packs';

/** The account's first site: what the build lane is told when it builds from the owner's description. */
export const FIRST_BUILD_NOTE =
  '(Build the first working version of the requested product from the Business block and original requirements. Use facts already read from shared links. Preserve imported pages, sections and owner facts. If a shared link failed, say so in your message and ask for its missing details.)';

/** SITE-BRIEF-PLAN W1.5: the build lane's design directions (lane-build), two of which a first build (and its planner)
 * is pointed at at random, so sites for the same trade don't all land on the same look. */
export const DESIGN_DIRECTIONS = [
  'bold high-contrast dark',
  'crisp Swiss minimal',
  'warm editorial',
  'playful rounded',
  'luxe monochrome',
  'vivid modern',
  // EN9: looks aimed at trades, retail, food and beauty.
  'sturdy trade',
  'crisp retail',
  'evening bistro',
  'soft blush',
] as const;

/** CLEAN-APPS-PLAN CL1.2: an app's looks (the `design-app` prompt fragment): calm product UIs. A website's statement
 * directions ("warm editorial", "luxe monochrome") made app screens read like landing pages. BQ4.7 adds a photo-first
 * look for apps people use for fun and a brand-coloured one for a business's customer app. */
export const APP_DESIGN_DIRECTIONS = [
  'clean light',
  'calm dark',
  'soft neutral',
  'crisp mono',
  'bright social',
  'brand bold',
  // EN20: a cheerful phone-first look and a dense team tool.
  'sunny pop',
  'ops console',
] as const;

/** W1.5: two different design directions, picked at random, for one first build (an app's from its own list). */
export function pickDirections(
  random: () => number = Math.random,
  app = false,
): readonly [string, string] {
  const list = app ? APP_DESIGN_DIRECTIONS : DESIGN_DIRECTIONS;
  const first = Math.floor(random() * list.length);
  const second = (first + 1 + Math.floor(random() * (list.length - 1))) % list.length;
  return [list[first]!, list[second]!];
}

/** W1.5: what a first build without the planner's brief is told about its look: two directions to choose between. */
export function directionsNote([first, second]: readonly [string, string]): string {
  return `(For the look, consider "${first}" or "${second}", or a clear cousin of one, whichever fits this business best.)`;
}

/** BUILDER-ENHANCEMENTS EN14: the owner's plan, as a new project's one-reply build reads it. Code ticks the checklist as
 * the write saves and the checks pass, so the build doesn't. */
export function firstBuildPlanNote(steps: readonly string[]): string {
  return `(The owner already sees this plan as a checklist, ticked for you as your work saves: ${steps.join('; ')}. Build all of it in this reply.)`;
}

/** BD1.2: what the planner gave a first build. */
export interface PlannedBuild {
  brief: string;
  plan: string | null;
  steps: string[];
  /** PLAN-MODE-PLAN PM3: asked before planning; then there's no brief, plan or steps yet. */
  questions: PlannerQuestion[];
  /** EN11: a new store's sample catalog, saved by code before the build. */
  catalog?: PlannedCatalog | null;
}

/** PM2: what a planned change to a built project is told: the planner's brief, and its steps when there are any. */
export function changeNotes(planned: PlannedBuild, testsApp: boolean): string[] {
  const items = planItems(planned.steps);
  return planned.steps.length > 0
    ? [plannedChangeNote(planned.brief), plannedStepsNote(items, checkIdOf(items), testsApp)]
    : [plannedChangeNote(planned.brief)];
}

function stepByStepNote(steps: string[]): string {
  const items = planItems(steps);
  return plannedStepsNote(items, checkIdOf(items));
}

/** PM3: the line above the planner's questions. */
export function questionsIntro(count: number): string {
  return count === 1
    ? 'One quick question before I plan this:'
    : 'A few quick questions before I plan this:';
}

/** BD1.3: the plan's steps as checklist items (`p1`…). The runner starts and ticks each one (CP2.1). */
export function planItems(steps: string[]): PlanItem[] {
  return steps.map((title, index) => ({
    id: `p${index + 1}`,
    title,
    status: 'pending',
  }));
}

/** CP2.1: the check step ("Check every page on phone and desktop") is the runner's own, not a model step. */
export const CHECK_STEP_RE = /\b(check|review|test)\b/i;

/** CP2.1: the plan's check item: its last planned (`p…`) item, when that one checks, reviews or tests. */
export function checkIdOf(items: readonly PlanItem[]): string | null {
  const last = items.findLast((item) => /^p\d+$/.test(item.id));
  return last && CHECK_STEP_RE.test(last.title) ? last.id : null;
}

/** FOLLOW-THROUGH-PLAN T6 / EN14: a new project's first build notes: the planner's brief and the owner's plan when they
 * came back, else the owner's message and two design directions. */
export function firstBuildNotes(
  planned: PlannedBuild | null,
  directions: readonly [string, string],
  pack: AppliedPack | null = null,
  /** EN14: written in one reply. EB9.4: one on the owner's Supabase is built step by step. */
  oneReply = true,
): string[] {
  // BUILDER-QUALITY-PLAN BQ4.4: a site that starts from a design pack is told so, instead of two directions.
  const look = pack ? [packBuildNote(pack)] : [directionsNote(directions)];
  if (!planned) {
    return [FIRST_BUILD_NOTE, ...look];
  }
  return [
    FIRST_BUILD_NOTE,
    ...(pack ? look : []),
    plannerBriefNote(planned.brief),
    ...(planned.steps.length > 0
      ? [oneReply ? firstBuildPlanNote(planned.steps) : stepByStepNote(planned.steps)]
      : []),
  ];
}

/** Larger changes to an existing product retain the previous plan budget. First builds use FIRST_BUILD_POLICY. */
export const PLANNED_CHANGE_STEPS = 48;

export const PLANNED_CHANGE_TIMEOUT_MS = 20 * 60_000;

/** AGENT-QUALITY-PLAN AQ3.2: a planned build is one goal-driven loop over the whole plan, then up to this many
 * "carry on with what's left" passes while each one still makes progress. It used to be one model loop per step
 * ("do only this step, reply done"), which cut the work into pieces the model couldn't see whole. */
export const PLANNED_CHANGE_PASSES = 4;

/** L2.1: the first build was started but never finished (files may exist, the site isn't complete). */
export const FIRST_BUILD_RESUME_NOTE =
  '(The first build is unfinished. Continue the working MVP from existing code, the original requirements and the latest owner request. Keep its working parts and chosen design; fix or complete the core journeys, then verify them. Do not restart the project or expand its scope. Report any incomplete requirements accurately.)';

/**
 * What an unfinished first build hands to the project's next run (Kindred, 2026-10-16): run 1 ran out of time with
 * 12 files in a draft one fix from building, the draft died with the run, and run 2 planned again and rewrote
 * everything. Kept in Redis (runs of one project can land on different workers) for a day.
 */
export interface FirstBuildCarry {
  /** The saved version the draft was made against: a draft over anything else is dropped, never replayed. */
  codeVersionId: string | null;
  draft: FileEdit[];
  draftError: string | null;
  planned: PlannedBuild | null;
  plan: PlanItem[] | null;
  /** The owner's requirements when it was planned: new requirements get a new plan. */
  requirements: string | null;
}

export const FIRST_BUILD_CARRY_TTL_S = 24 * 60 * 60;

export const firstBuildCarryKey = (projectId: string) => `agent:first-build-carry:${projectId}`;

/** J3: the files above are shown with the draft applied (`ContextInput.draft`), so the model fixes the text it wrote. */
export function carriedDraftNote(paths: string[], error: string | null): string {
  return `(The last turn ended before its changes could be saved. These ${paths.length} files are kept as an unsaved draft and are shown above as they are in it: ${paths.join(', ')}. They're saved together with your next edit once the project builds.${error ? ` The build refused them with: ${error.slice(0, 1500)}` : ''} Don't write them again from scratch: fix only what the build refused, with edit_files against the text shown above, or write_files for just the broken files. Keep the field and file names the draft uses. Everything else in the draft stays.)`;
}

/** PRODUCT-REVIEW §2.1: The plan stage: the planner's plan and brief for first builds and big changes, the notes a build is given, and an unfinished first build carried to the next run. */
@Injectable()
export class RunPlanning {
  private readonly logger = new Logger(RunPlanning.name);

  constructor(
    @InjectRepository(ProjectEntity) private readonly projects: Repository<ProjectEntity>,
    private readonly models: ModelFactory,
    private readonly usage: AiUsageService,
    private readonly budget: AiBudgetService,
    @Inject(REDIS_CLIENT) private readonly redis: Redis,
  ) {}

  /** FOLLOW-THROUGH-PLAN T6: the planner's brief for a first build, or null (off, failed or too slow: the build model
   * then writes its own, T6.3). Its cost counts toward the run's budget (T6.2a). */
  async plan(
    run: AgentRunEntity,
    input: PlannerInput,
    state: RunToolState,
    signal: AbortSignal,
    onPlanText?: (text: string) => void,
  ): Promise<PlannedBuild | null> {
    try {
      // BD1.5: the features the message asks for, so the plan has the store (or says what can't be built).
      const features = scanFeatureIntents(input.message).intents.map(
        (intent) => FEATURE_LABELS[intent.feature],
      );
      const result = await planFirstBuild(this.models, { ...input, features }, signal, onPlanText);
      state.costUsd += result.usage.costUsd;
      state.priciestCallUsd = Math.max(state.priciestCallUsd, result.usage.costUsd);
      await Promise.all([
        this.usage.record({
          userId: run.userId,
          projectId: run.projectId,
          runId: run.id,
          purpose: 'planner',
          model: result.modelId,
          usage: result.usage,
          call: {
            lane: 'planner',
            ms: result.ms,
            ttftMs: null,
            host: null,
            billedUsd: result.billedUsd,
          },
        }),
        result.usage.costUsd > 0
          ? this.budget.addSpend(run.userId, result.usage.costUsd)
          : Promise.resolve(),
      ]);
      this.logger.log(
        `agent.planner runId=${run.id} model=${result.modelId} ms=${result.ms} chars=${result.brief?.length ?? 0} steps=${result.steps.length} questions=${result.questions.length} catalog=${result.catalog?.categories.reduce((sum, category) => sum + category.products.length, 0) ?? 0} change=${Boolean(input.project)} costUsd=${result.usage.costUsd.toFixed(6)}`,
      );
      if (result.questions.length > 0) {
        return { brief: '', plan: null, steps: [], questions: result.questions };
      }
      return result.brief
        ? {
            brief: result.brief,
            plan: result.plan,
            steps: result.steps,
            questions: [],
            catalog: result.catalog,
          }
        : null;
    } catch (error) {
      this.logger.warn(`agent.planner.failed runId=${run.id} ${String(error).slice(0, 200)}`);
      return null;
    }
  }

  /** No version from the AI, the owner or a template yet: the site is still the blank starter. */
  /** The run before's unfinished first build (FirstBuildCarry), taken (it's saved again when this run ends), with the
   * draft dropped when the project changed since and the plan dropped when the requirements did. */
  async takeFirstBuildCarry(project: ProjectEntity): Promise<FirstBuildCarry | null> {
    try {
      const key = firstBuildCarryKey(project.id);
      const raw = await this.redis.get(key);
      if (!raw) {
        return null;
      }
      await this.redis.del(key);
      const carry = JSON.parse(raw) as FirstBuildCarry;
      const current = await this.projects.findOne({
        where: { id: project.id },
        select: { id: true, codeVersionId: true, intakeAnswers: true },
      });
      const intent = current?.intakeAnswers.intent;
      const requirements = intent ? requirementsRevision(intent) : null;
      return {
        ...carry,
        draft: carry.codeVersionId === (current?.codeVersionId ?? null) ? carry.draft : [],
        planned: carry.requirements === requirements ? carry.planned : null,
        plan: carry.requirements === requirements ? carry.plan : null,
      };
    } catch (error) {
      this.logger.warn(
        `agent.first_build_carry.read_failed projectId=${project.id} ${String(error)}`,
      );
      return null;
    }
  }

  /** Hands an unfinished first build's draft and plan to the next run; clears it once the first build is done. */
  async keepFirstBuildCarry(
    run: AgentRunEntity,
    project: ProjectEntity,
    state: RunToolState,
    planned: PlannedBuild | null,
  ): Promise<void> {
    const key = firstBuildCarryKey(project.id);
    const draft = draftFor(run.id);
    const draftError = draftErrorFor(run.id);
    dropDraft(run.id);
    try {
      const current = await this.projects.findOne({
        where: { id: project.id },
        select: { id: true, codeVersionId: true, intakeAnswers: true, firstBuildCompletedAt: true },
      });
      if (current?.firstBuildCompletedAt) {
        await this.redis.del(key);
        return;
      }
      if (!current || (draft.length === 0 && !planned)) {
        return;
      }
      const intent = current.intakeAnswers.intent;
      const carry: FirstBuildCarry = {
        codeVersionId: current.codeVersionId ?? null,
        draft,
        draftError,
        planned,
        plan: planned ? state.plan : null,
        requirements: intent ? requirementsRevision(intent) : null,
      };
      await this.redis.set(key, JSON.stringify(carry), 'EX', FIRST_BUILD_CARRY_TTL_S);
      this.logger.log(
        `agent.first_build_carry.kept runId=${run.id} draftFiles=${editedPaths(draft).length} planned=${Boolean(planned)}`,
      );
    } catch (error) {
      this.logger.warn(`agent.first_build_carry.write_failed runId=${run.id} ${String(error)}`);
    }
  }
}

/** CP2.1: one plan step's state, written to the checklist the owner sees. */
export function setPlanStatus(
  state: RunToolState,
  writer: AgentWriter,
  id: string,
  status: PlanItem['status'],
): void {
  state.plan = (state.plan ?? []).map((item) => ({
    id: item.id,
    title: item.title,
    status: item.id === id ? status : item.status,
  }));
  writer.write({ type: 'data-plan', id: 'plan', data: planData(state) });
}
