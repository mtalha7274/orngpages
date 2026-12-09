import type { ChatCard } from '@repo/shared/agent';
import { PUBLISH_SAFETY_CODES, PUBLISH_SAFETY_MESSAGES } from '@repo/shared/publish';
import { PublishSiteInputSchema, type PublishSiteInput } from '@repo/shared/tools';
import { Injectable } from '@nestjs/common';
import {
  EntitlementService,
  FREE_LIMIT_MESSAGE,
  liveLimitMessage,
} from '../../plans/entitlement.service';
import { PlanPricing } from '../../edition/ports';
import { DeploymentsService } from '../../publishing/deployments.service';
import { PublishReadinessService } from '../../publishing/publish-readiness.service';
import { AgentTool } from './agent-tool.decorator';
import type { AgentTool as IAgentTool, ToolContext, ToolResult } from './agent-tool.interface';

const POLL_MS = 500;
const WAIT_BUDGET_MS = 20_000;

/**
 * SECURITY-FIXES-PLAN SF1.4: the scam check held or blocked this publish. The result says it plainly, so the agent
 * tells the owner once and neither retries nor changes the site to get past the check. Never says which rule.
 */
function safetyStop(error: unknown): ToolResult | null {
  const response =
    error &&
    typeof error === 'object' &&
    'getResponse' in error &&
    typeof error.getResponse === 'function'
      ? (error.getResponse() as { code?: string })
      : null;
  if (response?.code === PUBLISH_SAFETY_CODES.held) {
    return {
      ok: true,
      status: 'HELD_FOR_REVIEW',
      message: PUBLISH_SAFETY_MESSAGES.held,
      instructions:
        "Tell the owner this once, in these words or close to them. Don't call publish_site again and don't change the site to get past the review: our team decides, and the owner gets an email when it's live. Their live version, if any, is unchanged.",
    };
  }
  if (response?.code === PUBLISH_SAFETY_CODES.blocked) {
    return {
      ok: false,
      error: {
        code: 'BLOCKED_FOR_SAFETY',
        message: PUBLISH_SAFETY_MESSAGES.blocked,
        hint: "Tell the owner this once. Don't retry and don't change the site to get past it; if they think it's a mistake, they contact us.",
      },
    };
  }
  return null;
}

/** B10.6.2. */
@Injectable()
@AgentTool()
export class PublishSiteTool implements IAgentTool<PublishSiteInput> {
  readonly name = 'publish_site';
  readonly description =
    "Publish the owner's site so it goes live at their address. Surfaces any warnings first and waits for the owner's explicit go-ahead before a first publish.";
  readonly input = PublishSiteInputSchema;
  readonly kind = 'action';

  constructor(
    private readonly deployments: DeploymentsService,
    private readonly readiness: PublishReadinessService,
    private readonly entitlements: EntitlementService,
    private readonly pricing: PlanPricing,
  ) {}

  label(): string {
    return 'Publishing your project…';
  }

  async execute(ctx: ToolContext, input: PublishSiteInput): Promise<ToolResult> {
    const project = ctx.project;

    // B13.4: no HTTP guard sits in front of a chat tool, so it checks entitlement itself before doing
    // anything else — same rule `EntitlementGuard` enforces on the `POST .../deployments` route.
    const entitlement = await this.entitlements.canPublish(project.userId, project);
    if (!entitlement.allowed && entitlement.liveLimit !== undefined) {
      return {
        ok: false,
        error: { code: 'LIVE_PROJECT_LIMIT', message: liveLimitMessage(entitlement.liveLimit) },
      };
    }
    if (!entitlement.allowed) {
      return {
        ok: false,
        error: {
          code: 'PAYMENT_REQUIRED',
          message: FREE_LIMIT_MESSAGE,
        },
      };
    }

    const isFirstPublish = project.activeDeploymentId === null;

    const result = await this.readiness.check(project);
    if (result.blocking.length > 0) {
      return {
        ok: false,
        error: {
          code: 'NOT_READY',
          message: result.blocking[0]!,
          hint: 'Fix the blocking issues before publishing.',
        },
      };
    }
    if (
      (result.warnings.length > 0 || isFirstPublish) &&
      !(ctx.explicitPublishIntent || input.confirm)
    ) {
      return {
        ok: true,
        needsConfirmation: true,
        firstPublish: isFirstPublish,
        warnings: result.warnings,
      };
    }

    let created: Awaited<ReturnType<DeploymentsService['create']>>;
    try {
      created = await this.deployments.create(project, 'AI');
    } catch (error) {
      const held = safetyStop(error);
      if (held) {
        return held;
      }
      throw error;
    }
    let latest = created;
    const deadline = Date.now() + WAIT_BUDGET_MS;
    while (Date.now() < deadline && latest.status !== 'LIVE' && latest.status !== 'FAILED') {
      // Sequential by nature: each poll waits on the previous one's outcome.
      // eslint-disable-next-line no-await-in-loop
      await new Promise((resolve) => setTimeout(resolve, POLL_MS));
      // eslint-disable-next-line no-await-in-loop
      latest = await this.deployments.getForOwner(created.id, ctx.user.id);
    }

    if (latest.status === 'FAILED') {
      return {
        ok: false,
        error: {
          code: 'PUBLISH_FAILED',
          message: "Something went wrong publishing. The live version wasn't affected.",
        },
      };
    }
    if (latest.status !== 'LIVE') {
      return { ok: true, status: 'IN_PROGRESS', deploymentId: latest.id };
    }
    return {
      ok: true,
      status: 'LIVE',
      url: latest.url,
      deploymentId: latest.id,
      summary: `Published your project${latest.url ? ` at ${latest.url}` : ''}.`,
    };
  }

  toCard(result: ToolResult): ChatCard | null {
    if (result.ok && result.status === 'LIVE' && typeof result.url === 'string') {
      return { kind: 'publish', url: result.url, publishedAt: new Date().toISOString() };
    }
    if (!result.ok && result.error.code === 'PAYMENT_REQUIRED') {
      // OS0.16: the hosted product's plan; self-hosted there's nothing to buy, so no card.
      const paywall = this.pricing.paywall();
      return paywall && { kind: 'payment_required', ...paywall };
    }
    return null;
  }
}
