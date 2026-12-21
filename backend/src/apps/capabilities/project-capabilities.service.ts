import { BadRequestException, Injectable } from '@nestjs/common';
import { SUPABASE_CAPABILITIES } from '@repo/shared/backend';
import { ASSISTANT_PRODUCT_NAME } from '@repo/shared';
import { InjectRepository } from '@nestjs/typeorm';
import type { Repository } from 'typeorm';
import {
  BUILT_IN_BACKEND,
  CAPABILITIES,
  type CapabilityId,
  RETIRED_CAPABILITIES,
  withRequirements,
} from '@repo/shared/app';
import { AppConfigService } from '../../config/app-config.service';
import { BUILT_IN_BACKEND_OFF, BuiltInBackendPolicy } from '../../platform/built-in-backend.policy';
import { ProjectEntity } from '../../database/entities';
import { OrngBotIntegrationService } from '../../integrations/orngbot/orngbot-integration.service';
import { FeatureIntentService } from '../feature-intent.service';

/** A capability this account can't turn on, said so the owner (or the AI, to the owner) can act on it. */
/**
 * ORNGBOT-CONNECT-PLAN OC2.7: the Chatbot comes on only when the owner connects their OrngBot account and approves it
 * there, which the chat (or a connected AI) can't do for them.
 */
export class ChatbotNeedsConnectError extends BadRequestException {
  constructor() {
    super({
      code: 'CHATBOT_NEEDS_CONNECT',
      message: `The Chatbot comes from the owner's own ${ASSISTANT_PRODUCT_NAME} account: they turn it on with "Connect ${ASSISTANT_PRODUCT_NAME}" in the project's Chatbot tab and approve it there. Tell them to do that; it can't be turned on from here.`,
    });
  }
}

export class CapabilityUnavailableError extends BadRequestException {
  constructor(readonly capability: CapabilityId) {
    super({
      code: 'CAPABILITY_UNAVAILABLE',
      message: RETIRED_CAPABILITIES.includes(capability)
        ? `${CAPABILITIES[capability].label} isn't offered any more. Orders can come in as requests through a form instead.`
        : `${CAPABILITIES[capability].label} isn't available on this account yet.`,
    });
  }
}

export class CapabilityOnSupabaseError extends BadRequestException {
  constructor() {
    super({
      code: 'CAPABILITY_UNAVAILABLE',
      message:
        "This project keeps its accounts and files in the owner's Supabase, so Users and File storage stay off here.",
    });
  }
}

/** EXTERNAL-BACKEND-PLAN EB8: our own database, sign-in and files are switched off for this account's new projects. */
export class BuiltInBackendOffError extends BadRequestException {
  constructor() {
    super(BUILT_IN_BACKEND_OFF);
  }
}

/** SHARED-DATA-PLAN: capabilities that are the data itself, which a linked project shares with its home. */
const DATA_CAPABILITIES: ReadonlySet<CapabilityId> = new Set(['database', 'users', 'files']);

/** CAPABILITIES-PLAN CB2: what a project has on, what its account may turn on, and turning one on. */
@Injectable()
export class ProjectCapabilitiesService {
  constructor(
    @InjectRepository(ProjectEntity) private readonly projects: Repository<ProjectEntity>,
    private readonly intent: FeatureIntentService,
    private readonly orngbot: OrngBotIntegrationService,
    private readonly config: AppConfigService,
    private readonly builtIn: BuiltInBackendPolicy,
  ) {}

  /** The account's platform features, in capability terms (apps flag, interactive apps, store entitlement). */
  async available(
    userId: string,
    project?: { capabilities?: readonly CapabilityId[] | null; dataHomeId?: string | null },
  ): Promise<CapabilityId[]> {
    const platform = await this.intent.availableCapabilities(userId, project);
    // Leads need nothing beyond the site's own forms: every account has them. So do Analytics and SEO (AS0.4).
    const ids: CapabilityId[] = ['leads', 'analytics', 'seo'];
    if (platform.includes('data')) ids.push('database');
    // EB8: functions on the owner's Supabase read them too, so they stay when our own database is off.
    if (this.config.get('core').INTERACTIVE_APPS_ENABLED) ids.push('secrets');
    if (platform.includes('accounts')) ids.push('users');
    if (platform.includes('files')) ids.push('files');
    // STORE-RETURN-PLAN: the store is back on every account that can build it (ordering pauses without a plan). The
    // US candle golden run (2026-10-23) asked to turn it on with enable_capability, was told it isn't available, and
    // built nothing.
    if (platform.includes('store')) ids.push('store');
    // ORNGBOT-CONNECT-PLAN OC2.7: wherever the server runs OrngBot; it comes on by connecting the owner's account.
    if (this.orngbot.available()) ids.push('chatbot');
    // AI-KEYS-PLAN AK0.1, AK6.4: AI in the app on every plan, wherever the server has it and interactive apps on
    // (useAI runs on app pages).
    if (this.config.get('ai').AI_APP_ENABLED && this.config.get('core').INTERACTIVE_APPS_ENABLED)
      ids.push('ai');
    return ids.filter((id) => !RETIRED_CAPABILITIES.includes(id));
  }

