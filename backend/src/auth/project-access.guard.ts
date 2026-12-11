import { PROJECT_RIGHT_ERROR, type ProjectRight } from '@repo/shared';
import {
  CanActivate,
  type ExecutionContext,
  ForbiddenException,
  Injectable,
  NotFoundException,
  SetMetadata,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import type { ProjectEntity } from '../database/entities';
import { ProjectAccess, type ProjectGrant } from '../edition/ports';
import { updateContext } from '../observability/request-context';
import type { CurrentUserPayload } from './current-user.decorator';

export interface RequestWithProject extends Request {
  user?: CurrentUserPayload;
  params: { projectId?: string };
  project?: ProjectEntity;
  /** TEAMS-PLAN TM1: what the person may do in `project`, set with it. */
  projectGrant?: ProjectGrant;
  /** The right the route asked for, so a recheck after a lock asks for the same one. */
  projectRight?: ProjectRight;
}

const RIGHT_KEY = 'projectRight';

/**
 * TEAMS-PLAN TM1: the right a route needs on its `:projectId` (on the handler, else the controller). A route without
 * one is the owner's alone, so a forgotten mark fails closed.
 */
export const NeedsRight = (right: Exclude<ProjectRight, 'owner'>) => SetMetadata(RIGHT_KEY, right);

/** The 403 for a person who sees the project but lacks the right: the dashboard says "Ask the owner". */
export function missingRight(right: ProjectRight): ForbiddenException {
  return new ForbiddenException({
    code: PROJECT_RIGHT_ERROR,
    right,
    message: 'The project’s owner hasn’t given you this. Ask them to turn it on.',
  });
}

/** Throws the 403 unless the request's grant holds `right` (a check inside a handler, like live records). */
export function assertRight(grant: ProjectGrant | undefined, right: ProjectRight): void {
  if (!grant) throw new NotFoundException();
  if (!grant.rights.has(right)) throw missingRight(right);
}

/**
 * Loads `:projectId` for the current person through `ProjectAccess` (B3.3.3, TEAMS-PLAN TM1). 404, never 403, when
 * they can't see the project at all, so a prober learns nothing; 403 with the right's name when they can see it but
 * lack the right. Runs after `JwtAuthGuard` (B3.3.4): `req.user` must be set.
 */
@Injectable()
export class ProjectAccessGuard implements CanActivate {
  constructor(
    private readonly access: ProjectAccess,
    private readonly reflector: Reflector,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<RequestWithProject>();
    const projectId = request.params.projectId;
    if (!request.user || !projectId) {
      throw new NotFoundException();
    }
    const right =
      this.reflector.getAllAndOverride<ProjectRight | undefined>(RIGHT_KEY, [
        context.getHandler(),
        context.getClass(),
      ]) ?? 'owner';
    const grant = await this.access.grant(request.user.id, projectId);
    if (!grant) {
      throw new NotFoundException();
    }
    if (!grant.rights.has(right)) {
      throw missingRight(right);
    }
    request.project = grant.project;
    request.projectGrant = grant;
    request.projectRight = right;
    updateContext({ projectId: grant.project.id });
    return true;
  }
}
