import type { ProjectRight } from '@repo/shared';
import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, IsNull, type Repository } from 'typeorm';
import { ProjectEntity } from '../../database/entities';
import { ProjectAccess, type ProjectGrant } from '../../edition/ports';
import type { McpAuth } from '../oauth/oauth.service';
import { McpToolError, projectNotFound } from './mcp-error';
import type { McpCallContext } from './tool-kit';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** A value shaped like a project id (anything else is "not found" without a query). */
export function isProjectId(value: unknown): value is string {
  return typeof value === 'string' && UUID_RE.test(value);
}

/**
 * TEAMS-PLAN TM1.2 (§3): someone a project is shared with reaches it from their own AI only with `code` (a Developer);
 * an Editor works in the dashboard.
 */
export function reachesOverMcp(grant: ProjectGrant): boolean {
  return grant.owner || grant.rights.has('code');
}

/** A project this connection can list: the project, and for a shared one who shared it and the person's rights. */
export interface McpListedProject {
  project: ProjectEntity;
  /** The owner's name for a project someone shared with this account; null for its own. */
  sharedBy: string | null;
  rights: ProjectRight[] | null;
}

/** The refusal for a right the owner hasn't given: what the AI tells the person. */
export function missingMcpRight(grant: ProjectGrant, right: ProjectRight): McpToolError {
  const owner = grant.ownerName ?? 'the owner';
  return new McpToolError(
    'FORBIDDEN_RIGHT',
    right === 'owner'
      ? `Only ${owner}, who owns this project, can do that.`
      : `${owner} hasn't given you this on their project.`,
    `Tell the person you work for; ${owner} can change it in the project's Team settings.`,
    { right },
  );
}

/**
 * MCP-SERVER-PLAN 4.4: the only way an MCP tool turns a project id into a project. It must exist, not be deleted, be
 * the connection's account's or shared with it now (TEAMS-PLAN TM1.2, through `ProjectAccess`), and be in the grant.
 * Anything else is the same `NOT_FOUND`. A shared project also needs the tool's right (`McpToolDef.right`).
 */
@Injectable()
export class McpProjectAccess {
  constructor(
    @InjectRepository(ProjectEntity) private readonly projects: Repository<ProjectEntity>,
    private readonly access: ProjectAccess,
  ) {}

  /**
   * Resolves the call's project and records it on the context (its id, owner and, for someone it's shared with, their
   * rights). `right` defaults to the tool's own.
   */
  async resolve(
    ctx: McpCallContext,
    projectId: unknown,
    right: ProjectRight | null = ctx.right,
  ): Promise<ProjectEntity> {
    const { auth } = ctx;
    if (!isProjectId(projectId)) throw projectNotFound();
    if (auth.projectIds !== null && !auth.projectIds.includes(projectId)) throw projectNotFound();
    const grant = await this.access.grant(auth.userId, projectId);
    if (!grant) throw projectNotFound();
    // Our own chat is part of the dashboard: an Editor uses it, and each tool still asks for its own right (EB9.1).
    if (!ctx.chat && !reachesOverMcp(grant)) throw missingMcpRight(grant, 'code');
    if (right && !grant.rights.has(right)) throw missingMcpRight(grant, right);
    // The first project a call resolves is the one it works on (use_project_data resolves a second, its data home).
    if (ctx.projectId === null) {
      ctx.projectId = grant.project.id;
      ctx.ownerId = grant.project.userId;
      ctx.rights = grant.owner ? null : grant.rights;
    }
    return grant.project;
  }

  /** The projects this connection may reach, newest first: the account's own, then those shared with it. */
  async list(auth: McpAuth): Promise<McpListedProject[]> {
    if (auth.projectIds !== null && auth.projectIds.length === 0) return [];
    const picked = (id: string) => auth.projectIds === null || auth.projectIds.includes(id);
    const [own, shared] = await Promise.all([
      this.projects.find({
        where: {
          userId: auth.userId,
          deletedAt: IsNull(),
          ...(auth.projectIds === null ? {} : { id: In(auth.projectIds) }),
        },
        order: { updatedAt: 'DESC' },
      }),
      this.access.shared(auth.userId),
    ]);
    return [
      ...own.map((project) => ({ project, sharedBy: null, rights: null })),
      ...shared
        .filter((grant) => reachesOverMcp(grant) && picked(grant.project.id))
        .map((grant) => ({
          project: grant.project,
          sharedBy: grant.ownerName ?? 'Another account',
          rights: [...grant.rights],
        })),
    ];
  }

  /**
   * TEAMS-PLAN TM1.2 (§6): Free's call allowance is the owner's. A call on a project someone shared with this
   * account (and which it reaches) isn't counted against the account's own Free hour: members exist only on paid
   * plans. Anything else, including an id it can't reach, counts as before.
   */
  async onSharedProject(userId: string, projectId: string | null): Promise<boolean> {
    if (!isProjectId(projectId)) return false;
    const grant = await this.access.grant(userId, projectId);
    return grant !== null && !grant.owner && reachesOverMcp(grant);
  }
}
