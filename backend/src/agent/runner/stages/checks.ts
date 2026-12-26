import { AppDataService } from '../../../apps/app-data.service';
import { AppDbService } from '../../../apps/app-db.service';
import {
  APP_SEED_PATH,
  type AppSchema,
  AppSchemaSchema,
  listedCollections,
} from '@repo/shared/app';
import type { SitePage } from '@repo/shared';
import { backendModeOf } from '@repo/shared/backend';
import { Injectable, Logger } from '@nestjs/common';
import { isManagedPath } from '@repo/shared';
import { InjectRepository } from '@nestjs/typeorm';
import { generateText } from 'ai';
import { Like, Repository } from 'typeorm';
import { answerTokens } from '../../../ai/model-catalog';
import { type ResolvedModel } from '../../../ai/model.factory';
import { usageFromStep } from '../../../ai/usage-from-step';
import { structureProblems } from '../../../code/tools/code.tools';
import { copyProblems } from '../../../code/copy-lint';
import { draftErrorFor, draftFor, editedPaths } from '../../../code/tools/edit-drafts';
import { PACK_VERSION_PREFIX, packNamed } from '../../../code/packs';
import {
  AgentRunEntity,
  AgentSessionEntity,
  CodeVersionEntity,
  ProjectEntity,
} from '../../../database/entities';
import { CodeStoreService } from '../../../code/code-store.service';
import { AppScreensService } from '../../../apps/app-screens.service';
import {
  renderedFiles,
  STORE_PAGES,
  StoreContractService,
  storeShape,
} from '../../../apps/store/store-contract';
import { StoreJourneyService } from '../../../apps/store/store-journey.service';
import { type PageCheck, SiteScreenshotService } from '../../../code/build/site-screenshots';
import { probePaths, type ProbeProblem } from '../../../apps/probe/app-probe';
import { AppProbeService } from '../../../apps/probe/app-probe.service';
import { type AgentWriter, type RunToolState, withinCostBudget } from '../../tools/ai-sdk-adapter';
import {
  APP_REVIEW_RUBRIC,
  bySeverity,
  type Defect,
  fixFiles,
  MAX_DEFECTS,
  pageOutline,
  pagesChanged,
  pagesToCheck,
  parseReview,
  type Review,
  REVIEW_RUBRIC,
  REVIEW_RUBRIC_VERSION,
  stylingNote,
} from '../site-review';
import { readManifest } from '../../../code/tools/site-edits';
import { RunUsage } from './usage';

/** BUILD-REVIEW J2: type mismatches the finish pass is shown at most. */
const MAX_TYPE_PROBLEMS = 8;

/** BUILD-REVIEW J2: files of this run's draft, never saved (held back by a partial save, or a refused write). */
function heldDraftProblems(runId: string | undefined): string[] {
  const draft = draftFor(runId);
  if (draft.length === 0) {
    return [];
  }
  const why = (draftErrorFor(runId) ?? '').split('\n').slice(0, 3).join(' ').slice(0, 400);
  return [
    `Not saved yet, still a draft: ${editedPaths(draft).join(', ')}.${why ? ` ${why}` : ''} Fix it with edit_files on the draft text (read_file shows it).`,
  ];
}

/** What the browser itself found on the pages it opened, one line each. EN6: measured, so they count as high. */
function browserProblems(checks: PageCheck[]): Defect[] {
  return checks.flatMap((check) =>
    check.problems.map((problem) => ({
      severity: 'high' as const,
      line: `[high] On ${check.path}: ${problem}`,
    })),
  );
}

/**
 * BUILDER-QUALITY-PLAN BQ11.2: what the check says after its fix pass. `left`: the browser's problems when it opened
 * the pages again (null when it couldn't). The reviewer's defects can't be confirmed without another model call, so
 * fixes for them are "made", not "fixed".
 */
