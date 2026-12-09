import { NotFoundException } from '@nestjs/common';
import type { EntityManager } from 'typeorm';
import { ProjectEntity } from './entities';

/** `SELECT … FOR UPDATE` on the project row (B5.4.2 step 1) — serializes concurrent edits to one project. */
export async function lockProject(
  manager: EntityManager,
  projectId: string,
): Promise<ProjectEntity> {
  const project = await manager
    .createQueryBuilder(ProjectEntity, 'project')
    .setLock('pessimistic_write')
    .where('project.id = :id', { id: projectId })
    .getOne();
  if (!project) {
    throw new NotFoundException();
  }
  return project;
}
