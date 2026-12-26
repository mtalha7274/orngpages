import {
  APP_CAPABILITIES,
  type CapabilityId,
  AppAuthSchema,
  AppSchemaSchema,
  AppActionsSchema,
  type FeatureIntent,
  type FeatureStatus,
  type RequirementResult,
  type ProjectRequirement,
  UMBRELLA_REQUIREMENT_ID,
  type ResolvedFeature,
  resolveFeatures,
} from '@repo/shared/app';
import { Injectable } from '@nestjs/common';
import { EntitlementService } from '../plans/entitlement.service';
import { AppDbService } from './app-db.service';
import { AppConfigService } from '../config/app-config.service';
import { BuiltInBackendPolicy } from '../platform/built-in-backend.policy';
import { verificationKey } from './runtime/runtime-state';

/**
 * The catch-all requirement (`requested-behavior`, the whole first message) repeats what the specific requirements
 * say. Once those pass and together need everything it needs, it passes too: a single journey proving accounts,
 * data, actions and realtime at once was more than a model could write (Kindred, 2026-10-16).
 */
export function withUmbrellaCovered(
  requirements: readonly ProjectRequirement[],
  results: RequirementResult[],
): RequirementResult[] {
  const umbrella = results.find((r) => r.id === UMBRELLA_REQUIREMENT_ID);
  const rest = results.filter((r) => r.id !== UMBRELLA_REQUIREMENT_ID);
  const needs = requirements.find((r) => r.id === UMBRELLA_REQUIREMENT_ID)?.capabilities ?? [];
  if (!umbrella || umbrella.status !== 'incomplete' || rest.length === 0) return results;
  const covered = new Set(
    requirements.filter((r) => r.id !== UMBRELLA_REQUIREMENT_ID).flatMap((r) => r.capabilities),
  );
  if (!rest.every((r) => r.status === 'verified') || !needs.every((c) => covered.has(c)))
    return results;
  return results.map((r): RequirementResult =>
    r === umbrella
      ? {
          ...r,
          status: 'verified',
          evidence: [`covered by ${rest.map((item) => item.id).join(', ')}`],
          ...(r.capabilities
            ? { capabilities: { ...r.capabilities, verified: r.capabilities.supported } }
            : {}),
        }
      : r,
  );
}

/** Store statuses a build can act on: the built-in store (`ready`; `needs_plan` builds it with ordering paused and an
 * upgrade line, BQ9) or the order request form (`order_form`, OFFER-PLAN OF1.12). */
export const BUILDABLE_STORE_STATUSES: readonly FeatureStatus[] = [
  'ready',
  'needs_plan',
  'order_form',
];

/** EXTERNAL-BACKEND-PLAN EB8: what an app does on our own database, sign-in and storage, and can't while they're off. */
export const NEEDS_BUILT_IN: ReadonlySet<string> = new Set([
  'accounts',
  'data',
  'actions',
  'files',
  'realtime',
]);

/**
 * APP-INTENT-PLAN AD1–AD3: an owner's idea, read by the model and the phrase scan, then decided in code against the
 * account's plan. The intake hand-off and every build-lane turn read it from here.
 */
@Injectable()
export class FeatureIntentService {
  constructor(
    private readonly db: AppDbService,
    private readonly entitlements: EntitlementService,
    private readonly config: AppConfigService,
    private readonly builtIn: BuiltInBackendPolicy,
  ) {}