export function fixOutcome(
  left: number | null,
  reviewerDefects: number,
): { summary: string; unverified: boolean; left: number | null } {
  if (left === null) {
    return { summary: 'Made the fixes, not checked again', unverified: true, left };
  }
  if (left > 0) {
    return {
      summary: `Made the fixes, ${left} ${left === 1 ? 'problem' : 'problems'} still showing`,
      unverified: true,
      left,
    };
  }
  return reviewerDefects > 0
    ? { summary: 'Made the fixes the review asked for', unverified: false, left }
    : { summary: 'Fixed the problems it found', unverified: false, left };
}

/** L2.3: a site's page and section files, the ones a first build replaces (the managed scaffold aside). */
export function componentPaths(files: Map<string, string>): string[] {
  return [...files.keys()].filter((path) => /\.[jt]sx$/.test(path) && !isManagedPath(path));
}

/** The site's pages, or none when site.json can't be read (the build check reports that). */
function readManifestSafe(files: ReadonlyMap<string, string>): SitePage[] {
  try {
    return readManifest(files).pages;
  } catch {
    return [];
  }
}

/** BQ4.4: what a build that left a design pack's sample section unchanged is told. */
export function packSampleProblem(path: string): string {
  return `${path} still has the design pack's sample copy: rewrite it for this business, or delete it (and take it off its page) if this business doesn't need it.`;
}

/** L2.3: what a build that left the starter in place is told. */
export const STARTER_PROBLEM =
  "The site still shows the blank starter: none of its pages or sections were replaced. Build this business's own pages and sections.";

/** EN6/EN15: what the site check found, for the run's one finish pass, and how its row is settled after it. */
export interface SiteCheck {
  problems: Defect[];
  /** A high-severity defect from the reviewer: the finish pass may rewrite that section. */
  high: boolean;
  /** The current text of the files the problems name (EN13: the finish pass continues an older conversation). */
  files: string;
  /** EN17: the reviewer's description of each page as it looks, one line a page. */
  layouts: string[];
  /** After the finish pass: the browser opens the pages again (no model call) and the row says what holds. */
  settle(fixed: boolean, failed: boolean): Promise<void>;
}

/** PRODUCT-REVIEW §2.1: The checks stage: what still makes the site look unfinished, and the site check after design work (browser, reviewer, one fix pass). */
@Injectable()
export class RunChecks {
  private readonly logger = new Logger(RunChecks.name);

  constructor(
    @InjectRepository(CodeVersionEntity)
    private readonly codeVersions: Repository<CodeVersionEntity>,
    private readonly code: CodeStoreService,
    private readonly screenshots: SiteScreenshotService,
    private readonly appScreens: AppScreensService,
    private readonly runUsage: RunUsage,
    private readonly store: StoreContractService,
    private readonly journey: StoreJourneyService,
    private readonly appData: AppDataService,
    private readonly appDb: AppDbService,
    private readonly probe: AppProbeService,
  ) {}

  /**
   * The interaction probe (no model call): the app screens this turn could have changed (every one when the app's data
   * files or the site map changed; at most six), opened in the preview as the demo member, their forms sent and their
   * add and list buttons pressed. Each save the server refused, with its own words. Null when nothing ran (no app
   * screens, apps off, no browser). `paths`: the same pages again, after the fix.
   */
  async appProbe(
    project: ProjectEntity,
    changedFiles: ReadonlySet<string>,
    { paths, onStart }: { paths?: readonly string[]; onStart?: () => void } = {},
  ): Promise<{ paths: string[]; problems: ProbeProblem[] } | null> {
    const files = await this.code.readFiles(project.id);
    // EB9.4: an owner's Supabase holds the real data, and our demo member isn't one of its people.
    if (backendModeOf(files) === 'supabase') {
      return null;
    }
    const chosen =
      paths ?? probePaths(readManifestSafe(files), pagesChanged(files, changedFiles), changedFiles);
    if (chosen.length === 0) {
      return null;
    }
    onStart?.();
    const result = await this.probe.probe(project.id, chosen);
    return result ? { paths: [...chosen], problems: result.problems } : null;
  }

