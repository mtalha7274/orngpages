import { CanActivate, type ExecutionContext, Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import type { Request } from 'express';
import type { Repository } from 'typeorm';
import { ProjectEntity } from '../database/entities';
import { updateContext } from '../observability/request-context';
import type { CurrentUserPayload } from './current-user.decorator';

interface RequestWithProject extends Request {
  user?: CurrentUserPayload;
  params: { projectId?: string };
  project?: ProjectEntity;
}

/**
 * Loads `:projectId` scoped to the current user (B3.3.3). Returns 404 — never 403 — when the project
 * doesn't exist *or* belongs to someone else, so ownership is never revealed to a prober. Runs after
 * `JwtAuthGuard` in the guard order (see B3.3.4): `req.user` must already be set.
 *
 * TODO Phase 2: team accounts (multiple users sharing one project, with roles) would replace this
 * single-owner `userId` match with a membership lookup — every route behind this guard would keep working
 * unchanged as long as the membership check still resolves to at most one `ProjectEntity`.
 */
@Injectable()
export class ProjectOwnerGuard implements CanActivate {
  constructor(
    @InjectRepository(ProjectEntity) private readonly projects: Repository<ProjectEntity>,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<RequestWithProject>();
    const projectId = request.params.projectId;
    if (!request.user || !projectId) {
      throw new NotFoundException();
    }
    const project = await this.projects.findOne({
      where: { id: projectId, userId: request.user.id },
    });
    if (!project) {
      throw new NotFoundException();
    }
    request.project = project;
    updateContext({ projectId: project.id });
    return true;
  }
}
