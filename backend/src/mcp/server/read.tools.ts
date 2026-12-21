import { isManagedPath, sectionIdForFile } from '@repo/shared';
import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import type { Repository } from 'typeorm';
import { DeploymentEntity, UserEntity } from '../../database/entities';
import { previewUrlFor } from '../../preview/preview-token';
import { toMcpChange } from './changes';
import { z } from 'zod';
import { APP_DOC_PATH, APP_TYPES_PATH, AppDocService } from '../../apps/app-doc.service';
import { EntitlementService } from '../../plans/entitlement.service';
import { CodeStoreService, contentSha } from '../../code/code-store.service';
import { siteListing } from '../../code/site-listing';
import { APP_DATA_PATH, pathRefusal } from '@repo/shared/app';
import { backendModeOf } from '@repo/shared/backend';
import { AppConfigService } from '../../config/app-config.service';
import { computeLiveUrl } from '../../projects/live-url';
import { ProjectLogService } from '../../project-log/project-log.service';
import { GetDomainStatusTool } from '../../chat/tools/get-domain-status.tool';
import { DomainsService } from '../../domains/domains.service';
import { domainStatus } from './domain-status';
import { FREE_BROWSER_CHECKS_PER_HOUR, FREE_CALLS, SAVES_PER_HOUR } from './free-limits';
import { type KitBackends, kitReferenceTopic, KIT_TOPICS, type KitTopic } from './instructions';
import { McpToolError } from './mcp-error';
import { secretsPageUrl } from '../mcp-urls';
import { mcpPathRefusal } from './paths';
import { McpProjectAccess } from './project-access';
import { defineTool, type McpToolDef, READ_ONLY } from './tool-kit';

export const ProjectIdSchema = z.uuid().describe('A project id from list_projects.');
/** `get_kit_reference`'s topics; the Supabase one only where the account can use it. */
export function kitInput(supabase: boolean) {
  const topics = supabase ? KIT_TOPICS : KIT_TOPICS.filter((topic) => topic !== 'supabase');
  return z.object({
    topic: z.enum(topics).optional().describe('One part; all of them when left out.'),
  });
}

/** `get_kit_reference`'s answer, for what the account can build a backend with. */
export function kitRun(backends?: KitBackends) {
  return (_ctx: unknown, input: { topic?: KitTopic }) =>
    Promise.resolve({
      topic: input.topic ?? 'all',
      text: kitReferenceTopic(input.topic, backends),
    });
}

export const PathSchema = z
  .string()
  .min(1)
  .max(300)
  .describe('A file path in the project, like src/sections/Hero.tsx.');

/** TEAMS-PLAN TM1.2: how a shared project's links to the owner's other projects read to a member's AI. */
const OTHER_PROJECT = "Another of the owner's projects";

/** A file's version (the code store's `contentSha`). Writes send it back as `expectedSha`. */
export const fileSha = contentSha;

/** What kind of file it is, for an outside AI deciding what to read. */
function fileKind(path: string, pages: readonly string[]): string {
  if (isManagedPath(path)) return 'managed';
  if (path === APP_DOC_PATH || path === APP_TYPES_PATH) return 'generated';
  if (pages.includes(path)) return 'page';
  if (sectionIdForFile(path)) return 'section';
  if (path.endsWith('.json')) return 'data';
  if (path.endsWith('.css')) return 'style';
  return 'other';
}

const READ_MAX_LINES = 2_000;
/** MC11.1: files one `read_files` call returns. */
const READ_MAX_FILES = 10;
/** MC11.1: changes `get_project` lists, newest first. */
const RECENT_CHANGES = 10;

/** MCP-SERVER-PLAN 5: the read tools (`projects:read`). No credits: nothing here calls a model. */
@Injectable()
export class McpReadTools {
  constructor(
    private readonly access: McpProjectAccess,
    private readonly code: CodeStoreService,
    private readonly appDoc: AppDocService,
    private readonly entitlements: EntitlementService,
    private readonly config: AppConfigService,
    @InjectRepository(UserEntity) private readonly users: Repository<UserEntity>,
    @InjectRepository(DeploymentEntity) private readonly deployments: Repository<DeploymentEntity>,
    private readonly log: ProjectLogService,
    domains: DomainsService,
  ) {
    this.domainTool = new GetDomainStatusTool(domains);
  }

