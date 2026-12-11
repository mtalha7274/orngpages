import type { ProjectRight } from '@repo/shared';
import type { DataSource } from 'typeorm';
import { ownerGrant } from '../../src/auth/owner-only-access';
import { ProjectEntity } from '../../src/database/entities';
import { ProjectAccess, type ProjectGrant } from '../../src/edition/ports';

/**
 * TEAMS-PLAN TM1.7: a `ProjectAccess` that shares projects by hand, so the core's seam is tested without the hosted
 * memberships. Every shared project's owner is called "Pat".
 */
export class FakeTeamAccess extends ProjectAccess {
  /** `projectId:userId` → rights. */
  readonly shares = new Map<string, Set<ProjectRight>>();
  /** `projectId:userId` of people whose team is paused (TM8.4). */
  readonly pausedTeams = new Set<string>();
  dataSource!: DataSource;

  async grant(userId: string, projectId: string): Promise<ProjectGrant | null> {
    const project = await this.dataSource
      .getRepository(ProjectEntity)
      .findOne({ where: { id: projectId } });
    if (!project || project.deletedAt) return null;
    if (project.userId === userId) return ownerGrant(project);
    const rights = this.shares.get(`${projectId}:${userId}`);
    return rights ? { project, userId, owner: false, rights, ownerName: 'Pat' } : null;
  }

  async shared(userId: string): Promise<ProjectGrant[]> {
    const projectIds = [...this.shares.keys()]
      .filter((key) => key.endsWith(`:${userId}`))
      .map((key) => key.split(':')[0]!);
    const grants = await Promise.all(projectIds.map((id) => this.grant(userId, id)));
    return grants.filter((grant): grant is ProjectGrant => grant !== null);
  }

  override paused(userId: string, projectId: string): Promise<{ ownerName: string | null } | null> {
    return Promise.resolve(
      this.pausedTeams.has(`${projectId}:${userId}`) ? { ownerName: 'Pat' } : null,
    );
  }

  members(projectId: string): Promise<string[]> {
    return Promise.resolve(
      [...this.shares.keys()]
        .filter((key) => key.startsWith(`${projectId}:`))
        .map((key) => key.split(':')[1]!),
    );
  }
}
