import { SiteSettingsSchema } from '@repo/shared';
import { GetAnalyticsInputSchema } from '@repo/shared/tools';
import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import sharp from 'sharp';
import type { DataSource } from 'typeorm';
import { z } from 'zod';
import { AnalyticsQueryService } from '../../analytics/analytics-query.service';
import { AssetsService } from '../../assets/assets.service';
import { GetAnalyticsTool } from '../../analytics/get-analytics.tool';
import { StartDomainConnectionTool } from '../../chat/tools/start-domain-connection.tool';
import { UpdateSiteSettingsTool } from '../../chat/tools/update-site-settings.tool';
import { lockProject } from '../../database/lock-project';
import { withTx } from '../../database/with-tx';
import { DomainsService } from '../../domains/domains.service';
import { ProjectsService } from '../../projects/projects.service';
import { saveSiteSettings } from '../../projects/save-site-settings';
import { agentToolContext, asToolError, fromAgentResult } from './agent-bridge';
import { McpToolError } from './mcp-error';
import { McpProjectAccess } from './project-access';
import { ProjectIdSchema } from './read.tools';
import { defineTool, type McpCallContext, type McpToolDef, READ_ONLY } from './tool-kit';

/** MC11.Q3: a change that overwrites saved values counts as destructive (ChatGPT's rule). */
const SETTINGS_WRITE = {
  readOnlyHint: false,
  destructiveHint: true,
  idempotentHint: true,
  openWorldHint: false,
};

/**
 * MF6.3: what `update_business_details` takes, as the listing shows it. `SiteSettingsSchema` checks each value, so its
 * rules stay in one place; this only names the fields (its full schema doubled the tool list's size).
 */
const BusinessDetailsInput = z
  .object({
    businessName: z.string(),
    tagline: z.string(),
    phone: z.string(),
    email: z.string(),
    bookingUrl: z.string().describe('https only.'),
    address: z
      .record(z.string(), z.string())
      .describe('line1, line2, city, region, postalCode, country (two letters, like US).'),
    serviceArea: z.string(),
    hours: z
      .array(z.record(z.string(), z.unknown()))
      .describe('One per day: { day: "mon", open: "09:00", close: "17:00", closed: false }.'),
    socials: z
      .record(z.string(), z.string())
      .describe('instagram, facebook, tiktok, youtube, x, linkedin, yelp, google: https links.'),
  })
  .partial()
  .describe('Only the details that change.');

/** The longest SVG `set_site_icon` takes: an icon, not an illustration. */
export const MAX_ICON_SVG = 20_000;

/**
 * What an icon's SVG may not hold: anything that loads or runs something (scripts, other files or pages, embedded
 * HTML, entities). The icon is drawn to a PNG before it's stored, so nothing in it ever reaches a browser; this keeps
 * the renderer from being asked to fetch or expand anything either.
 */
const UNSAFE_SVG =
  /<!DOCTYPE|<!ENTITY|<script|<foreignObject|<image\b|<use\b[^>]*href\s*=\s*["'](?!#)|\bhref\s*=\s*["'](?!#|data:image\/)|url\(\s*["']?(?!#)/i;

/** The owner's AI's SVG as a 512px PNG with its transparency, or a reason it can't be. */
export async function iconPngFromSvg(svg: string): Promise<Buffer> {
  const text = svg.trim();
  if (!/^(<\?xml[^>]*>\s*)?<svg[\s>]/i.test(text) || !/<\/svg>\s*$/i.test(text)) {
    throw new McpToolError('BAD_INPUT', 'svg must be one <svg>…</svg> element.');
  }
  if (UNSAFE_SVG.test(text)) {
    throw new McpToolError(
      'BAD_INPUT',
      'The icon can only draw: no scripts, images, links to other files or embedded HTML.',
    );
  }
  try {
    return await sharp(Buffer.from(text), { density: 384, limitInputPixels: 4096 * 4096 })
      .resize(512, 512, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } })
      .png()
      .toBuffer();
  } catch {
    throw new McpToolError('BAD_INPUT', "That SVG couldn't be drawn. Check that it's valid SVG.");
  }
}

/**
 * MCP-FIRST-PLAN MF6.3: the business's details, the project's name and tagline, its domain and its numbers, through
 * the same code as our agent's `update_site_settings`, `start_domain_connection` and `get_analytics`, and the
 * dashboard's rename.
 */