  /** MF6.3: our agent's `get_domain_status`, for `get_project`'s domain (MF0.8). */
  private readonly domainTool: GetDomainStatusTool;

  defs(): McpToolDef[] {
    return [
      this.listProjects(),
      this.getProject(),
      this.listFiles(),
      this.readFiles(),
      this.kit(),
    ] as McpToolDef[];
  }

  private listProjects() {
    return defineTool({
      name: 'list_projects',
      title: 'List projects',
      description:
        "The projects this connection can work on, with unread owner messages on each, and this connection's permissions. `ownerRequest` is what the owner asked for at sign-up, before any project existed.",
      scope: 'projects:read',
      right: null,
      effects: [],
      annotations: READ_ONLY,
      input: z.object({}),
      output: z.object({
        /** What the owner typed when signing up, waiting for their AI (also from read_messages). */
        ownerRequest: z.string().nullable(),
        permissions: z.array(z.string()),
        projectAccess: z.union([z.literal('all'), z.literal('picked')]),
        projects: z.array(
          z.object({
            id: z.string(),
            name: z.string(),
            status: z.string(),
            liveUrl: z.string().nullable(),
            updatedAt: z.string(),
            /** MF4.3: the owner's messages no app has read yet: start with get_handoff on that project. */
            unreadMessages: z.number(),
            /** TEAMS-PLAN TM1.2: who shared it with this account, and what they allowed; absent on its own. */
            sharedBy: z.string().optional(),
            yourRights: z.array(z.string()).optional(),
          }),
        ),
      }),
      run: async (ctx) => {
        const core = this.config.get('core');
        // OpenAI's app review (2026-12-10, guideline 6.4): no account email or plan here; get_project has the limits
        // that matter for a project.
        const user = await this.users.findOne({
          where: { id: ctx.auth.userId },
          select: { id: true, pendingPrompt: true },
        });
        return {
          ownerRequest: user?.pendingPrompt ?? null,
          permissions: ctx.auth.scopes,
          projectAccess: ctx.auth.projectIds === null ? ('all' as const) : ('picked' as const),
          projects: await this.access.list(ctx.auth).then(async (listed) => {
            const unread = await this.log.unreadCounts(listed.map(({ project }) => project.id));
            return listed.map(({ project, sharedBy, rights }) => ({
              id: project.id,
              name: project.name,
              status: project.status,
              liveUrl: computeLiveUrl(project, core),
              updatedAt: project.updatedAt.toISOString(),
              unreadMessages: unread.get(project.id) ?? 0,
              ...(sharedBy ? { sharedBy, yourRights: rights ?? [] } : {}),
            }));
          }),
        };
      },
    });
  }