  /**
   * PROTOTYPE-QUALITY-PLAN PQ2.1: a store is tried the way a buyer uses it, in the real preview, when this run could
   * have changed that: a first build, the store added this run, or a store page (or the product card) changed. What
   * fails, in sentences for the AI; [] when it works; null when nothing ran (no store, no browser, or skipped).
   */
  async storeJourney(
    project: ProjectEntity,
    { changedFiles, storeAdded }: { changedFiles: ReadonlySet<string>; storeAdded: boolean },
  ): Promise<string[] | null> {
    const files = await this.code.readFiles(project.id);
    // SHARED-DATA-PLAN: a project using another's data has no shop of its own.
    const store = project.dataHomeId ? null : storeShape(files);
    if (!store) {
      return null;
    }
    const pages = new Map(readManifestSafe(files).map((page) => [page.path, page.file]));
    // What the store's pages render, so a change to any of them (or to what they import) is tried again.
    const storeFiles = new Set(
      [...STORE_PAGES.map((path) => pages.get(path)), store.productFile]
        .filter((path): path is string => Boolean(path))
        .flatMap((entry) => renderedFiles(files, entry)),
    );
    const touched = [...changedFiles].some(
      (path) => storeFiles.has(path) || path === 'app/schema.json',
    );
    if (project.firstBuildCompletedAt && !storeAdded && !touched) {
      return null;
    }
    const catalog = await this.store.catalog(project.id, store);
    return this.journey.run(project.id, catalog.ready);
  }

