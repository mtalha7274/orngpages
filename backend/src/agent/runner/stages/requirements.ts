import { DEFAULT_PROJECT_NAME, nameFromMessage } from '../../../projects/project-name';
import { Injectable, Logger } from '@nestjs/common';
import {
  activeRequirements,
  APP_SCHEMA_PATH,
  decideProductFirst,
  type APP_CAPABILITIES,
  effectiveKind,
  firstMessageFeatures,
  leftOutRequirementIds,
  mergeProjectIntent,
  alternativeOptionId,
  requirementLabel,
  requirementsRevision,
  isImplementationFollowUp,
  projectIntent,
  type ProjectRequirement,
  type RequirementResult,
  featureNoticeText,
  isHedged,
  OFFER_STORE_CHIP,
  type ResolvedFeature,
  scanFeatureIntents,
  stripeAvailable,
  TOOL_RE,
  UMBRELLA_REQUIREMENT_ID,
  countryForTimeZone,
} from '@repo/shared/app';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { FeatureIntentService } from '../../../apps/feature-intent.service';
import { STORE_ADDED_SUMMARY, StoreContractService } from '../../../apps/store/store-contract';
import { ModelFactory } from '../../../ai/model.factory';
import { AppConfigService } from '../../../config/app-config.service';
import {
  AgentRunEntity,
  AgentSessionEntity,
  ProjectEntity,
  UserEntity,
} from '../../../database/entities';
import { CodeStoreService } from '../../../code/code-store.service';
import { supportEmailOf } from '../../../mail/templates/notification-emails';
import { type AgentWriter, type RunToolState, withinCostBudget } from '../../tools/ai-sdk-adapter';
import { callNewProjectAssessment, callRequirementAssessment } from '../requirements-call';
import { BackendChooser } from './backend-choice';
import { writeText } from './shared';
import { RunUsage } from './usage';

/** EN15.D1: a new store opens on cash and bank transfer; card payments are offered after the build, not asked first. */
export const STORE_CARDS_TEXT =
  'Customers can pay cash on delivery or by bank transfer. Want card payments too? Connect your Stripe in Cloud, Store, Card payments.';

/** EN19: said once under the reply of the run that added the shop, while its products show stock photos. */
export const STORE_PHOTOS_TEXT =
  "The products have stock photos for now. To show your own, open Cloud, Store, Products and click a product's photo.";

/** A capability in the owner's words, for naming what can't be built when no specific requirement says it. */
const CAPABILITY_WORDS: Record<(typeof APP_CAPABILITIES)[number], string> = {
  pages: 'pages',
  store: 'online ordering',
  interactive: 'interactive screens',
  accounts: 'sign-in for your visitors',
  data: 'saving what visitors add',
  actions: 'automated steps',
  files: 'visitor uploads',
  realtime: 'live updates',
  ai: 'AI features',
};

/** "a", "a and b", "a, b and c". */
function listed(parts: readonly string[]): string {
  return parts.length < 2
    ? (parts[0] ?? '')
    : `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}`;
}

/** What can't be built, in a few words the owner reads in a sentence: the specific requirements, never the catch-all
 * (it's the whole first message), which is named by its missing capabilities instead. */
export function missingParts(
  missing: readonly ProjectRequirement[],
  available: readonly (typeof APP_CAPABILITIES)[number][],
): string[] {
  const specific = missing.filter((r) => r.id !== UMBRELLA_REQUIREMENT_ID);
  const parts = specific.length
    ? specific.map((r) => requirementLabel(r.description))
    : missing
        .flatMap((r) => r.capabilities.filter((c) => !available.includes(c)))
        .map((c) => CAPABILITY_WORDS[c]);
  const unique = [...new Set(parts)];
  return unique.length ? unique : ['part of what you asked for'];
}

/** APP-INTENT-PLAN AD8: what happened with one feature this turn. */
export function featureOutcome(
  feature: ResolvedFeature,
  added: boolean,
): 'added' | 'missed' | 'offered' | 'told' {
  if (feature.status !== 'ready') {
    return 'told';
  }
  if (added) {
    return 'added';
  }
  return feature.strength === 'explicit' ? 'missed' : 'offered';
}

