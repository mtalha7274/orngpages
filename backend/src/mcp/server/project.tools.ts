import { ConflictException, Injectable, Logger } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { type DataSource, IsNull } from 'typeorm';
import { z } from 'zod';
import { AppConfigService } from '../../config/app-config.service';
import { McpGrantProjectEntity, ProjectEntity, UserEntity } from '../../database/entities';
import { EventBus } from '../../events/event-bus.service';
import { ProjectsService } from '../../projects/projects.service';
import { mcpUrls } from '../mcp-urls';
import { McpToolError } from './mcp-error';
import { defineTool, type McpToolDef } from './tool-kit';

/**
 * MCP-SERVER-PLAN MC11.6: a new project from an outside app. Made through `ProjectsService.create`, so the owner's
 * project cap applies; counted as through intake, so the dashboard lists it; added to the connection that made it.
 */
@Injectable()
export class McpProjectTools {
  private readonly logger = new Logger(McpProjectTools.name);

  constructor(
    private readonly projects: ProjectsService,
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly config: AppConfigService,
    private readonly events: EventBus,
  ) {}

  defs(): McpToolDef[] {
    return [this.createProject()] as McpToolDef[];
  }

  private createProject() {
    return defineTool({
      name: 'create_project',
      title: 'Create a project',
      description: 'Make a new, empty project for a new site, added to this connection.',
      scope: 'projects:write',
      right: null,
      effects: ['projects'],
      // `ProjectsService.create` tells the owner's screens itself.
      effectsSentByService: true,
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false,
      },
      limit: { perGrant: 5, perUser: 5, windowSeconds: 3600 },
      input: z.object({
        name: z.string().trim().min(1).max(80).describe("The site's name, usually the business's."),
        tagline: z
          .string()
          .trim()
          .max(120)
          .optional()
          .describe('One line about the business, if the owner gave one.'),
      }),
      output: z.object({
        projectId: z.string(),
        name: z.string(),
        dashboardUrl: z.string(),
      }),
      run: async (ctx, input) => {
        let created: { id: string; name: string };
        try {
          created = await this.projects.create(ctx.auth.userId, { name: input.name });
        } catch (error) {
          if (error instanceof ConflictException) {
            const { message } = error.getResponse() as { message?: string };
            throw new McpToolError(
              'PROJECT_LIMIT',
              message ?? "This account can't have more projects.",
              'Tell the owner; they can delete a project they no longer need.',
            );
          }
          throw error;
        }
        ctx.projectId = created.id;
        ctx.ownerId = ctx.auth.userId;
        await this.dataSource.transaction(async (manager) => {
          const repo = manager.getRepository(ProjectEntity);
          const project = await repo.findOneByOrFail({ id: created.id, deletedAt: IsNull() });
          await repo.update(project.id, {
            // Decided (MC11.6): it counts as through intake, so the dashboard lists it like any other project.
            intakeCompletedAt: new Date(),
            ...(input.tagline
              ? { siteSettings: { ...project.siteSettings, tagline: input.tagline } }
              : {}),
          });
          // The owner's request from sign-up (list_projects, read_messages) is this project now.
          await manager.getRepository(UserEntity).update(ctx.auth.userId, { pendingPrompt: null });
          if (ctx.auth.projectIds !== null) {
            // A connection limited to picked projects gets this one too; an "all projects" one needs nothing.
            await manager
              .getRepository(McpGrantProjectEntity)
              .insert({ grantId: ctx.auth.grantId, projectId: project.id });
          }
        });
        // MF3.8: the owner's open builder or project list opens it. The project is made either way.
        await this.events
          .publish(ctx.auth.userId, {
            type: 'mcp.project.created',
            projectId: created.id,
            name: created.name,
            clientName: ctx.auth.clientName,
          })
          .catch((error: unknown) =>
            this.logger.warn(
              `mcp.project_created_event_failed ${error instanceof Error ? error.message : String(error)}`,
            ),
          );
        return {
          projectId: created.id,
          name: created.name,
          dashboardUrl: `${mcpUrls(this.config).issuer}/projects/${created.id}`,
        };
      },
    });
  }
}