  /**
   * PRODUCT-REVIEW §2.5: the pages this turn changed (at most three, five on a first build: EN6), opened in a browser
   * on desktop and on a phone and tested like a visitor (menu, links, the contact form, accessibility), then looked at
   * by a separate reviewer with a fixed rubric. EN15: what either finds goes to the run's one finish pass (with the
   * store's and the site's own problems), not a fix pass of its own. Null when there's nothing to fix (the row says
   * what was checked); a run without a browser skips the check rather than failing.
   */
  async reviewSite(params: {
    run: AgentRunEntity;
    project: ProjectEntity;
    session: AgentSessionEntity;
    state: RunToolState;
    writer: AgentWriter;
    signal: AbortSignal;
    /** The model that looks at the screenshots; null when none can see images. */
    reviewer: ResolvedModel | null;
  }): Promise<SiteCheck | null> {
    const { run, project, session, state, writer } = params;
    const stepId = `site-check-${run.id}`;
    const step = (
      status: 'running' | 'done' | 'failed',
      summary: string | null,
      unverified = false,
    ) =>
      writer.write({
        type: 'data-step',
        id: stepId,
        data: {
          toolCallId: stepId,
          label: 'Checking your pages on phone and desktop…',
          status,
          summary,
          changeSetId: null,
          affectedSectionIds: [],
          before: null,
          after: null,
          undone: false,
          ...(unverified ? { unverified: true } : {}),
        },
      });
    // Shown from the start: opening and testing the pages takes a few seconds before anyone looks at them.
    step('running', null);
    const files = await this.code.readFiles(project.id);
    const changedPages = pagesChanged(files, state.changedFiles);
    // EN6: five pages on a first build (home, then the shop or menu, then the rest), three on later design turns.
    const paths = pagesToCheck(files, state.changedFiles, { firstBuild: state.firstBuild });
    // BQ6.1: an app page renders as an empty shell statically, so it's opened in the real preview as a signed-in
    // member instead (with the preview's test data). A page with a parameter (`/chat/:id`) has no screen to open.
    const appPages = new Set(
      readManifestSafe(files)
        .filter((page) => page.render === 'app')
        .map((page) => page.path),
    );
    const sitePaths = paths.filter((path) => !appPages.has(path));
    const appPaths = paths.filter((path) => appPages.has(path) && !path.includes(':'));
    if (sitePaths.length === 0 && appPaths.length === 0) {
      // Only pages with a parameter changed: nothing to open, so no row.
      step('failed', null);
      return null;
    }
    const inspect = () => this.inspectPages(project.id, sitePaths, appPaths);
    const checks = await inspect();
    // BQ11.1: say when the turn changed more pages than were opened.
    const coverage =
      changedPages.length > paths.length
        ? ` (checked ${paths.length} of ${changedPages.length} pages)`
        : '';
    if (!checks || checks.length === 0) {
      // BQ11.1: no browser here. The run carries on, and the row says the pages weren't checked.
      this.logger.warn(`agent.site_check.skipped runId=${run.id} reason=no_browser`);
      step('done', "Couldn't check the pages this time", true);
      return null;
    }
    const found = browserProblems(checks);
    // BQ6.2: website pages and app screens are judged by their own rubric (one reviewer call per kind present).
    // BQ11.1: null is "not reviewed" (no model that sees images, the cost budget spent, an error, an unreadable
    // answer), never "no defects".
    const reviewer = params.reviewer;
    const review = async (group: PageCheck[], rubric: string): Promise<Review | null> => {
      if (group.length === 0) {
        return { defects: [], layouts: [] };
      }
      if (!reviewer || !withinCostBudget(state)) {
        return null;
      }
      return this.reviewPages(run, session, reviewer, group, state, params.signal, rubric, files);
    };
    const siteReview = await review(
      checks.filter((check) => !appPages.has(check.path)),
      REVIEW_RUBRIC,
    );
    const appReview = await review(
      checks.filter((check) => appPages.has(check.path)),
      APP_REVIEW_RUBRIC,
    );
    const reviewed = siteReview !== null && appReview !== null;
    const defects = [...(siteReview?.defects ?? []), ...(appReview?.defects ?? [])];
    const problems = bySeverity([...found, ...defects]).slice(0, MAX_DEFECTS);
    // Only the reviewer's high defects allow a section rewrite: the browser's findings are
    // usually small fixes.
    const high = problems.some(
      (problem) => defects.includes(problem) && problem.severity === 'high',
    );
    this.logger.log(
      `agent.site_check runId=${run.id} rubric=${REVIEW_RUBRIC_VERSION} pages=${checks.map((check) => check.path).join(',')} of=${changedPages.length} found=${found.length} defects=${defects.length} high=${problems.filter((problem) => problem.severity === 'high').length} reviewed=${reviewed}`,
    );
    if (problems.length === 0) {
      // BQ11.1: "Looks right" only when the browser and the reviewer both looked.
      step(
        'done',
        reviewed ? `Looks right${coverage}` : `Checked in the browser${coverage}`,
        !reviewed,
      );
      return null;
    }
    return {
      problems,
      high,
      files: fixFiles(files, problems),
      layouts: [...(siteReview?.layouts ?? []), ...(appReview?.layouts ?? [])],
      settle: async (fixed, failed) => {
        if (failed) {
          step('failed', null);
          return;
        }
        if (!fixed) {
          step('done', null);
          return;
        }
        // BQ11.2: the browser opens the same pages again (no model call), so "fixed" is only said when it holds.
        const after = await inspect();
        const outcome = fixOutcome(
          after && after.length > 0 ? browserProblems(after).length : null,
          defects.length,
        );
        if (outcome.left !== null && outcome.left > 0) {
          this.logger.warn(`agent.site_check.left runId=${run.id} left=${outcome.left}`);
        }
        step('done', outcome.summary, outcome.unverified);
      },
    };
  }

  /** The pages opened in a browser: website pages statically, app screens in the real preview. null: no browser. */
  private async inspectPages(
    projectId: string,
    sitePaths: string[],
    appPaths: string[],
  ): Promise<PageCheck[] | null> {
    const [siteChecks, appChecks] = await Promise.all([
      sitePaths.length > 0
        ? this.screenshots.inspect(
            // What visitors see: the site's real records, not the build gate's stand-ins.
            await this.code.buildAsSeen(projectId, (app) =>
              this.appData.renderInput(projectId, app),
            ),
            sitePaths,
          )
        : Promise.resolve([]),
      this.appScreens.capture(projectId, appPaths),
    ]);
    return siteChecks === null && appChecks === null
      ? null
      : [...(siteChecks ?? []), ...(appChecks ?? [])];
  }