/** PRODUCT-REVIEW §2.1: What the owner asked for: a new project named and assessed, later requests assessed, the capability guard, and the features a build acts on. */
@Injectable()
export class RunRequirements {
  private readonly logger = new Logger(RunRequirements.name);

  constructor(
    @InjectRepository(ProjectEntity) private readonly projects: Repository<ProjectEntity>,
    private readonly models: ModelFactory,
    private readonly config: AppConfigService,
    private readonly code: CodeStoreService,
    private readonly intent: FeatureIntentService,
    private readonly runUsage: RunUsage,
    private readonly storeContract: StoreContractService,
    private readonly backends: BackendChooser,
  ) {}

  /**
   * PRODUCT-REVIEW §1: a new project's first message. One utility call names the project and lists what it must do,
   * saved the way `start_building` saved it (APP-INTENT-PLAN AD1/AD2: the feature scan checks the owner's own words,
   * and code decides what's built), and intake is marked done, so the new-project screen opens the builder.
   */
  async startProject(
    run: AgentRunEntity,
    session: AgentSessionEntity,
    project: ProjectEntity,
    ownerText: string,
    state: RunToolState,
    signal: AbortSignal,
    onRequest: () => void,
  ): Promise<void> {
    let assessed: Awaited<ReturnType<typeof callNewProjectAssessment>> | null = null;
    try {
      if (withinCostBudget(state)) {
        assessed = await callNewProjectAssessment(this.models, ownerText, signal, onRequest);
        state.costUsd += assessed.usage.costUsd;
        state.priciestCallUsd = Math.max(state.priciestCallUsd, assessed.usage.costUsd);
        await this.runUsage.record(run, session, assessed.modelId, assessed.usage);
      }
    } catch (error) {
      this.logger.warn(`agent.new_project.failed runId=${run.id} ${String(error).slice(0, 200)}`);
    }
    // Read fresh: only these columns change, so nothing else saved meanwhile is overwritten.
    const current = await this.projects.findOneOrFail({
      where: { id: project.id },
      select: { id: true, name: true, businessType: true, intakeAnswers: true, siteSettings: true },
    });
    // BQ5.4: without a name from the call, one from the message, so "Untitled project" never reaches the site.
    const name =
      assessed?.name ??
      (current.name === DEFAULT_PROJECT_NAME ? nameFromMessage(ownerText) : null) ??
      current.name;
    const businessType = assessed?.type ?? current.businessType ?? 'business';
    const intent = mergeProjectIntent(
      current.intakeAnswers.intent,
      current.intakeAnswers.intent?.originalRequest ?? ownerText,
      assessed?.requirements ?? [],
    );
    // BUILDER-ENHANCEMENTS EN16: decided once, here: a store, app, tool or booking system is built product first.
    intent.productFirst =
      current.intakeAnswers.intent?.productFirst ??
      (assessed?.kind === 'product' || decideProductFirst(intent, ownerText));
    // BUILD-REVIEW (meal planner, 2026-11-10): something people use is an app, built on sample data first, unless it's
    // a store (the store has its own setup) or the owner asked for a website too. The model's kind when it answered;
    // the word list when the call failed, so a timeout never turns an app into a business website.
    const storeWanted =
      intent.requirements.some((requirement) => requirement.capabilities.includes('store')) ||
      scanFeatureIntents(ownerText).intents.some(
        (feature) => feature.feature === 'store' && feature.strength === 'explicit',
      );
    const product = assessed?.kind ? assessed.kind === 'product' : TOOL_RE.test(ownerText);
    if (!current.intakeAnswers.intent && intent.kind === 'website' && product && !storeWanted) {
      intent.kind = 'app';
    }
    const intakeAnswers: ProjectEntity['intakeAnswers'] = {
      ...current.intakeAnswers,
      businessName: name,
      businessType: { other: businessType },
      description: assessed?.description ?? ownerText.slice(0, 300),
      brief: ownerText.slice(0, 4000),
      features: firstMessageFeatures(ownerText),
      // Where the business is: the message's place, else the owner's own (their browser's time zone), so money and
      // the Stripe question follow it unless the owner says otherwise.
      ...(() => {
        const country =
          assessed?.country ??
          current.intakeAnswers.country ??
          countryForTimeZone(run.clientTimezone);
        return country ? { country } : {};
      })(),
      intent,
    };
    const intakeCompletedAt = new Date();
    // The site's business name was the placeholder the project was created with: it follows the new name (the model
    // reads it as the business's name).
    const siteSettings =
      !current.siteSettings.businessName ||
      current.siteSettings.businessName === DEFAULT_PROJECT_NAME
        ? { ...current.siteSettings, businessName: name }
        : current.siteSettings;
    await this.projects.update(project.id, {
      name,
      businessType,
      intakeAnswers,
      intakeCompletedAt,
      siteSettings,
    });
    Object.assign(project, { name, businessType, intakeAnswers, intakeCompletedAt, siteSettings });
    this.logger.log(
      `agent.new_project runId=${run.id} named=${Boolean(assessed?.name)} country=${intakeAnswers.country ?? 'none'}${assessed?.country ? '' : '(not said)'} requirements=${assessed?.requirements?.length ?? 'none'}`,
    );
  }

