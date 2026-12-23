import { ASSISTANT_PRODUCT_NAME } from '@repo/shared';
import { CAPABILITIES, CapabilityIdSchema } from '@repo/shared/app';
import { HttpException, Injectable } from '@nestjs/common';
import { z } from 'zod';
import { AppRecordsService, MAX_RECORDS_PER_CALL } from '../../apps/app-records.service';
import { ProjectCapabilitiesService } from '../../apps/capabilities/project-capabilities.service';
import { DataLinkService } from '../../apps/data-link/data-link.service';
import { EnableCapabilityTool } from '../../apps/tools/enable-capability.tool';
import {
  ListRecordsTool,
  recordsEnv,
  recordsFailure,
  withImageAliases,
} from '../../apps/tools/app.tools';
import { AppConfigService } from '../../config/app-config.service';
import { BUILT_IN_BACKEND_OFF } from '../../platform/built-in-backend.policy';
import { secretsPageUrl } from '../mcp-urls';
import { agentToolContext, fromAgentResult } from './agent-bridge';
import { McpScopeError, McpToolError } from './mcp-error';
import { McpProjectAccess } from './project-access';
import { ProjectIdSchema } from './read.tools';
import { defineTool, type McpCallContext, type McpToolDef, READ_ONLY } from './tool-kit';

/** MF6.1: past this many removals in one call, the app must say the owner agreed (`confirm: true`). */
export const CONFIRM_REMOVALS_OVER = 20;

const Values = z
  .record(z.string(), z.unknown())
  .describe(
    'Field values by name. Money is whole cents (12.50 is 1250). Images are https links. A relation is the other record id.',
  );

const NOTES = {
  preview:
    "These are in the preview's test data; the published app keeps its own data. The owner can undo it in Database.",
  live: 'The live pages update within a minute. The owner can undo it in Database.',
} as const;

/** A data tool's change is to the project's data, never its files: no lease, no build. */
const DATA_WRITE = {
  readOnlyHint: false,
  destructiveHint: false,
  idempotentHint: false,
  openWorldHint: false,
};

/**
 * MCP-FIRST-PLAN MF6.1 and MF6.2: the site's records and capabilities, through the same services (and for most, the
 * same code) as our agent's `list_records`, `add_records` / `update_records` / `delete_records` and
 * `enable_capability`. The store tools were taken out (you, 2026-12-06).
 */
@Injectable()
export class McpDataTools {
  private readonly listRecordsTool: ListRecordsTool;
  private readonly enableTool: EnableCapabilityTool;

  constructor(
    private readonly access: McpProjectAccess,
    private readonly records: AppRecordsService,
    capabilities: ProjectCapabilitiesService,
    private readonly links: DataLinkService,
    private readonly config: AppConfigService,
  ) {
    this.listRecordsTool = new ListRecordsTool(records);
    this.enableTool = new EnableCapabilityTool(capabilities);
  }

  defs(): McpToolDef[] {
    return [
      this.listRecords(),
      this.changeRecords(),
      this.enableCapability(),
      this.useProjectData(),
    ] as McpToolDef[];
  }

  private async project(ctx: McpCallContext, projectId: string) {
    const project = await this.access.resolve(ctx, projectId);
    return project;
  }

  /**
   * MCP-FIRST-PLAN MF6.6 (MC Q3, you, 2026-12-06): records visitors write (a collection of kind `user-data`: bookings,
   * sign-ups, members' data) reach a connected app only with the opt-in visitor-data permission, like leads. What the
   * owner manages (products, a menu) stays under the ordinary permissions. Live data only (MF6.6.1, you, 2026-12-15):
   * the preview's are the test records the app and the owner made, which an app building the site must see.
   */
  private async assertVisitorData(
    ctx: McpCallContext,
    projectId: string,
    collection: string,
    env: 'preview' | 'live' | undefined,
  ) {
    if (ctx.auth.scopes.includes('contacts:read')) return;
    const schema = await this.records.schema(projectId);
    // Visitor data is the preview's unless live is asked for (`recordsEnv`); the owner's content is one set.
    if (schema?.collections[collection]?.kind !== 'user-data' || env !== 'live') return;
    throw new McpScopeError(
      'contacts:read',
      `${collection}'s live records are what visitors sent, which this connection can't see.`,
      "Work on the preview's test data instead (env: 'preview', the default), or ask the owner to connect again and allow \"contacts:read\" (what visitors sent), if they want you to.",
    );
  }