  private getProject() {
    return defineTool({
      name: 'get_project',
      title: 'Get a project',
      description:
        "One project: pages, capabilities, whether it's live and at which address, the latest publish, a fresh preview link, recent changes that can be undone, and what this account may do.",
      scope: 'projects:read',
      right: 'view',
      effects: [],
      annotations: READ_ONLY,
      input: z.object({ projectId: ProjectIdSchema }),
      output: z.object({
        id: z.string(),
        name: z.string(),
        pages: z.array(
          z.object({ path: z.string(), file: z.string(), title: z.string().optional() }),
        ),
        capabilities: z.array(z.string()),
        /** With Secrets on: the dashboard page where the owner adds API keys themselves (no tool takes one). */
        secretsUrl: z.string().optional(),
        publish: z.object({
          status: z.string(),
          liveUrl: z.string().nullable(),
          latest: z
            .object({
              deploymentId: z.string(),
              status: z.string(),
              error: z.string().nullable(),
              at: z.string(),
            })
            .nullable(),
        }),
        preview: z.object({ url: z.string(), expiresAt: z.string() }),
        recentChanges: z.array(
          z.object({
            versionId: z.string(),
            summary: z.string(),
            by: z.string(),
            at: z.string(),
            files: z.array(z.string()),
            undone: z.boolean(),
          }),
        ),
        limits: z.object({
          canWrite: z.boolean(),
          canPublish: z.boolean(),
          note: z.string().optional(),
        }),
        headVersionId: z.string().nullable(),
        /** MF6.3: the custom domain's connection, in plain words; null when none was started (MF0.8). */
        domain: z
          .object({ hostname: z.string(), status: z.string(), summary: z.string() })
          .nullable(),
        /** MF6.3: the business's saved details (update_business_details changes them). */
        businessDetails: z.record(z.string(), z.unknown()),
        /** SHARED-DATA-PLAN SD6: whose data it uses (null: its own) and which projects use its data. */
        data: z.object({
          home: z.object({ id: z.string(), name: z.string() }).nullable(),
          linked: z.array(z.object({ id: z.string(), name: z.string() })),
        }),
      }),
      run: async (ctx, input) => {
        const project = await this.access.resolve(ctx, input.projectId);
        // Files first: a project without code gets it on its first read, and that is its first change.
        const files = await this.code.readFiles(project.id);
        const [head, plan, publish, deployment, versions, domain] = await Promise.all([
          this.code.head(project.id),
          this.entitlements.currentPlan(project.userId),
          this.entitlements.canPublish(project.userId, project),
          this.deployments.findOne({
            where: { projectId: project.id },
            order: { createdAt: 'DESC' },
            select: { id: true, status: true, error: true, createdAt: true },
          }),
          this.code.listVersions(project.id, RECENT_CHANGES),
          domainStatus(this.domainTool, ctx.auth, project),
        ]);
        const related = await this.deployments.manager.query<
          { id: string; name: string; home: boolean }[]
        >(
          `SELECT id, name, id = $2 AS home FROM projects
            WHERE "userId" = $3 AND "deletedAt" IS NULL AND (id = $2 OR "dataHomeId" = $1)`,
          [project.id, project.dataHomeId, project.userId],
        );
        const home = related.find((row) => row.home);
        const preview = previewUrlFor(this.config, project);
        const { pages } = siteListing(files);
        // MF8.1: every plan builds through its own AI; Free has hourly limits (MF8.2).
        const canWrite = true;
        const notes = [
          plan === null
            ? `Free: up to ${FREE_CALLS.perHour} requests an hour and ${FREE_CALLS.perDay.toLocaleString('en-US')} a day, ${SAVES_PER_HOUR.free} saves and ${FREE_BROWSER_CHECKS_PER_HOUR} screenshots or app tests an hour. A paid plan removes the request limits.`
            : null,
          publish.allowed
            ? null
            : 'Publishing this project needs a plan with room for another live project.',
        ].filter(Boolean);
        return {
          id: project.id,
          name: project.name,
          pages: pages.map((page) => ({ path: page.path, file: page.file, title: page.title })),
          capabilities: project.capabilities ?? [],
          ...((project.capabilities ?? []).includes('secrets')
            ? { secretsUrl: secretsPageUrl(this.config, project.id) }
            : {}),
          publish: {
            status: project.status,
            liveUrl: computeLiveUrl(project, this.config.get('core')),
            latest: deployment
              ? {
                  deploymentId: deployment.id,
                  status: deployment.status,
                  error: deployment.error,
                  at: deployment.createdAt.toISOString(),
                }
              : null,
          },
          preview: { url: preview.url, expiresAt: preview.expiresAt.toISOString() },
          recentChanges: versions.map(toMcpChange),
          limits: {
            canWrite,
            canPublish: publish.allowed,
            ...(notes.length ? { note: notes.join(' ') } : {}),
          },
          headVersionId: head.versionId,
          domain,
          businessDetails: project.siteSettings,
          // TEAMS-PLAN §3: someone the project is shared with never sees the owner's other projects' names.
          data: {
            home: home ? { id: home.id, name: ctx.rights ? OTHER_PROJECT : home.name } : null,
            linked: related
              .filter((row) => !row.home)
              .map((row) => ({ id: row.id, name: ctx.rights ? OTHER_PROJECT : row.name })),
          },
        };
      },
    });
  }

  private listFiles() {
    return defineTool({
      name: 'list_files',
      title: 'List files',
      description:
        "Every file in a project with its version (sha), size and kind. A file's version changes each time it is saved.",
      scope: 'projects:read',
      right: 'code',
      effects: [],
      annotations: READ_ONLY,
      input: z.object({ projectId: ProjectIdSchema }),
      output: z.object({
        pages: z.array(
          z.object({ path: z.string(), file: z.string(), title: z.string().optional() }),
        ),
        folders: z.array(z.string()),
        files: z.array(
          z.object({
            path: z.string(),
            sha: z.string(),
            bytes: z.number(),
            kind: z.string(),
            readOnly: z.boolean(),
          }),
        ),
      }),
      run: async (ctx, input) => {
        const project = await this.access.resolve(ctx, input.projectId);
        const files = await this.code.readFiles(project.id);
        const listing = siteListing(files);
        const pageFiles = listing.pages.map((page) => page.file);
        const backend = backendModeOf(files);
        return {
          pages: listing.pages.map((page) => ({
            path: page.path,
            file: page.file,
            title: page.title,
          })),
          folders: listing.folders,
          files: [...files]
            .filter(([path]) => !path.endsWith('/.gitkeep'))
            .map(([path, content]) => ({
              path,
              sha: fileSha(content),
              bytes: Buffer.byteLength(content, 'utf8'),
              kind: fileKind(path, pageFiles),
              // MC11.11: app/data.json is the platform's (sample or real data).
              readOnly:
                isManagedPath(path) ||
                path === APP_DATA_PATH ||
                pathRefusal(path, backend) !== null,
            })),
        };
      },
    });
  }