@Injectable()
export class McpBusinessTools {
  private readonly settingsTool: UpdateSiteSettingsTool;
  private readonly domainTool: StartDomainConnectionTool;
  private readonly analyticsTool: GetAnalyticsTool;

  constructor(
    private readonly access: McpProjectAccess,
    private readonly projects: ProjectsService,
    @InjectDataSource() private readonly dataSource: DataSource,
    domains: DomainsService,
    analytics: AnalyticsQueryService,
    private readonly assets: AssetsService,
  ) {
    this.settingsTool = new UpdateSiteSettingsTool(dataSource);
    this.domainTool = new StartDomainConnectionTool(domains);
    this.analyticsTool = new GetAnalyticsTool(analytics);
  }

  defs(): McpToolDef[] {
    return [
      this.updateBusinessDetails(),
      this.updateProject(),
      this.setSiteIcon(),
      this.connectDomain(),
      this.getAnalytics(),
    ] as McpToolDef[];
  }

  private async project(ctx: McpCallContext, projectId: string) {
    const project = await this.access.resolve(ctx, projectId);
    return project;
  }

  private updateBusinessDetails() {
    return defineTool({
      name: 'update_business_details',
      title: 'Change business details',
      description:
        "The business's saved phone, email, address, hours, booking link and socials, used for Google's listing and leads. Only the fields passed change. Page text is separate, in the site's files.",
      scope: 'projects:write',
      right: 'edit',
      effects: ['settings'],
      annotations: SETTINGS_WRITE,
      input: z.object({
        projectId: ProjectIdSchema,
        settings: BusinessDetailsInput,
      }),
      output: z.object({ summary: z.string(), businessDetails: z.record(z.string(), z.unknown()) }),
      run: async (ctx, input) => {
        const project = await this.project(ctx, input.projectId);
        // The dashboard's and our agent's own rules for each detail (phone, email, hours…).
        const parsed = SiteSettingsSchema.partial().safeParse(input.settings);
        if (!parsed.success) {
          throw new McpToolError(
            'BAD_INPUT',
            parsed.error.issues
              .slice(0, 5)
              .map((issue) => `${issue.path.join('.') || 'settings'}: ${issue.message}`)
              .join('; '),
          );
        }
        if (Object.keys(parsed.data).length === 0) {
          throw new McpToolError('BAD_INPUT', 'Give at least one detail to change.');
        }
        const result = fromAgentResult(
          await this.settingsTool.execute(agentToolContext(ctx, project), {
            settings: parsed.data,
          }),
        ) as { summary: string };
        const saved = await this.access.resolve(ctx, project.id);
        return { summary: result.summary, businessDetails: saved.siteSettings };
      },
    });
  }

  private updateProject() {
    return defineTool({
      name: 'update_project',
      title: 'Rename the project',
      description:
        "The project's name (as the owner's sites list shows it) and its one-line tagline. Page titles and the header are separate, in the site's files.",
      scope: 'projects:write',
      right: 'owner',
      effects: ['meta', 'settings'],
      annotations: SETTINGS_WRITE,
      input: z.object({
        projectId: ProjectIdSchema,
        name: z.string().trim().min(1).max(80).optional(),
        tagline: z.string().trim().max(120).optional(),
      }),
      output: z.object({ name: z.string(), tagline: z.string().nullable() }),
      run: async (ctx, input) => {
        const project = await this.project(ctx, input.projectId);
        if (input.name === undefined && input.tagline === undefined) {
          throw new McpToolError('BAD_INPUT', 'Give a new name, a tagline or both.');
        }
        if (input.name !== undefined && input.name !== project.name) {
          // The dashboard's own rename: it also tells the owner's open "Your sites".
          await asToolError(() => this.projects.updateName(project, input.name!));
        }
        if (input.tagline !== undefined) {
          await withTx(this.dataSource, async (manager) => {
            const locked = await lockProject(manager, project.id);
            await saveSiteSettings(manager, locked, { tagline: input.tagline || undefined });
          });
        }
        const saved = await this.access.resolve(ctx, project.id);
        return { name: saved.name, tagline: saved.siteSettings.tagline ?? null };
      },
    });
  }