  async assessRequest(
    run: AgentRunEntity,
    session: AgentSessionEntity,
    project: ProjectEntity,
    request: string,
    state: RunToolState,
    signal: AbortSignal,
    onRequest: () => void,
  ): Promise<void> {
    if (isImplementationFollowUp(request)) return;
    let requirements: ReturnType<typeof projectIntent>['requirements'] | null = null;
    try {
      if (withinCostBudget(state)) {
        const result = await callRequirementAssessment(this.models, request, signal, onRequest);
        requirements = result.requirements;
        state.costUsd += result.usage.costUsd;
        state.priciestCallUsd = Math.max(state.priciestCallUsd, result.usage.costUsd);
        await this.runUsage.record(run, session, result.modelId, result.usage);
      }
    } catch (error) {
      this.logger.warn(`agent.requirements.failed runId=${run.id} ${String(error).slice(0, 200)}`);
    }
    project.intakeAnswers = {
      ...project.intakeAnswers,
      intent: mergeProjectIntent(
        project.intakeAnswers.intent,
        request,
        // AI-KEYS-PLAN eval (2026-11-14): a failed or slow call used to save the whole request as unassessed behavior
        // needing nothing the platform has, so the run refused it ("I can't build … yet") for no reason: the
        // ai:eval's photo request, and very likely the "add a pricing section" refusals in OPEN-ISSUES. Now the word
        // list decides, as for a new project: what it recognises is checked, nothing unknown blocks.
        requirements ?? [],
      ),
    };
    await this.projects.update(project.id, { intakeAnswers: project.intakeAnswers });
  }