  async enabled(projectId: string): Promise<CapabilityId[]> {
    const project = await this.projects.findOne({
      where: { id: projectId },
      select: { id: true, capabilities: true, dataHomeId: true, userId: true },
    });
    const own = project?.capabilities ?? [];
    const home = project?.dataHomeId ? await this.homeOf(project) : null;
    if (!home) return own;
    // SHARED-DATA-PLAN SD4: the data capabilities are the home's (its records, accounts and files).
    return [
      ...own.filter((id) => !DATA_CAPABILITIES.has(id)),
      ...home.capabilities.filter((id) => DATA_CAPABILITIES.has(id)),
    ];
  }

  /** The home whose data a linked project uses (same owner, not deleted); null otherwise. */
  private async homeOf(project: {
    dataHomeId: string | null;
    userId: string;
  }): Promise<Pick<ProjectEntity, 'id' | 'name' | 'capabilities'> | null> {
    if (!project.dataHomeId) return null;
    return this.projects.findOne({
      where: { id: project.dataHomeId, userId: project.userId },
      select: { id: true, name: true, capabilities: true },
    });
  }

  /** Turns these on with what they need. Returns everything that's on now and what this call added. */
  async enable(
    projectId: string,
    userId: string,
    ids: readonly CapabilityId[],
  ): Promise<{ enabled: CapabilityId[]; added: CapabilityId[] }> {
    const wanted = withRequirements(ids);
    // SHARED-DATA-PLAN SD4: a linked project turns data capabilities on in its home (SD0.2); the store stays there.
    const linked = await this.projects.findOne({
      where: { id: projectId },
      select: { id: true, dataHomeId: true, userId: true },
    });
    const home = linked?.dataHomeId ? await this.homeOf(linked) : null;
    if (home) {
      if (wanted.includes('store')) {
        throw new BadRequestException({
          code: 'CAPABILITY_UNAVAILABLE',
          message: `This project uses the data of ${home.name}, so it can't have a store: the shop stays in ${home.name}.`,
        });
      }
      const data = wanted.filter((id) => DATA_CAPABILITIES.has(id));
      if (data.length > 0) await this.enable(home.id, userId, data);
      const rest = wanted.filter((id) => !DATA_CAPABILITIES.has(id));
      const own = rest.length > 0 ? await this.enableOwn(projectId, userId, rest) : null;
      const enabled = await this.enabled(projectId);
      return {
        enabled,
        added: [...(own?.added ?? []), ...data.filter((id) => enabled.includes(id))],
      };
    }
    if (
      wanted.some((id) => SUPABASE_CAPABILITIES.has(id)) &&
      (await this.usesSupabase(projectId))
    ) {
      throw new CapabilityOnSupabaseError();
    }
    return this.enableOwn(projectId, userId, wanted);
  }

  private async usesSupabase(projectId: string): Promise<boolean> {
    const rows = await this.projects.query<unknown[]>(
      `SELECT 1 FROM project_backends WHERE "projectId" = $1`,
      [projectId],
    );
    return rows.length > 0;
  }

  private async enableOwn(
    projectId: string,
    userId: string,
    wanted: readonly CapabilityId[],
  ): Promise<{ enabled: CapabilityId[]; added: CapabilityId[] }> {
    const project = await this.projects.findOne({
      where: { id: projectId },
      select: { id: true, capabilities: true, dataHomeId: true },
    });
    const before = project?.capabilities ?? [];
    const available = await this.available(userId, project ?? undefined);
    const missing = wanted.find((id) => !available.includes(id) && !before.includes(id));
    if (
      missing &&
      BUILT_IN_BACKEND.has(missing) &&
      !(await this.builtIn.allows({
        userId,
        capabilities: before,
        dataHomeId: project?.dataHomeId,
      }))
    )
      throw new BuiltInBackendOffError();
    if (missing) throw new CapabilityUnavailableError(missing);
    const enabled = withRequirements([...before, ...wanted]);
    const added = enabled.filter((id) => !before.includes(id));
    // OC2.7: Chatbot is added by connecting OrngBot (OrngBotIntegrationService.connect), never here.
    if (added.includes('chatbot')) throw new ChatbotNeedsConnectError();
    if (added.length > 0) await this.projects.update(projectId, { capabilities: enabled });
    return { enabled, added };
  }
}
