import { S3Client } from '@aws-sdk/client-s3';
import { AppConfigService } from '../config/app-config.service';
import { createDataSource } from '../database/data-source';
import { findOrphanFolders } from '../storage/storage-orphans';
import { StorageService } from '../storage/storage.service';

const BUCKETS = ['assets', 'sites'] as const;

function megabytes(bytes: number): string {
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

/**
 * `pnpm ops:storage-orphans [--delete]` (DATA-DELETION-PLAN X2.1): finds the stored files of sites that no longer
 * exist (accounts deleted before X1 left them behind) under `assets/<id>/` and `sites/<id>/`. A dry run by default:
 * it prints each orphaned folder and its size. With `--delete` it removes them, re-checking each site's row just
 * before. Soft-deleted sites count as existing (they can still be restored); `_library` and other non-site folders
 * are never touched. With `APP_ENV=prod` it reads and deletes real data, so run it only on purpose.
 */
async function main(): Promise<void> {
  const remove = process.argv.includes('--delete');
  const config = new AppConfigService(process.env);
  const { S3_ENDPOINT, S3_REGION, S3_ACCESS_KEY_ID, S3_SECRET_ACCESS_KEY } = config.get('storage');
  const client = new S3Client({
    endpoint: S3_ENDPOINT,
    region: S3_REGION,
    forcePathStyle: true,
    credentials: { accessKeyId: S3_ACCESS_KEY_ID, secretAccessKey: S3_SECRET_ACCESS_KEY },
  });
  const storage = new StorageService(client, config);
  const dataSource = createDataSource();
  await dataSource.initialize();
  try {
    // Folders first, ids second (see `findOrphanFolders`).
    const folders = Object.fromEntries(
      await Promise.all(
        BUCKETS.map(async (bucket) => [bucket, await storage.listFolders(bucket, `${bucket}/`)]),
      ),
    ) as Record<(typeof BUCKETS)[number], string[]>;
    // Raw SQL so soft-deleted rows are included.
    const rows: { id: string }[] = await dataSource.query(`SELECT "id" FROM "projects"`);
    const ids = rows.map((row) => row.id);

    let totalBytes = 0;
    let totalFolders = 0;
    for (const bucket of BUCKETS) {
      const orphans = findOrphanFolders(folders[bucket], ids);
      console.log(
        `\n${bucket}/: ${folders[bucket].length} folders, ${orphans.length} with no site`,
      );
      for (const id of orphans) {
        const prefix = `${bucket}/${id}/`;
        // eslint-disable-next-line no-await-in-loop -- an ops run over a handful of folders, one at a time
        const usage = await storage.prefixUsage(bucket, prefix);
        totalBytes += usage.bytes;
        totalFolders += 1;
        if (!remove) {
          console.log(`  ${prefix}  ${usage.objects} files, ${megabytes(usage.bytes)}`);
          continue;
        }
        // eslint-disable-next-line no-await-in-loop -- re-check right before deleting: never a live site's files
        const [row] = (await dataSource.query(
          `SELECT COUNT(*)::int AS count FROM "projects" WHERE "id" = $1`,
          [id],
        )) as { count: number }[];
        if ((row?.count ?? 0) > 0) {
          console.log(`  ${prefix}  skipped: the site exists now`);
          continue;
        }
        // eslint-disable-next-line no-await-in-loop
        await storage.deletePrefix(bucket, prefix);
        console.log(`  ${prefix}  deleted ${usage.objects} files, ${megabytes(usage.bytes)}`);
      }
    }
    console.log(
      `\n${remove ? 'Deleted' : 'Found'} ${totalFolders} orphaned folders, ${megabytes(totalBytes)}.${
        remove || totalFolders === 0 ? '' : ' Run again with --delete to remove them.'
      }`,
    );
  } finally {
    await dataSource.destroy();
    client.destroy();
  }
}

main().catch((error: unknown) => {
  console.error('Storage orphan check failed', error);
  process.exitCode = 1;
});
