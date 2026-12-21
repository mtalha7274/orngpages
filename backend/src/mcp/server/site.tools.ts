import { PUBLISH_SAFETY_CODES, PUBLISH_SAFETY_MESSAGES } from '@repo/shared/publish';
import { HttpException, Inject, Injectable } from '@nestjs/common';
import { z } from 'zod';
import { FeatureIntentService } from '../../apps/feature-intent.service';
import { StoreContractService } from '../../apps/store/store-contract';
import {
  EntitlementService,
  FREE_LIMIT_MESSAGE,
  liveLimitMessage,
} from '../../plans/entitlement.service';
import { CodeStoreService } from '../../code/code-store.service';
import { checkSite } from '../../code/tools/code.tools';
import { AppRecordsService } from '../../apps/app-records.service';
import { CheckAppTool } from '../../apps/tools/app.tools';
import { SeoReviewService } from '../../seo/seo-review.service';
import { SeoReviewTool } from '../../seo/seo-review.tool';
import { SupabasePublishCheckService } from '../../integrations/supabase/supabase-publish-check.service';
import { VerifyProjectInputSchema } from '../../apps/tools/verify-project.tool';
import type { ToolResult } from '../../chat/tools/agent-tool.interface';
import { agentToolContext, fromAgentResult } from './agent-bridge';
import { assertBrowserCheckAllowed } from './free-limits';
import { McpRateLimiter } from '../mcp-rate-limiter';
import { AppConfigService } from '../../config/app-config.service';
import { DeploymentsService } from '../../publishing/deployments.service';
import { accessInWords } from './backend.tools';
import { McpToolError } from './mcp-error';
import { McpProjectAccess } from './project-access';
import { ProjectIdSchema } from './read.tools';
import { McpScreenshotBridge } from './screenshot-bridge';
import { defineTool, type McpToolDef, READ_ONLY } from './tool-kit';
import { MCP_WAITS, type McpWaits, pollUntil } from './waits';

const PagePath = z
  .string()
  .regex(/^\/[A-Za-z0-9\-._~/:[\]]*$/)
  .max(300)
  .describe('A page address from get_project, like / or /services.');

/** MCP-SERVER-PLAN 5: the build check, previews, screenshots and publishing. None of them calls a model. */
@Injectable()
export class McpSiteTools {
  constructor(
    private readonly access: McpProjectAccess,
    private readonly code: CodeStoreService,
    private readonly intent: FeatureIntentService,
    private readonly storeContract: StoreContractService,
    private readonly entitlements: EntitlementService,
    private readonly deployments: DeploymentsService,
    private readonly screenshots: McpScreenshotBridge,
    private readonly config: AppConfigService,
    @Inject(MCP_WAITS) private readonly waits: McpWaits,
    records: AppRecordsService,
    seo: SeoReviewService,
    private readonly backend: SupabasePublishCheckService,
    private readonly limiter: McpRateLimiter,
  ) {
    this.appTool = new CheckAppTool(code, records);
    this.seoTool = new SeoReviewTool(seo);
  }

  /** MF6.7: our agent's `check_app` and `seo_review`, folded into `run_check`. */
  private readonly appTool: CheckAppTool;
  private readonly seoTool: SeoReviewTool;

  defs(): McpToolDef[] {
    return [this.runCheck(), this.screenshot(), this.testApp(), this.publish()] as McpToolDef[];
  }