  async verification(
    projectId: string,
    codeVersionId: string | null,
    requirements: ProjectRequirement[],
    userId: string,
    files: Map<string, string>,
    project?: { capabilities?: readonly CapabilityId[] | null; dataHomeId?: string | null },
  ): Promise<RequirementResult[]> {
    const supported = await this.availableCapabilities(userId, project);
    const implemented = this.implementedCapabilities(files);
    return this.db.withDataScope(projectId, 'preview', async (s) => {
      const rows = codeVersionId
        ? await s.manager.query<{ key: string; value: { evidence: string[] } }[]>(
            `SELECT key,value FROM app_runtime_state WHERE "projectId"=$1 AND env='preview' AND kind='verification' AND key LIKE $2`,
            [s.projectId, `${codeVersionId}:%`],
          )
        : [];
      const results: RequirementResult[] = requirements.map((r) => {
        const evidence =
          rows.find((row) => row.key === verificationKey(codeVersionId, r))?.value.evidence ?? [];
        return {
          id: r.id,
          status:
            !r.capabilities.length || r.capabilities.some((c) => !supported.includes(c))
              ? 'unsupported'
              : evidence.length
                ? 'verified'
                : 'incomplete',
          codeVersionId,
          evidence,
          capabilities: {
            requested: r.capabilities,
            supported: r.capabilities.filter((c) => supported.includes(c)),
            implemented: r.capabilities.filter((c) => implemented.includes(c)),
            verified: evidence.length ? r.capabilities.filter((c) => supported.includes(c)) : [],
          },
        };
      });
      return withUmbrellaCovered(requirements, results);
    });
  }
  /** `project`: asked about one, which keeps our own backend if it already uses it (EB8.1). */
  async availableCapabilities(
    userId: string,
    project?: { capabilities?: readonly CapabilityId[] | null; dataHomeId?: string | null },
  ): Promise<(typeof APP_CAPABILITIES)[number][]> {
    const expanded = this.config.get('core').INTERACTIVE_APPS_ENABLED;
    const builtIn = await this.builtIn.allows({ ...project, userId });
    // AI-KEYS-PLAN AK6.4: AI inside the app only where the server has it on.
    const available = expanded
      ? APP_CAPABILITIES.filter(
          (c) =>
            (c !== 'ai' || this.config.get('ai').AI_APP_ENABLED) &&
            (builtIn || !NEEDS_BUILT_IN.has(c)),
        )
      : (['pages'] as (typeof APP_CAPABILITIES)[number][]);
    const [store] = await this.resolve(userId, [
      { feature: 'store', strength: 'explicit', evidence: 'Store capability resolution' },
    ]);
    if (!store || !BUILDABLE_STORE_STATUSES.includes(store.status)) {
      return available.filter((c) => c !== 'store');
    }
    return [...new Set([...available, 'store' as const])];
  }
  private implementedCapabilities(files: Map<string, string>): (typeof APP_CAPABILITIES)[number][] {
    const result: (typeof APP_CAPABILITIES)[number][] = ['pages'];
    const parsed = (path: string): unknown => {
      try {
        return JSON.parse(files.get(path) ?? 'null') as unknown;
      } catch {
        return null;
      }
    };
    const manifest = parsed('site.json') as { pages?: { render?: string }[] } | null;
    if (Array.isArray(manifest?.pages) && manifest.pages.some((p) => p.render === 'app'))
      result.push('interactive');
    if (AppAuthSchema.safeParse(parsed('app/auth.json')).success) result.push('accounts');
    const schema = AppSchemaSchema.safeParse(parsed('app/schema.json'));
    if (
      schema.success &&
      Object.values(schema.data.collections).some((c) => c.kind === 'user-data')
    )
      result.push('data');
    if (schema.success && schema.data.collections.products) result.push('store');
    const actions = AppActionsSchema.safeParse(parsed('app/actions.json'));
    if (actions.success && Object.keys(actions.data.actions).length) result.push('actions');
    const source = [...files]
      .filter(([path]) => /\.[jt]sx?$/.test(path))
      .map(([, content]) => content)
      .join('\n');
    if (/\buseUpload\b/.test(source)) result.push('files');
    if (/\buseLiveQuery\b/.test(source)) result.push('realtime');
    // AK8.1: tasks in app/ai.json, called with useAI.
    if (/\buseAI\b/.test(source) && files.has('app/ai.json')) result.push('ai');
    return result;
  }
  /** AD3: what happens with each feature for this account. */
  async resolve(userId: string, detected: readonly FeatureIntent[]): Promise<ResolvedFeature[]> {
    if (detected.length === 0) {
      return [];
    }
    const plan = await this.entitlements.currentPlan(userId);
    return resolveFeatures({ plan }, detected);
  }
}
