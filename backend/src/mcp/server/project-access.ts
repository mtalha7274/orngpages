import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, IsNull, type Repository } from 'typeorm';
import { ProjectEntity } from '../../database/entities';
import type { McpAuth } from '../oauth/oauth.service';
import { projectNotFound } from './mcp-error';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * MCP-SERVER-PLAN 4.4: the only way an MCP tool turns a project id into a project. It must exist, not be deleted,
 * belong to the connection's account now, and be in the grant. Anything else is the same `NOT_FOUND`.
 */
@Injectable()
export class McpProjectAccess {
  constructor(
    @InjectRepository(ProjectEntity) private readonly projects: Repository<ProjectEntity>,
  ) {}

  async resolve(auth: McpAuth, projectId: unknown): Promise<ProjectEntity> {
    if (typeof projectId !== 'string' || !UUID_RE.test(projectId)) throw projectNotFound();
    if (auth.projectIds !== null && !auth.projectIds.includes(projectId)) throw projectNotFound();
    const project = await this.projects.findOne({
      where: { id: projectId, userId: auth.userId, deletedAt: IsNull() },
    });
    if (!project) throw projectNotFound();
    return project;
  }

  /** The projects this connection may reach, newest first. */
  async list(auth: McpAuth): Promise<ProjectEntity[]> {
    if (auth.projectIds !== null && auth.projectIds.length === 0) return [];
    return this.projects.find({
      where: {
        userId: auth.userId,
        deletedAt: IsNull(),
        ...(auth.projectIds === null ? {} : { id: In(auth.projectIds) }),
      },
      order: { updatedAt: 'DESC' },
    });
  }
}