  async guardRequestedBehavior(
    project: ProjectEntity,
    request: string,
    state: RunToolState,
    writer: AgentWriter,
    approve = false,
    keep = false,
    /** EB9.4: the owner goes on without a Supabase, so without what needs it. */
    withoutBackend = false,
  ): Promise<boolean> {
    let intent = project.intakeAnswers.intent;
    if (intent)
      intent = {
        ...intent,
        requirements: intent.requirements.filter((r) => !isImplementationFollowUp(r.evidence)),
      };
    if (request && !approve && !['app-keep-request', 'app-build-website'].includes(request))
      intent = mergeProjectIntent(intent, request);
    if (!intent) return false;
    // The store counts once the resolver can build it (store, store with ordering paused, or an order request form).
    // EB9.4: and what needs a backend counts where the owner's Supabase can hold it.
    const reach = { request, without: withoutBackend };
    const { capabilities, missing: skipped } = await this.backends.blocked(project, intent, reach);
    if (approve && skipped.length)
      intent = {
        ...intent,
        alternativeApprovedFor: intent.requests.at(-1) ?? intent.originalRequest,
        approvedRequirementIds: [
          ...new Set([...leftOutRequirementIds(intent), ...skipped.map((r) => r.id)]),
        ],
        keptRequirementsFor: undefined,
      };
    else if (keep)
      intent = {
        ...intent,
        alternativeApprovedFor: undefined,
        keptRequirementsFor: requirementsRevision(intent),
        keptRequirementIds: skipped.map((r) => r.id),
      };
    else if (intent.keptRequirementsFor && !intent.keptRequirementIds)
      // Kept before the ids were saved: what's blocked now is what was kept (a new blocked part asks again later).
      intent = { ...intent, keptRequirementIds: skipped.map((r) => r.id) };
    project.intakeAnswers = { ...project.intakeAnswers, intent };
    await this.projects.update(project.id, { intakeAnswers: project.intakeAnswers });
    const { missing: blocked } = await this.backends.blocked(project, intent, reach);
    // On a built project, what the owner kept and waits for stays saved but never stops a later, unrelated request
    // (a privacy page while a feature waits); only the explicit "keep" answer gets the saved reply. Before the first
    // build the kept request is all there is, so every message gets the saved reply rather than a build without it.
    const held = project.firstBuildCompletedAt ? new Set(intent.keptRequirementIds ?? []) : null;
    const missing = held && !keep ? blocked.filter((r) => !held.has(r.id)) : blocked;
    if (!missing.length) return false;
    const kept = held ? keep : intent.keptRequirementsFor === requirementsRevision(intent);
    state.presentedOptions = !kept;
    state.switchToBuild = null;
    const parts = missingParts(missing, capabilities);
    const several = parts.length > 1;
    // Nothing else to build: the owner gets a website about it rather than "the rest".
    const all = activeRequirements(intent)
      .filter((r) => r.essential)
      .every((r) => missing.includes(r));
    const goAhead = all
      ? `Build a website without ${several ? 'them' : 'it'}`
      : 'Build the rest now';
    if (kept) {
      writeText(
        writer,
        `Your full request is saved. I haven’t started building, because ${listed(parts)} ${several ? 'aren’t' : 'isn’t'} something I can make yet. ` +
          `To go ahead without ${several ? 'them' : 'it'}, say “${goAhead}”.`,
      );
      return true;
    }
    writeText(
      writer,
      all
        ? `I can’t build ${listed(parts)} yet, so I haven’t started. I can build a website for your idea now without ${several ? 'them' : 'it'}, and your full request stays saved.`
        : `I can build most of this now. ${several ? 'A few parts aren’t' : 'One part isn’t'} something I can make yet: ${listed(parts).replace(/(?<!…)$/, '.')} ` +
            `I can build everything else now and leave ${several ? 'them' : 'it'} out, and your full request stays saved.`,
    );
    writer.write({
      type: 'data-options',
      id: `app-capabilities-${project.id}`,
      data: {
        question: 'How would you like to go on?',
        options: [
          { id: alternativeOptionId(intent), label: goAhead },
          { id: 'app-keep-request', label: 'Keep my request and wait' },
        ],
        allowFreeText: true,
        multiSelect: false,
        answeredOptionId: null,
        answeredOptionIds: [],
        planner: false,
      },
    });
    return true;
  }

  /** EB9.4: what was asked needs the owner's Supabase, and it isn't there yet. */
  async waitsForSupabase(project: ProjectEntity): Promise<boolean> {
    const { tools, connected } = await this.backends.choose(project);
    return tools && !connected;
  }

  /** CL4.1: `earlier` (the requirements before this turn) are left out: a later turn answers for its own. */
  async requirementResultsFor(
    project: ProjectEntity,
    earlier: ReadonlySet<string> | null = null,
  ): Promise<RequirementResult[]> {
    const current = await this.projects.findOne({
      where: { id: project.id },
      select: { id: true, codeVersionId: true, intakeAnswers: true },
    });
    if (current)
      Object.assign(project, {
        codeVersionId: current.codeVersionId,
        intakeAnswers: current.intakeAnswers,
      });
    const intent = project.intakeAnswers.intent;
    if (!intent || effectiveKind(intent) === 'website') return [];
    const requirements = activeRequirements(intent).filter((r) => !earlier?.has(r.id));
    if (!requirements.length) return [];
    return this.intent.verification(
      project.id,
      project.codeVersionId,
      requirements,
      project.userId,
      await this.code.readFiles(project.id),
      project,
    );
  }