  /** PRODUCT-REVIEW §2.5: the reviewer's one call (no tools): the rubric, each page's screenshots and the browser's
   * findings in, the defects and each page's layout (EN17) out. An error or an unreadable answer is null (not
   * reviewed), never a failed run. */
  async reviewPages(
    run: AgentRunEntity,
    session: AgentSessionEntity,
    reviewer: ResolvedModel,
    checks: PageCheck[],
    state: RunToolState,
    signal: AbortSignal,
    rubric: string = REVIEW_RUBRIC,
    files: ReadonlyMap<string, string> = new Map(),
  ): Promise<Review | null> {
    try {
      const result = await generateText({
        model: reviewer.model,
        instructions: rubric,
        messages: [
          {
            role: 'user',
            content: [
              // EN6: how the site is styled and each page's sections with their files, so a fix names what to change.
              { type: 'text' as const, text: stylingNote(files) },
              ...checks.flatMap((check) => [
                {
                  type: 'text' as const,
                  text: `Page ${check.path}. ${pageOutline(files, check.path)} The browser check found: ${check.problems.length > 0 ? check.problems.join(' ') : 'nothing'}. Desktop:`,
                },
                { type: 'file' as const, data: check.desktop, mediaType: 'image/jpeg' },
                { type: 'text' as const, text: 'Phone (390 px wide):' },
                { type: 'file' as const, data: check.mobile, mediaType: 'image/jpeg' },
              ]),
            ],
          },
        ],
        // EN6: up to ten defects, each with a section, a file and an exact fix; EN17: a short layout per page.
        maxOutputTokens: answerTokens(reviewer.modelId, 4_000),
        providerOptions: reviewer.providerOptions,
        maxRetries: 1,
        abortSignal: AbortSignal.any([signal, AbortSignal.timeout(120_000)]),
      });
      const usage = usageFromStep(result, reviewer.modelId);
      state.costUsd += usage.costUsd;
      state.priciestCallUsd = Math.max(state.priciestCallUsd, usage.costUsd);
      await this.runUsage.record(run, session, reviewer.modelId, usage);
      return parseReview(result.text);
    } catch (error) {
      this.logger.warn(`agent.site_review.failed runId=${run.id} ${String(error).slice(0, 200)}`);
      return null;
    }
  }

  /** R1.2 + L2.3: what still makes the site look unfinished. The starter check only matters before the first build
   * has finished. `copy`: the files whose placeholder and made-up copy count too (for the finish pass, not for "the
   * first build is done"; EN15: the files the turn changed). PROTOTYPE-QUALITY-PLAN PQ1.1/PQ2.2: a store that a buyer
   * can't buy from is unfinished too; `storeAdded` (the store came this run) also holds its sample shop to the count,
   * as a first build does. */
  async siteProblems(
    project: ProjectEntity,
    {
      copy,
      storeAdded = false,
      runId,
    }: { copy?: Iterable<string>; storeAdded?: boolean; runId?: string } = {},
  ): Promise<string[]> {
    const files = await this.code.readFiles(project.id);
    const changed = copy ? [...copy] : undefined;
    // BQ5.1/BQ5.5: placeholder or made-up copy is worth a fix call, but never holds back a finished first build.
    const problems = [
      ...structureProblems(files),
      ...(changed ? copyProblems(files, changed) : []),
      // BUILD-REVIEW J2: what a save let through (type mismatches in the files this turn wrote) and what it held back.
      ...(changed ? await this.typeProblems(project.id, changed) : []),
      ...heldDraftProblems(runId),
      // J4/J6: a first build whose screens list records the app has none of opens empty; only the finish pass hears
      // this (with `runId`), so the problem never holds back marking the first build done.
      ...(runId && !project.firstBuildCompletedAt
        ? await this.emptyListProblems(project.id, files)
        : []),
      ...(await this.store.problems(project, files, {
        fillCatalog: !project.firstBuildCompletedAt || storeAdded,
      })),
    ];
    if (!project.firstBuildCompletedAt) {
      if (await this.stillStarter(project.id, files)) {
        problems.push(STARTER_PROBLEM);
      }
      problems.push(...(await this.packSamples(project.id, files)).map(packSampleProblem));
    }
    return problems;
  }