  /**
   * TEAMS-PLAN TM1.2 (§9 S2): on a project shared with this account, live visitor data (sign-ups, bookings) is the
   * owner's customers' and needs `customers`; the owner's content (products, a menu) and preview data need `edit`.
   * `list_records` gets the same check from our agent's tool.
   */
  private async assertCustomersRight(
    ctx: McpCallContext,
    projectId: string,
    collection: string,
    env: string,
  ): Promise<void> {
    if (env !== 'live' || !ctx.rights || ctx.rights.has('customers')) return;
    // TM8.3: from the saved and the published schema, so a member's AI can't relabel the data first.
    if (!(await this.records.customerData(projectId, collection))) return;
    throw new McpToolError(
      'FORBIDDEN_RIGHT',
      `${collection} holds what this site's visitors sent, which the project's owner hasn't shared with you.`,
      "Work on the preview's test data (env: 'preview') instead, or ask the owner to turn on customers' data for you.",
      { right: 'customers' },
    );
  }

  private listRecords() {
    return defineTool({
      name: 'list_records',
      title: 'List records',
      description:
        "Rows of one of the site's collections (products, a menu, team) with every field and id, in the owner's order. The collections are defined in app/schema.json.",
      scope: 'projects:read',
      right: 'edit',
      effects: [],
      annotations: READ_ONLY,
      input: z.object({ projectId: ProjectIdSchema, ...this.listRecordsTool.input.shape }),
      output: z.looseObject({ env: z.string(), total: z.number(), records: z.array(z.unknown()) }),
      run: async (ctx, { projectId, ...input }) => {
        const project = await this.project(ctx, projectId);
        await this.assertVisitorData(ctx, project.id, input.collection, input.env);
        return fromAgentResult(
          await this.listRecordsTool.execute(agentToolContext(ctx, project), input),
        ) as { env: string; total: number; records: unknown[] };
      },
    });
  }

  private changeRecords() {
    return defineTool({
      name: 'change_records',
      title: 'Change records',
      description: `Add, update and remove records of one collection in one call, saved as one change the owner can undo. All or nothing, up to ${MAX_RECORDS_PER_CALL} records. Removing more than ${CONFIRM_REMOVALS_OVER} needs confirm: true.`,
      scope: 'projects:write',
      right: 'edit',
      effects: ['records'],
      annotations: { ...DATA_WRITE, destructiveHint: true },
      limit: { perGrant: 30, perUser: 60, windowSeconds: 60 },
      input: z.object({
        projectId: ProjectIdSchema,
        collection: z.string().min(1).max(40).describe('A collection name from app/schema.json.'),
        add: z.array(Values).max(MAX_RECORDS_PER_CALL).optional(),
        update: z
          .array(z.object({ id: z.string().min(1), values: Values }))
          .max(MAX_RECORDS_PER_CALL)
          .optional()
          .describe('Only the fields to change.'),
        remove: z.array(z.string().min(1)).max(MAX_RECORDS_PER_CALL).optional(),
        env: z
          .enum(['preview', 'live'])
          .optional()
          .describe(
            "Visitor data only (profiles, messages): 'preview' (default) or 'live'. Content (products) is one set.",
          ),
        confirm: z.boolean().optional(),
      }),
      output: z.looseObject({ changeSetId: z.string(), note: z.string() }),
      run: async (ctx, input) => {
        const project = await this.project(ctx, input.projectId);
        await this.assertVisitorData(ctx, project.id, input.collection, input.env);
        const total =
          (input.add?.length ?? 0) + (input.update?.length ?? 0) + (input.remove?.length ?? 0);
        if (total === 0) {
          throw new McpToolError('BAD_INPUT', 'Give at least one record to add, update or remove.');
        }
        if (total > MAX_RECORDS_PER_CALL) {
          throw new McpToolError(
            'BAD_INPUT',
            `At most ${MAX_RECORDS_PER_CALL} records in one call; this has ${total}.`,
            'Split it into several calls.',
          );
        }
        if ((input.remove?.length ?? 0) > CONFIRM_REMOVALS_OVER && input.confirm !== true) {
          throw new McpToolError(
            'BAD_INPUT',
            `Removing ${input.remove!.length} records at once needs the owner's yes.`,
            'Ask the owner, then call again with confirm: true. To hide a product instead, set "active" to false.',
          );
        }
        try {
          const env = await recordsEnv(this.records, project.id, input.collection, input.env);
          await this.assertCustomersRight(ctx, project.id, input.collection, env);
          const fields = (await this.records.schema(project.id))?.collections[input.collection]
            ?.fields;
          const change = await this.records.change(
            project.id,
            project.userId,
            input.collection,
            {
              remove: input.remove,
              update: input.update,
              add: input.add ? withImageAliases(fields, input.add) : undefined,
            },
            // The outside app is an AI; the change list shows it like our builder's (no migration for a new source).
            { source: 'AI', userId: ctx.auth.userId },
            env,
          );
          return {
            env,
            changeSetId: change.changeSetId,
            added: change.added.map((record) => ({
              id: record.id,
              ...(typeof record.name === 'string' ? { name: record.name } : {}),
              ...(typeof record.slug === 'string' ? { slug: record.slug } : {}),
            })),
            updated: change.updated.map((record) => record.id),
            removed: change.removed.map((record) => record.id),
            note: NOTES[env],
          };
        } catch (error) {
          // `recordsFailure` rethrows anything that isn't a records refusal.
          throw fromAgentResult(recordsFailure(error));
        }
      },
    });
  }

