import { backendModeOf, REPLACEABLE_BACKEND_STATUSES } from '@repo/shared/backend';
import {
  activeRequirements,
  blockedRequirements,
  leftOutRequirementIds,
  type ProjectIntent,
  type ProjectRequirement,
  usesBuiltInBackend,
} from '@repo/shared/app';
import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { FeatureIntentService } from '../../../apps/feature-intent.service';
import { CodeStoreService } from '../../../code/code-store.service';
import { AppConfigService } from '../../../config/app-config.service';
import { ProjectEntity } from '../../../database/entities';
import { SupabaseBackendService } from '../../../integrations/supabase/supabase-backend.service';
import { BuiltInBackendPolicy } from '../../../platform/built-in-backend.policy';
import { asksForSupabase, needsBackend, needsServer } from '../backend-needs';

/** EXTERNAL-BACKEND-PLAN EB9.4: where one project's sign-in, data and server work live, for one turn of our chat. */
export interface BackendChoice {
  /** `none`: our own is off and nothing asks for theirs. Pages, forms and screens that save nothing. */
  kind: 'built-in' | 'supabase' | 'none';
  /** The chat works on their Supabase. False on a project that has one while the account can't use the feature. */
  tools: boolean;
  /** The Supabase project is there, or on its way. */
  connected: boolean;
}

export const BUILT_IN_CHOICE: BackendChoice = { kind: 'built-in', tools: false, connected: false };

@Injectable()
export class BackendChooser {
  constructor(
    private readonly supabase: SupabaseBackendService,
    private readonly builtIn: BuiltInBackendPolicy,
    private readonly features: FeatureIntentService,
    private readonly config: AppConfigService,
    private readonly code: CodeStoreService,
    @InjectRepository(ProjectEntity) private readonly projects: Repository<ProjectEntity>,
  ) {}

  /** Whether this project could be on its owner's Supabase at all. */
  async possible(project: ProjectEntity): Promise<boolean> {
    // Without app pages nothing in the browser could use it.
    return (
      this.config.get('core').INTERACTIVE_APPS_ENABLED &&
      (await this.supabase.availableFor(project))
    );
  }

  /**
   * The same answer on every turn that asks for the same things, so the tools and the prompt stay the same. With both
   * on, ours stays the default (`BACKEND_INSTRUCTIONS`): theirs is for what only it does, or when the owner names it.
   */
  async choose(
    project: ProjectEntity,
    intent: ProjectIntent | undefined = project.intakeAnswers.intent,
    request = '',
  ): Promise<BackendChoice> {
    const possible = await this.possible(project);
    const row = await this.supabase.find(project.id);
    const connected =
      Boolean(row && !REPLACEABLE_BACKEND_STATUSES.includes(row.status)) ||
      backendModeOf(await this.code.readFiles(project.id)) === 'supabase';
    if (connected) return { kind: 'supabase', tools: possible, connected };
    const builtIn = await this.builtIn.allows(project);
    if (possible) {
      const needed =
        !usesBuiltInBackend(project) &&
        Boolean(intent) &&
        activeRequirements(intent!).some(builtIn ? needsServer : needsBackend);
      if (
        asksForSupabase(request) ||
        (needed && (await this.supabase.blockedReason(project)) === null)
      ) {
        return { kind: 'supabase', tools: true, connected: false };
      }
    }
    return { kind: builtIn ? 'built-in' : 'none', tools: false, connected: false };
  }

  /** What of the owner's requirements can't be made on this project, and what it has for the rest. `without`: they
   * chose to go on without a Supabase. */
  async blocked(
    project: ProjectEntity,
    intent: ProjectIntent,
    { request = '', without = false }: { request?: string; without?: boolean } = {},
  ): Promise<{
    capabilities: Awaited<ReturnType<FeatureIntentService['availableCapabilities']>>;
    missing: ProjectRequirement[];
  }> {
    const capabilities = await this.features.availableCapabilities(project.userId, project);
    const missing = blockedRequirements(intent, capabilities);
    const choice = without ? BUILT_IN_CHOICE : await this.choose(project, intent, request);
    // Payments count as an order request form without one, so they're never missing.
    return {
      capabilities,
      missing: choice.tools ? missing.filter((r) => !needsBackend(r)) : missing,
    };
  }

  /** The owner asks for Supabase after they chose to go on without it: what needed it is asked for again. */
  async takeBack(project: ProjectEntity): Promise<void> {
    const intent = project.intakeAnswers.intent;
    if (!intent) return;
    const leftOut = leftOutRequirementIds(intent);
    const still = intent.requirements.filter((r) => leftOut.has(r.id) && !needsBackend(r));
    if (still.length === leftOut.size) return;
    project.intakeAnswers = {
      ...project.intakeAnswers,
      intent: {
        ...intent,
        approvedRequirementIds: still.map((r) => r.id),
        ...(still.length === 0 ? { alternativeApprovedFor: undefined } : {}),
      },
    };
    await this.projects.update(project.id, { intakeAnswers: project.intakeAnswers });
  }
}