  /**
   * The browser tab icon (you, 2026-12-07: an owner's ChatGPT couldn't set it). The dashboard's own path (Settings,
   * Site icon: `ProjectsService.setSiteIcon`), from an SVG the AI draws (stored as a logo image), an image already in
   * the project, or none (the logo or the initials again).
   */
  private setSiteIcon() {
    return defineTool({
      name: 'set_site_icon',
      title: 'Set the browser tab icon',
      description:
        "The live site's browser tab icon (favicon): an svg (a square icon), an uploaded image's imageId, or remove: true. Live after the next publish.",
      scope: 'projects:write',
      right: 'edit',
      effects: ['settings'],
      annotations: SETTINGS_WRITE,
      limit: { perGrant: 20, perUser: 40, windowSeconds: 3600 },
      input: z.object({
        projectId: ProjectIdSchema,
        svg: z
          .string()
          .max(MAX_ICON_SVG)
          .optional()
          .describe('<svg viewBox="0 0 64 64">…</svg>: shapes and text only, square.'),
        imageId: z.string().min(1).max(100).optional(),
        remove: z.literal(true).optional(),
      }),
      output: z.object({ summary: z.string(), iconUrl: z.string().nullable() }),
      run: async (ctx, input) => {
        const project = await this.project(ctx, input.projectId);
        const given = [input.svg !== undefined, input.imageId !== undefined, input.remove === true];
        if (given.filter(Boolean).length !== 1) {
          throw new McpToolError('BAD_INPUT', 'Give one of svg, imageId or remove.');
        }
        let assetId: string | null = null;
        if (input.svg !== undefined) {
          const png = await iconPngFromSvg(input.svg);
          const stored = await asToolError(() =>
            this.assets.importImageBuffer(project.id, png, 'image/png', 'Site icon', 'LOGO'),
          );
          if (!stored) {
            throw new McpToolError(
              'BAD_INPUT',
              "That SVG couldn't be drawn. Check that it's valid SVG.",
            );
          }
          assetId = stored.assetId;
        } else if (input.imageId !== undefined) {
          assetId = input.imageId;
        }
        const icon = await asToolError(() => this.projects.setSiteIcon(project, assetId));
        return {
          summary: icon.icon
            ? 'The tab icon is set. It shows on the live site after the next publish.'
            : `The tab icon is removed: the live site shows ${icon.usesLogo ? 'the logo' : "the site's initials"} after the next publish.`,
          iconUrl: icon.icon?.url ?? null,
        };
      },
    });
  }

  private connectDomain() {
    return defineTool({
      name: 'connect_domain',
      title: 'Connect a domain',
      description:
        'Start connecting a domain the owner already owns. Returns the DNS records to add at their registrar; the project shows the connection status after. Removing a domain is done in the dashboard.',
      scope: 'projects:publish',
      right: 'domains',
      effects: ['domain'],
      annotations: {
        readOnlyHint: false,
        // It replaces a connection started before.
        destructiveHint: true,
        idempotentHint: true,
        openWorldHint: true,
      },
      limit: { perGrant: 5, perUser: 10, windowSeconds: 3600 },
      input: z.object({
        projectId: ProjectIdSchema,
        domain: z
          .string()
          .trim()
          .min(1)
          .max(253)
          .describe('Like poolpros.com or www.poolpros.com.'),
      }),
      output: z.looseObject({
        status: z.string(),
        hostname: z.string(),
        records: z.array(z.unknown()),
      }),
      run: async (ctx, input) => {
        const project = await this.project(ctx, input.projectId);
        // The agent's `guideUrl` is a dashboard path for its chat card; an outside app has get_project.
        const { guideUrl: _guide, ...result } = fromAgentResult(
          await asToolError(
            () =>
              this.domainTool.execute(agentToolContext(ctx, project), {
                domain: input.domain,
              }),
            'Tell the owner; they can also connect it in the dashboard, under Domain.',
          ),
        );
        return result as { status: string; hostname: string; records: unknown[] };
      },
    });
  }

  private getAnalytics() {
    return defineTool({
      name: 'get_analytics',
      title: 'Get visitor numbers',
      description:
        "The live site's visits, visitors, page views, sources, top pages, countries, devices and actions (leads, calls, orders) for a date range.",
      scope: 'projects:read',
      right: 'view',
      effects: [],
      annotations: READ_ONLY,
      input: z.object({ projectId: ProjectIdSchema, ...GetAnalyticsInputSchema.shape }),
      output: z.looseObject({ published: z.boolean() }),
      run: async (ctx, { projectId, ...input }) =>
        fromAgentResult(
          await this.analyticsTool.execute(
            agentToolContext(ctx, await this.project(ctx, projectId)),
            input,
          ),
        ) as { published: boolean },
    });
  }
}