  /**
   * BUILDER-ENHANCEMENTS J4/J6: "the app has no records": each collection a screen lists that has nothing in the
   * preview (its own sample rows, or the owner's content), one line each with the fix (rows in app/seed.json).
   */
  async emptyListProblems(
    projectId: string,
    files: ReadonlyMap<string, string>,
  ): Promise<string[]> {
    const text = files.get('app/schema.json');
    if (!text) {
      return [];
    }
    let schema: AppSchema;
    try {
      const parsed = AppSchemaSchema.safeParse(JSON.parse(text));
      if (!parsed.success) {
        return [];
      }
      schema = parsed.data;
    } catch {
      return [];
    }
    const listed = listedCollections(files, schema).filter(
      (name) => !schema.collections[name]!.block && schema.collections[name]!.kind !== 'system',
    );
    if (listed.length === 0) {
      return [];
    }
    const counts = async (env: 'live' | 'preview') =>
      new Map(
        (
          await this.appDb.withDataScope(projectId, env, (scope) =>
            scope.manager.query<{ collection: string; n: string }[]>(
              `SELECT collection, count(*)::text AS n FROM app_records WHERE "projectId" = $1 AND env = $2 AND "deletedAt" IS NULL GROUP BY collection`,
              [scope.projectId, scope.env],
            ),
          )
        ).map((row) => [row.collection, Number(row.n)]),
      );
    const [preview, live] = await Promise.all([counts('preview'), counts('live')]);
    return listed
      .filter((name) => (preview.get(name) ?? 0) + (live.get(name) ?? 0) === 0)
      .map(
        (name) =>
          `The app has no ${schema.collections[name]!.label.toLowerCase()} yet, so its screens open empty in the preview: add 5 to 8 sample rows for "${name}" to ${APP_SEED_PATH} (people linked with "$key", "$me" for the member viewing the preview).`,
      );
  }

  /** BUILD-REVIEW J2: type mismatches the build let through in `changed`, one line each (the build is cached by
   * content, so this is the save's own build). */
  async typeProblems(projectId: string, changed: readonly string[]): Promise<string[]> {
    const paths = new Set(changed);
    const build = await this.code.buildCurrent(projectId);
    return build.warnings
      .filter((warning) => warning.file && paths.has(warning.file))
      .slice(0, MAX_TYPE_PROBLEMS)
      .map(
        (warning) =>
          `${warning.file}${warning.line ? ` line ${warning.line}` : ''}: ${warning.message} (it runs, but may show wrong).`,
      );
  }

  /** BUILDER-QUALITY-PLAN BQ4.4: section files still exactly as the design pack wrote them (its sample copy). */
  async packSamples(projectId: string, files: Map<string, string>): Promise<string[]> {
    const version = await this.codeVersions.findOne({
      where: { projectId, source: 'MIGRATION', summary: Like(`${PACK_VERSION_PREFIX}%`) },
      order: { createdAt: 'DESC' },
      select: { id: true, summary: true },
    });
    const pack = packNamed(version?.summary.slice(PACK_VERSION_PREFIX.length));
    if (!version || !pack) {
      return [];
    }
    // PQ5: a website's are the sections it placed (composed from blocks), whichever they were; an app pack's are its own.
    const applied = await this.code.filesAt(projectId, version.id);
    const placed = pack.kind === 'website' ? [...applied.keys()] : Object.keys(pack.files);
    return placed.filter(
      (path) =>
        path.startsWith('src/sections/') &&
        applied.has(path) &&
        applied.get(path) === files.get(path),
    );
  }

  /** L2.3: every page and section file is still exactly the starter's (the project's first, converted version). */
  async stillStarter(projectId: string, files: Map<string, string>): Promise<boolean> {
    const first = await this.codeVersions.findOne({
      where: { projectId },
      order: { createdAt: 'ASC' },
      select: { id: true, source: true },
    });
    if (first?.source !== 'MIGRATION') {
      return false;
    }
    const starter = await this.code.filesAt(projectId, first.id);
    const current = componentPaths(files);
    return (
      current.length === componentPaths(starter).length &&
      current.every((path) => starter.get(path) === files.get(path))
    );
  }
}