  /**
   * APP-INTENT-PLAN AD3/AD6: the features a build turn acts on. A first build reads what `start_building` saved; a later
   * turn reads the owner's message ("add a shop" is a request there, so it counts as explicit unless hedged). A store
   * the site already has needs nothing.
   */
  async featuresFor(
    project: ProjectEntity,
    triggerText: string,
    firstBuild: boolean,
  ): Promise<ResolvedFeature[]> {
    const detected = firstBuild
      ? (project.intakeAnswers.features ?? [])
      : scanFeatureIntents(triggerText).intents;
    if (!firstBuild && !isHedged(triggerText)) {
      for (const intent of detected) {
        if (intent.feature === 'store') {
          intent.strength = 'explicit';
        }
      }
    }
    if (detected.length === 0) {
      return [];
    }
    const hasStore = detected.some((intent) => intent.feature === 'store')
      ? /"products"/.test((await this.code.readFiles(project.id)).get(APP_SCHEMA_PATH) ?? '')
      : false;
    return this.intent.resolve(
      project.userId,
      detected.filter(
        (intent) =>
          !(intent.feature === 'store' && hasStore) &&
          (!this.config.get('core').INTERACTIVE_APPS_ENABLED ||
            !project.intakeAnswers.intent?.requirements.length ||
            intent.feature === 'store'),
      ),
    );
  }

  /** AD4/AD5 after the reply: the honest line for what wasn't set up, the store offer, or a retry when it failed. */
  featureFollowUp(
    features: readonly ResolvedFeature[],
    state: RunToolState,
    writer: AgentWriter,
  ): void {
    // BQ9: "your shop is built with ordering paused" only once it was built; otherwise the retry line below says it.
    const builtStore = state.succeededTools.has('add_feature');
    const notice = featureNoticeText(
      features.filter(
        (feature) => builtStore || feature.feature !== 'store' || feature.status !== 'needs_plan',
      ),
      supportEmailOf(this.config.get('mail')),
    );
    if (notice) {
      writeText(writer, notice);
    }
    const store = features.find(
      (feature) =>
        feature.feature === 'store' &&
        (feature.status === 'ready' || feature.status === 'needs_plan'),
    );
    if (!store || builtStore || state.presentedOptions) {
      return;
    }
    // The chat shows no chips, so the offer and the retry are said in words the owner can send back.
    writeText(
      writer,
      store.strength === 'explicit'
        ? `I couldn't set up the shop this time. Say "Add an online store to my project" and I'll try again.`
        : `Want customers to order online too? Say "${OFFER_STORE_CHIP}" and I'll add a shop.`,
    );
  }

  /**
   * BUILDER-ENHANCEMENTS EN19: the run that added the shop (once per project) ends with one line pointing the owner to
   * where they put their own product photos, while the products still show stock photos. EN15.D1: before it, the offer
   * of card payments where Stripe serves the business. No model call.
   */
  async storePhotosFollowUp(
    project: ProjectEntity,
    state: RunToolState,
    writer: AgentWriter,
  ): Promise<void> {
    if (!state.completedSummaries.includes(STORE_ADDED_SUMMARY) || state.presentedOptions) {
      return;
    }
    if (!project.cardPayments && stripeAvailable(project.intakeAnswers.country) !== false) {
      writeText(writer, STORE_CARDS_TEXT);
    }
    const files = await this.code.readFiles(project.id);
    if ((await this.storeContract.stockPhotoCount(project.id, files)) > 0) {
      writeText(writer, STORE_PHOTOS_TEXT);
    }
  }

  /** The first word of the name given at signup, letters only (it goes into a prompt), or null. */
  async ownerFirstName(project: ProjectEntity): Promise<string | null> {
    const owner = await this.projects.manager.findOne(UserEntity, {
      where: { id: project.userId },
      select: { id: true, name: true },
    });
    const first = owner?.name
      ?.trim()
      .split(/\s+/)[0]
      ?.replaceAll(/[^\p{L}'-]/gu, '')
      .slice(0, 30);
    return first || null;
  }
}