  private runCheck() {
    return defineTool({
      name: 'run_check',
      title: 'Check the site',
      description:
        "Check the saved site the way publishing does and list what to fix, including the app's data and access rules and how it shows on Google (titles, descriptions, headings, alt text).",
      scope: 'projects:read',
      right: 'view',
      effects: [],
      annotations: READ_ONLY,
      limit: { perGrant: 20, perUser: 40, windowSeconds: 60 },
      input: z.object({ projectId: ProjectIdSchema }),
      output: z.object({
        builds: z.boolean(),
        diagnostics: z.array(
          z.object({
            file: z.string().nullable(),
            line: z.number().nullable(),
            column: z.number().nullable(),
            message: z.string(),
          }),
        ),
        problems: z.array(z.string()),
        pages: z.array(z.string()),
        leadForms: z.array(z.string()),
        warning: z.string().optional(),
        codeVersionId: z.string().nullable(),
        /** MF6.7: the app's collections, record counts and who can see what; null when the site has no app. */
        app: z.unknown(),
        /** MF6.7: search titles and descriptions, headings, alt text, business facts, broken links. */
        seo: z.unknown(),
        /** EB4.7: the owner's Supabase: what stops publishing, what to know, who can see what. */
        backend: z.unknown().optional(),
      }),
      run: async (ctx, input) => {
        const project = await this.access.resolve(ctx, input.projectId);
        const agent = agentToolContext(ctx, project);
        const [checked, build, app, seo, backend] = await Promise.all([
          checkSite(
            { store: this.code, intent: this.intent, storeContract: this.storeContract },
            project,
          ),
          this.code.buildCurrent(project.id),
          this.appTool.execute(agent).then((result) => fromAgentResult(result)),
          this.seoTool.execute(agent).then((result) => fromAgentResult(result)),
          this.backend.check(project),
        ]);
        return {
          builds: checked.builds,
          diagnostics: build.diagnostics,
          problems: checked.problems,
          pages: checked.pages,
          leadForms: checked.leadForms,
          ...(typeof checked.warning === 'string' ? { warning: checked.warning } : {}),
          codeVersionId: checked.codeVersionId,
          app: app.hasApp
            ? {
                collections: app.collections as Record<string, number>,
                accessReport: app.accessReport,
              }
            : null,
          seo: {
            findings: seo.findings as Record<string, unknown>[],
            pages: seo.pages as Record<string, unknown>[],
            howToFix:
              "Search titles and descriptions are each page's title and description in site.json. Business facts are update_business_details. Alt text and headings are in the page files.",
          },
          ...(backend
            ? {
                backend: {
                  problems: backend.blocking,
                  warnings: backend.warnings.map((row) => row.message),
                  whoCanSeeWhat: backend.access?.map(accessInWords) ?? null,
                },
              }
            : {}),
        };
      },
    });
  }

  private screenshot() {
    return defineTool({
      name: 'take_screenshot',
      title: 'Screenshot a page',
      description: 'A picture of one page of the saved site at phone or desktop width.',
      scope: 'projects:read',
      right: 'view',
      effects: [],
      annotations: READ_ONLY,
      limit: { perGrant: 10, perUser: 20, windowSeconds: 600 },
      input: z.object({
        projectId: ProjectIdSchema,
        path: PagePath.optional(),
        width: z.enum(['phone', 'desktop', 'both']).optional(),
      }),
      output: z.object({ path: z.string(), widths: z.array(z.string()) }),
      run: async (ctx, input) => {
        const project = await this.access.resolve(ctx, input.projectId);
        await assertBrowserCheckAllowed(
          this.limiter,
          ctx.auth.userId,
          await this.entitlements.currentPlan(project.userId),
        );
        const path = input.path ?? '/';
        const widths = input.width ?? 'both';
        const shot = await this.screenshots
          .capture({ projectId: project.id, path, widths })
          .catch(() => null);
        if (!shot) {
          throw new McpToolError(
            'NOT_AVAILABLE',
            "Screenshots aren't available right now. Try again in a minute.",
          );
        }
        if (shot.reason === 'NO_PAGE') {
          throw new McpToolError(
            'NOT_FOUND',
            `The site has no page at ${path}.`,
            'get_project lists the pages.',
          );
        }
        if (shot.reason === 'BUILD_FAILED') {
          throw new McpToolError(
            'BUILD_FAILED',
            "The saved site doesn't build.",
            'Call run_check for the problems.',
          );
        }
        if (shot.reason === 'NO_BROWSER') {
          throw new McpToolError(
            'NOT_AVAILABLE',
            "Screenshots aren't available right now. Try again in a minute.",
          );
        }
        const images = [
          ...(shot.desktop ? [{ label: 'desktop', data: shot.desktop }] : []),
          ...(shot.phone ? [{ label: 'phone', data: shot.phone }] : []),
        ];
        return {
          kind: 'content' as const,
          content: [
            {
              type: 'text' as const,
              text: `Page ${path}: ${images.map((image) => image.label).join(' and ')}.`,
            },
            ...images.map((image) => ({
              type: 'image' as const,
              data: image.data,
              mimeType: 'image/jpeg',
            })),
          ],
          structured: { path, widths: images.map((image) => image.label) },
        };
      },
    });
  }

