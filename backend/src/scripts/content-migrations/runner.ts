import { readdirSync } from 'node:fs';
import { basename, join } from 'node:path';
import type { DataSource } from 'typeorm';
import { PageSectionEntity } from '../../database/entities';
import type { ContentMigration } from './types';

const BATCH_SIZE = 500;
const MIGRATION_FILE_PATTERN = /^(\d+)-.+\.js$/;

function discoverMigrations(): { order: number; migration: ContentMigration }[] {
  const files = readdirSync(__dirname)
    .map((file) => ({ file, match: MIGRATION_FILE_PATTERN.exec(basename(file)) }))
    .filter((entry): entry is { file: string; match: RegExpExecArray } => entry.match !== null)
    .toSorted((a, b) => Number(a.match[1]) - Number(b.match[1]));

  // eslint-disable-next-line unicorn/prefer-module -- dist-time discovery of sibling compiled migrations
  return files.map(({ file, match }) => ({
    order: Number(match[1]),
    migration: (require(join(__dirname, file)) as { default: ContentMigration }).default,
  }));
}

/**
 * Runs every pending content migration (B5.6.2), oldest first, batching updates so a large table doesn't
 * lock for the whole run. Idempotent: a migration only ever touches rows still at exactly its `fromVersion`,
 * so re-running after a partial failure just picks up where it left off. Invoked by the deploy pipeline
 * right after the TypeORM schema migrations.
 */
export async function runContentMigrations(dataSource: DataSource): Promise<void> {
  const migrations = discoverMigrations();
  const sectionRepo = dataSource.getRepository(PageSectionEntity);

  for (const { migration } of migrations) {
    let migratedInBatch: number;
    do {
      const where = migration.type
        ? { schemaVersion: migration.fromVersion, type: migration.type }
        : { schemaVersion: migration.fromVersion };
      // eslint-disable-next-line no-await-in-loop -- each batch's completion determines whether another is needed
      const rows = await sectionRepo.find({ where, take: BATCH_SIZE });
      migratedInBatch = rows.length;
      // eslint-disable-next-line no-await-in-loop
      await Promise.all(
        rows.map((row) =>
          sectionRepo.update(row.id, {
            content: migration.migrate(row.content) as PageSectionEntity['content'],
            schemaVersion: migration.fromVersion + 1,
          }),
        ),
      );
      if (migratedInBatch > 0) {
        // eslint-disable-next-line no-console
        console.log(
          `content-migrations: migrated ${migratedInBatch} section(s) from v${migration.fromVersion}`,
        );
      }
    } while (migratedInBatch === BATCH_SIZE);
  }
}