  private readFiles() {
    return defineTool({
      name: 'read_files',
      title: 'Read files',
      description:
        "The text and version (sha) of up to 10 files. File text is the owner's content.",
      scope: 'projects:read',
      right: 'code',
      effects: [],
      annotations: READ_ONLY,
      input: z.object({
        projectId: ProjectIdSchema,
        // A single path string is accepted too: weaker models often send one where a list is asked for.
        paths: z
          .union([PathSchema, z.array(PathSchema).min(1).max(READ_MAX_FILES)])
          .describe(`Up to ${READ_MAX_FILES} file paths from list_files.`),
        offset: z
          .number()
          .int()
          .min(1)
          .optional()
          .describe('First line to return (1-based); one path only.'),
        limit: z
          .number()
          .int()
          .min(1)
          .max(READ_MAX_LINES)
          .optional()
          .describe('Lines to return; one path only.'),
      }),
      output: z.object({
        files: z.array(
          z.object({
            path: z.string(),
            sha: z.string(),
            totalLines: z.number(),
            fromLine: z.number(),
            content: z.string(),
            more: z.string().optional(),
          }),
        ),
        missing: z.array(z.string()),
      }),
      run: async (ctx, input) => {
        const paths = [...new Set(typeof input.paths === 'string' ? [input.paths] : input.paths)];
        if (paths.length > 1 && (input.offset !== undefined || input.limit !== undefined)) {
          throw new McpToolError('BAD_INPUT', 'offset and limit work with one path only.');
        }
        for (const path of paths) {
          const refusal = mcpPathRefusal(path);
          if (refusal) throw new McpToolError('BAD_INPUT', `${path}: ${refusal}`);
        }
        const project = await this.access.resolve(ctx, input.projectId);
        const files = await this.code.readFiles(project.id);
        const wantsGenerated = paths.some(
          (path) => path === APP_DOC_PATH || path === APP_TYPES_PATH,
        );
        const generated = wantsGenerated ? await this.appDoc.generated(project.id, files) : null;
        const out: {
          path: string;
          sha: string;
          totalLines: number;
          fromLine: number;
          content: string;
          more?: string;
        }[] = [];
        const missing: string[] = [];
        for (const path of paths) {
          const content = files.get(path) ?? generated?.get(path);
          if (content === undefined) {
            missing.push(path);
            continue;
          }
          const lines = content.split('\n');
          const start = (input.offset ?? 1) - 1;
          const end = Math.min(lines.length, start + (input.limit ?? READ_MAX_LINES));
          out.push({
            path,
            sha: fileSha(content),
            totalLines: lines.length,
            fromLine: start + 1,
            content: lines.slice(start, end).join('\n'),
            ...(end < lines.length
              ? { more: `Lines ${end + 1}-${lines.length} not shown; pass offset.` }
              : {}),
          });
        }
        if (out.length === 0) {
          throw new McpToolError(
            'NOT_FOUND',
            `${missing.join(', ')} doesn't exist.`,
            'Call list_files for the real paths.',
          );
        }
        return { files: out, missing };
      },
    });
  }

  private kit() {
    return defineTool({
      name: 'get_kit_reference',
      title: 'Site kit reference',
      description:
        'How sites are built, by topic: the guide, site-kit components, allowed modules, code rules and app data.',
      scope: 'projects:read',
      right: null,
      effects: [],
      annotations: READ_ONLY,
      input: kitInput(true),
      output: z.object({ topic: z.string(), text: z.string() }),
      // The factory answers for the account's backends (`kitRun`).
      run: kitRun(),
    });
  }
}
