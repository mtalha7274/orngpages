import { createParamDecorator, type ExecutionContext } from '@nestjs/common';
import type { ProjectEntity } from '../database/entities';
import type { ProjectGrant } from '../edition/ports';

interface RequestWithProject {
  project?: ProjectEntity;
  projectGrant?: ProjectGrant;
}

/** Set by `ProjectAccessGuard` (B3.3.3). Only usable on routes that guard already ran on. */
export const CurrentProject = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): ProjectEntity => {
    const request = ctx.switchToHttp().getRequest<RequestWithProject>();
    if (!request.project) {
      throw new Error('CurrentProject() used on a route without ProjectAccessGuard');
    }
    return request.project;
  },
);

/** TEAMS-PLAN TM1: what the signed-in person may do in the route's project (set by `ProjectAccessGuard`). */
export const CurrentGrant = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): ProjectGrant => {
    const request = ctx.switchToHttp().getRequest<RequestWithProject>();
    if (!request.projectGrant) {
      throw new Error('CurrentGrant() used on a route without ProjectAccessGuard');
    }
    return request.projectGrant;
  },
);
