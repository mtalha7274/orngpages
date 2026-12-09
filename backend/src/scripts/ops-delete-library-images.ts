import { S3Client } from '@aws-sdk/client-s3';
import { AppConfigService } from '../config/app-config.service';
import { createDataSource } from '../database/data-source';
import { StorageService } from '../storage/storage.service';

const PREFIX = 'assets/_library/';

/**
 * `pnpm ops:delete-library-images [--delete]` (OPEN-ISSUES O30): removes the retired templates' shared images
 * (`assets/_library/`, 75 gradient placeholders from the seed). A dry run by default: it counts them and checks
 * that no site's current code points at one. With `--delete`, and only when no site uses them, it removes them.
 * With `APP_ENV=prod` it touches real storage, so run it only on purpose.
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
    const usage = await storage.prefixUsage('assets', PREFIX);
    const users: { projectId: string; path: string }[] = await dataSource.query(
      `SELECT "projectId", "path" FROM "project_files" WHERE "content" LIKE '%/assets/_library/%'`,
    );
    console.log(`${PREFIX}: ${usage.objects} files, ${(usage.bytes / 1024 / 1024).toFixed(1)} MB`);
    if (users.length > 0) {
      console.log(`Still used by ${users.length} site file(s); not deleting:`);
      for (const row of users) {
        console.log(`  ${row.projectId} ${row.path}`);
      }
      process.exitCode = 1;
      return;
    }
    console.log('No site uses them.');
    if (!remove) {
      console.log(
        usage.objects > 0 ? 'Run again with --delete to remove them.' : 'Nothing to delete.',
      );
      return;
    }
    await storage.deletePrefix('assets', PREFIX);
    console.log(`Deleted ${usage.objects} files.`);
  } finally {
    await dataSource.destroy();
    client.destroy();
  }
}

main().catch((error: unknown) => {
  console.error('Library image cleanup failed', error);
  process.exitCode = 1;
});
