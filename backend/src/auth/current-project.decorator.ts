import { createParamDecorator, type ExecutionContext } from '@nestjs/common';
import type { ProjectEntity } from '../database/entities';

interface RequestWithProject {
  project?: ProjectEntity;
}

/** Set by `ProjectOwnerGuard` (B3.3.3). Only usable on routes that guard already ran on. */
export const CurrentProject = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): ProjectEntity => {
    const request = ctx.switchToHttp().getRequest<RequestWithProject>();
    if (!request.project) {
      throw new Error('CurrentProject() used on a route without ProjectOwnerGuard');
    }
    return request.project;
  },
);
