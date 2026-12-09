import {
  MCP_SCOPES,
  McpConnectingRequestSchema,
  type McpConnectionsResponse,
  McpOwnerRequestSchema,
} from '@repo/shared/mcp';
import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  UseGuards,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, IsNull, type Repository } from 'typeorm';
import { CurrentUser, type CurrentUserPayload } from '../../auth/current-user.decorator';
import { NoImpersonation } from '../../auth/no-impersonation.decorator';
import {
  McpGrantEntity,
  McpGrantProjectEntity,
  ProjectEntity,
  UserEntity,
} from '../../database/entities';
import { McpEnabledGuard } from '../mcp-enabled.guard';
import { McpOAuthService } from './oauth.service';

/** MCP-SERVER-PLAN 4.2: Account → Connected apps. The owner's live connections, and Revoke. */
@UseGuards(McpEnabledGuard)
@Controller('mcp-connections')
export class McpConnectionsController {
  constructor(
    @InjectRepository(McpGrantEntity) private readonly grants: Repository<McpGrantEntity>,
    @InjectRepository(McpGrantProjectEntity)
    private readonly grantProjects: Repository<McpGrantProjectEntity>,
    @InjectRepository(ProjectEntity) private readonly projects: Repository<ProjectEntity>,
    @InjectRepository(UserEntity) private readonly users: Repository<UserEntity>,
    private readonly oauth: McpOAuthService,
  ) {}

  @Get()
  async list(@CurrentUser() user: CurrentUserPayload): Promise<McpConnectionsResponse> {
    const grants = await this.grants.find({
      where: { userId: user.id, revokedAt: IsNull() },
      relations: { client: true },
      order: { createdAt: 'DESC' },
    });
    const links = grants.length
      ? await this.grantProjects.find({ where: { grantId: In(grants.map((grant) => grant.id)) } })
      : [];
    const names = links.length
      ? await this.projects.find({
          where: {
            id: In([...new Set(links.map((link) => link.projectId))]),
            userId: user.id,
            deletedAt: IsNull(),
          },
          select: { id: true, name: true },
        })
      : [];
    const byId = new Map(names.map((project) => [project.id, project.name]));
    return {
      connections: grants.map((grant) => ({
        id: grant.id,
        appName: grant.client.name,
        logoUri: grant.client.logoUri,
        scopes: grant.scopes.map((id) => ({ id, label: MCP_SCOPES[id].label })),
        allProjects: grant.allProjects,
        projects: links
          .filter((link) => link.grantId === grant.id && byId.has(link.projectId))
          .map((link) => ({ id: link.projectId, name: byId.get(link.projectId)! })),
        createdAt: grant.createdAt.toISOString(),
        lastUsedAt: grant.lastUsedAt?.toISOString() ?? null,
      })),
    };
  }

  /**
   * MCP-FIRST-PLAN MF3.4: the builder's connect card was opened in this project, so the consent page pre-ticks it for
   * the next 15 minutes. 404 for a project that isn't the owner's.
   */
  @Post('connecting')
  @HttpCode(204)
  async connecting(@CurrentUser() user: CurrentUserPayload, @Body() body: unknown): Promise<void> {
    const parsed = McpConnectingRequestSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException('Send the projectId.');
    if (!(await this.oauth.rememberConnectingProject(user.id, parsed.data.projectId))) {
      throw new NotFoundException();
    }
  }

  /**
   * What the owner typed on the landing page before signing up, kept for their own AI (`read_messages` and
   * `list_projects` show it; `create_project` clears it). The same column that held it until the email was verified.
   */
  @Put('request')
  @HttpCode(204)
  async request(@CurrentUser() user: CurrentUserPayload, @Body() body: unknown): Promise<void> {
    const parsed = McpOwnerRequestSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException('Send the text, up to 4,000 characters.');
    await this.users.update(user.id, { pendingPrompt: parsed.data.text || null });
  }

  /** Revoke: the connection and every token it has, at once. Our team signed in as the owner can't do it for them. */
  @NoImpersonation()
  @Delete(':id')
  @HttpCode(204)
  async revoke(
    @CurrentUser() user: CurrentUserPayload,
    @Param('id', new ParseUUIDPipe()) id: string,
  ): Promise<void> {
    if (!(await this.oauth.revokeGrant(id, user.id))) {
      throw new NotFoundException();
    }
  }
}
