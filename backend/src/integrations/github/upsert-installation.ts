import type { Repository } from 'typeorm';
import { uuidv7 } from 'uuidv7';
import type { GitHubInstallationEntity } from '../../database/entities';

type InstallationRow = Pick<
  GitHubInstallationEntity,
  'userId' | 'installationId' | 'accountLogin' | 'accountType' | 'suspendedAt'
>;

/**
 * Saves a user's installation, or refreshes it when it's already there. `Repository.upsert` skips the entity's
 * `@BeforeInsert`, so the id would be null; and an id passed to it would overwrite an existing row's id on conflict.
 */
export async function upsertInstallation(
  repo: Repository<GitHubInstallationEntity>,
  row: InstallationRow,
): Promise<void> {
  await repo
    .createQueryBuilder()
    .insert()
    .values({ id: uuidv7(), ...row })
    .orUpdate(
      ['accountLogin', 'accountType', 'suspendedAt', 'updatedAt'],
      ['userId', 'installationId'],
    )
    .execute();
}
