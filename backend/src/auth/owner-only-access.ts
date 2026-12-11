import { PROJECT_RIGHTS, type ProjectRight } from '@repo/shared';
import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource } from 'typeorm';
import { ProjectEntity } from '../database/entities';
import { ProjectAccess, type ProjectGrant } from '../edition/ports';

/** Every right, as the owner holds them. */
export const ALL_PROJECT_RIGHTS: ReadonlySet<ProjectRight> = new Set(PROJECT_RIGHTS);

/** The owner's grant on a project they own. */
export function ownerGrant(project: ProjectEntity): ProjectGrant {
  return {
    project,
    userId: project.userId,
    owner: true,
    rights: ALL_PROJECT_RIGHTS,
    ownerName: null,
  };
}

/**
 * TEAMS-PLAN TM1: the default `ProjectAccess` (a single-owner install): the owner and nobody else. Deleted projects
 * stay hidden (soft-deleted rows are left out of `find`); restoring one matches its owner itself. The hosted
 * product's teams build on it.
 */
@Injectable()
export class OwnerOnlyAccess extends ProjectAccess {
  constructor(@InjectDataSource() protected readonly source: DataSource) {
    super();
  }

  async grant(userId: string, projectId: string): Promise<ProjectGrant | null> {
    const project = await this.source
      .getRepository(ProjectEntity)
      .findOne({ where: { id: projectId, userId } });
    return project ? ownerGrant(project) : null;
  }

  shared(): Promise<ProjectGrant[]> {
    return Promise.resolve([]);
  }

  members(): Promise<string[]> {
    return Promise.resolve([]);
  }
}