  /**
   * MCP-FIRST-PLAN MF6.5: our agent's `verify_project`, run in the worker's browsers. It answers within the wait (25 s);
   * a longer test answers with a `testId` to call again with.
   */
  private testApp() {
    const { journeys, fixtures, roles } = VerifyProjectInputSchema.shape;
    return defineTool({
      name: 'test_app',
      title: 'Test the app',
      description:
        'Test the app as visitors use it, in preview browsers with three signed-in test members: goto, fill, click, select, text, absent, reload and records steps. Test members and their records stay in preview data and are removed afterwards. Answers within 25 seconds, else returns a testId.',
      scope: 'projects:read',
      right: 'edit',
      // MC14.4: it starts a browser job that adds (then removes) preview records, so it isn't read-only.
      effects: ['records'],
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false,
      },
      limit: { perGrant: 10, perUser: 20, windowSeconds: 600 },
      input: z.object({
        projectId: ProjectIdSchema,
        testId: z
          .string()
          .max(40)
          .optional()
          .describe('The testId of a test still running, to get its result; nothing else needed.'),
        journeys: journeys.optional().describe(TEST_APP_HOW),
        fixtures,
        roles,
      }),
      output: z.looseObject({ status: z.enum(['DONE', 'RUNNING']), testId: z.string() }),
      run: async (ctx, input) => {
        const project = await this.access.resolve(ctx, input.projectId);
        if (input.testId) {
          const found = await this.screenshots.testState(input.testId, {
            projectId: project.id,
            userId: ctx.auth.userId,
          });
          return testAnswer(input.testId, found);
        }
        if (!input.journeys) {
          throw new McpToolError('BAD_INPUT', 'Give the journeys to test, or a testId.');
        }
        await assertBrowserCheckAllowed(
          this.limiter,
          ctx.auth.userId,
          await this.entitlements.currentPlan(project.userId),
        );
        const started = await this.screenshots
          .startTest(
            {
              projectId: project.id,
              userId: ctx.auth.userId,
              grantId: ctx.auth.grantId,
              input: { journeys: input.journeys, fixtures: input.fixtures, roles: input.roles },
            },
            this.waits.testMs,
          )
          .catch(() => null);
        if (!started) {
          throw new McpToolError(
            'NOT_AVAILABLE',
            "App tests aren't available right now. Try again in a minute.",
          );
        }
        return testAnswer(started.testId, started);
      },
    });
  }

  private publish() {
    return defineTool({
      name: 'publish_project',
      title: 'Publish',
      description:
        'Publish the saved site so it goes live, replacing the live version; waits up to about 20 seconds for the result. Needs confirm: true.',
      scope: 'projects:publish',
      right: 'publish',
      effects: ['publish'],
      // It replaces the live version (MC11.Q3: overwriting is destructive).
      annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: false,
        openWorldHint: true,
      },
      limit: { perGrant: 5, perUser: 20, windowSeconds: 3600 },
      input: z.object({ projectId: ProjectIdSchema, confirm: z.literal(true) }),
      output: z.object({
        deploymentId: z.string().nullable(),
        /** MC11.7: LIVE, FAILED, IN_PROGRESS (still going after the wait) or HELD_FOR_REVIEW. */
        status: z.string(),
        liveUrl: z.string().nullable(),
        message: z.string().optional(),
      }),
      run: async (ctx, input) => {
        const project = await this.access.resolve(ctx, input.projectId);
        // The editor's rules, unchanged: the plan's live projects, then readiness and the safety check in `create`.
        const entitlement = await this.entitlements.canPublish(project.userId, project);
        if (!entitlement.allowed) {
          throw new McpToolError(
            'PUBLISH_REFUSED',
            entitlement.liveLimit !== undefined
              ? liveLimitMessage(entitlement.liveLimit)
              : FREE_LIMIT_MESSAGE,
            'Tell the owner; they decide in the editor.',
          );
        }
        try {
          const created = await this.deployments.create(project, 'OWNER', ctx.auth.userId);
          // MC11.7: wait for the result, as our agent's publish_site does.
          const latest = await pollUntil(
            () => this.deployments.getForOwner(created.id, project.userId),
            (deployment) => deployment.status === 'LIVE' || deployment.status === 'FAILED',
            this.waits.publishMs,
            this.waits.pollMs,
          );
          if (latest.status === 'FAILED') {
            return {
              deploymentId: latest.id,
              status: 'FAILED',
              liveUrl: null,
              message: "Publishing failed on our side. The live version, if any, wasn't changed.",
            };
          }
          return {
            deploymentId: latest.id,
            status: latest.status === 'LIVE' ? 'LIVE' : 'IN_PROGRESS',
            liveUrl: latest.url,
          };
        } catch (error) {
          if (!(error instanceof HttpException)) throw error;
          const response = error.getResponse() as { code?: string; message?: string };
          if (response.code === PUBLISH_SAFETY_CODES.held) {
            return {
              deploymentId: null,
              status: 'HELD_FOR_REVIEW',
              liveUrl: null,
              message: PUBLISH_SAFETY_MESSAGES.held,
            };
          }
          throw new McpToolError(
            'PUBLISH_REFUSED',
            response.code === PUBLISH_SAFETY_CODES.blocked
              ? PUBLISH_SAFETY_MESSAGES.blocked
              : (response.message ?? "This project can't be published right now."),
            "Don't retry or change the site to get past this; tell the owner.",
          );
        }
      },
    });
  }
}

