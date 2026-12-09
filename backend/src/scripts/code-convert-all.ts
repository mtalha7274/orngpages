import { NestFactory } from '@nestjs/core';
import { getDataSourceToken } from '@nestjs/typeorm';
import type { DataSource } from 'typeorm';
import { ApiModule } from '../api.module';
import { SELF_HOSTED } from '../edition/self-hosted';
import { CodeStoreService } from '../code/code-store.service';

/** `pnpm code:convert-all` (CODE-SITE-PLAN C4.3): converts every section-era project to code once, recording
 * a MIGRATION version. Idempotent: projects that already have code are skipped. Live deployments are not
 * touched; a site's next publish ships its code. Projects are also converted lazily on first use, so this is
 * for doing it up front (and surfacing any conversion failure in one place). */
async function main(): Promise<void> {
  const app = await NestFactory.createApplicationContext(ApiModule.register(SELF_HOSTED), {
    logger: ['error', 'warn'],
  });
  try {
    const store = app.get(CodeStoreService);
    const dataSource = app.get<DataSource>(getDataSourceToken());
    const rows = (await dataSource.query(
      `SELECT "id", "slug" FROM "projects" WHERE "deletedAt" IS NULL AND "codeVersionId" IS NULL ORDER BY "createdAt"`,
    )) as { id: string; slug: string }[];
    let failed = 0;
    for (const row of rows) {
      try {
        // eslint-disable-next-line no-await-in-loop -- one project at a time keeps the DB and isolate calm
        await store.ensureCode(row.id);
        const build = await store.buildCurrent(row.id); // eslint-disable-line no-await-in-loop
        console.log(
          `${build.ok ? 'ok  ' : 'WARN'} ${row.slug}${build.ok ? '' : ` ${build.diagnostics.map((d) => d.message).join('; ')}`}`,
        );
      } catch (error) {
        failed += 1;
        console.error(
          `FAIL ${row.slug}: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
    }
    console.log(`Converted ${rows.length - failed}/${rows.length} projects.`);
    if (failed > 0) {
      process.exitCode = 1;
    }
  } finally {
    await app.close();
  }
}

void main();