  private enableCapability() {
    return defineTool({
      name: 'enable_capability',
      title: 'Turn on a capability',
      description: `Turn on a capability the site needs: leads (form inbox), database, users (visitor sign-in), files, secrets or ai. One that is already on stays as it is. The chatbot is the owner’s to connect (“Connect ${ASSISTANT_PRODUCT_NAME}” in the Chatbot tab).`,
      scope: 'projects:write',
      right: 'code',
      effects: ['capabilities'],
      annotations: { ...DATA_WRITE, idempotentHint: true },
      input: z.object({
        projectId: ProjectIdSchema,
        // You, 2026-12-06: the store isn't offered to connected apps; they build shops and their screens from records.
        capabilities: z
          .array(CapabilityIdSchema.exclude(['store']))
          .min(1)
          .max(6),
      }),
      output: z.looseObject({
        capabilities: z.array(z.string()),
        added: z.array(z.string()),
        /** With Secrets on: the dashboard page where the owner adds API keys themselves. */
        secretsUrl: z.string().optional(),
      }),
      run: async (ctx, input) => {
        const project = await this.project(ctx, input.projectId);
        const result = fromAgentResult(
          await this.enableTool.execute(agentToolContext(ctx, project), {
            capabilities: input.capabilities,
            reason: '',
          }),
          {
            CAPABILITY_UNAVAILABLE:
              "Tell the owner this part can't be built on their account yet, and build the rest.",
            [BUILT_IN_BACKEND_OFF.code]:
              "If you have create_backend, use it: it makes the project's own Supabase database, or gives the link where the owner approves their account. Then build this part there (get_kit_reference topic supabase). Otherwise tell the owner it can't be built on their account yet. Build the rest, and never fake it.",
          },
        ) as { capabilities: string[]; added: string[]; unlocks?: string[] };
        if (!result.capabilities.includes('secrets')) return result;
        // OpenAI's app review (2026-12-10): our agent's text names its own secret card; here the owner adds keys on
        // the Secrets page, and no tool takes one.
        const secretsUrl = secretsPageUrl(this.config, project.id);
        return {
          ...result,
          unlocks: result.unlocks?.map((line) =>
            line.startsWith(`${CAPABILITIES.secrets.label}:`)
              ? `${CAPABILITIES.secrets.label}: encrypted API keys for the owner's own servers. Never ask for a key in the chat: tell the owner to add it on their Secrets page (secretsUrl).`
              : line,
          ),
          secretsUrl,
        };
      },
    });
  }

  /** SHARED-DATA-PLAN SD6: a second site (a staff dashboard) on another project's data, or back to its own. */
  private useProjectData() {
    const ref = z.object({ id: z.string(), name: z.string() });
    return defineTool({
      name: 'use_project_data',
      title: "Use another project's data",
      description:
        "Make a project use another project's records, visitor accounts and files in the same account (a staff dashboard on a booking app's data), or its own again (homeId null). Its app/*.json data files are replaced to match that project's.",
      scope: 'projects:write',
      right: 'owner',
      effects: ['code', 'records', 'capabilities', 'settings'],
      // It replaces the project's app/*.json data files (MC11.Q3: overwriting is destructive).
      annotations: { ...DATA_WRITE, destructiveHint: true, idempotentHint: true },
      input: z.object({ projectId: ProjectIdSchema, homeId: ProjectIdSchema.nullable() }),
      output: z.looseObject({ home: ref.nullable(), linked: z.array(ref) }),
      run: async (ctx, input) => {
        const project = await this.project(ctx, input.projectId);
        // The connection must be allowed to reach both projects.
        const home = input.homeId ? await this.access.resolve(ctx, input.homeId) : null;
        try {
          const state = home
            ? await this.links.link(project.userId, project.id, home.id)
            : await this.links.unlink(project.userId, project.id);
          return { home: state.home, linked: state.linked };
        } catch (error) {
          if (error instanceof HttpException) {
            const status = error.getStatus();
            throw new McpToolError(
              status === 404 ? 'NOT_FOUND' : status === 409 ? 'CONFLICT' : 'BAD_INPUT',
              error.message,
              'Tell the owner why, in their words. Nothing was changed.',
            );
          }
          throw error;
        }
      },
    });
  }
}