/** MF6.5: how to write journeys, short (our agent's `verify_project` says the same at length). */
const TEST_APP_HOW =
  'Actors 0, 1 and 2 are signed-in test members, each in a browser. Steps: goto (target: a path), fill (target: label or selector; value), click (target: button or link text), select, file, text (value must show), absent (value must not show), reload, records (target: collection; count). Each journey needs a text, absent or records check. Fixtures add records first; {{actors.1.id}} and {{fixtures.0.id}} are replaced.';

/** A test's answer: the agent's result when done (`verify_project` worded for `test_app`), else where it is. */
function testAnswer(
  testId: string,
  found:
    | { state: 'done'; result: ToolResult }
    | { state: 'running' }
    | { state: 'failed' }
    | { state: 'unknown' },
): { status: 'DONE' | 'RUNNING'; testId: string } & Record<string, unknown> {
  if (found.state === 'running') {
    return {
      status: 'RUNNING',
      testId,
      next: 'Still testing. Call test_app again with this testId in about 20 seconds.',
    };
  }
  if (found.state === 'unknown') {
    throw new McpToolError(
      'NOT_FOUND',
      'No test with that id on this project (results are kept 15 minutes).',
      'Run the test again with its journeys.',
    );
  }
  if (found.state === 'failed') {
    throw new McpToolError(
      'NOT_AVAILABLE',
      'The test stopped on our side before it finished.',
      "Nothing was changed; it's safe to run it again.",
    );
  }
  const reworded = JSON.parse(
    JSON.stringify(found.result).replaceAll('verify_project', 'test_app'),
  ) as ToolResult;
  return { status: 'DONE', testId, ...fromAgentResult(reworded) };
}
