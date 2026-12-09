import { HttpException } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { ApiModule } from '../api.module';
import { SELF_HOSTED } from '../edition/self-hosted';
import { findTemplateDirs, readTemplateDir } from '../templates/template-files';
import { TemplateLibraryService } from '../templates/template-library.service';

/**
 * `pnpm ops:import-templates <folder> [--replace] [--hidden]` (docs/TEMPLATES-PLAN.md): the admin dashboard's
 * template upload for many at once. `<folder>` is one unzipped template (it has `template.json`) or a folder of
 * them. Each goes through the same checks as an upload into the database of the environment it runs against
 * (`APP_ENV`). Without `--replace`, a slug that exists is skipped; with it, its design is replaced (price and
 * visibility stay). `--hidden` keeps new templates out of the gallery until published in the dashboard.
 */
async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const replace = args.includes('--replace');
  const published = !args.includes('--hidden');
  const root = args.find((arg) => !arg.startsWith('--'));
  if (!root) {
    throw new Error('Usage: ops:import-templates <folder> [--replace] [--hidden]');
  }
  const dirs = findTemplateDirs(root);
  const app = await NestFactory.createApplicationContext(ApiModule.register(SELF_HOSTED), {
    logger: ['error', 'warn'],
  });
  try {
    const library = app.get(TemplateLibraryService);
    let failed = 0;
    for (const dir of dirs) {
      try {
        // eslint-disable-next-line no-await-in-loop -- one template at a time keeps the isolate and browser calm
        const { template, created } = await library.import(readTemplateDir(dir), {
          replace,
          published,
        });
        console.log(`${created ? 'added   ' : 'replaced'} ${template.slug} (${template.name})`);
      } catch (error) {
        failed += 1;
        const body: { message?: string; details?: { issues?: string[] } } | null =
          error instanceof HttpException && typeof error.getResponse() === 'object'
            ? (error.getResponse() as object)
            : null;
        console.error(`FAIL     ${dir}: ${body?.message ?? String(error)}`);
        for (const issue of body?.details?.issues ?? []) {
          console.error(`           - ${issue}`);
        }
      }
    }
    console.log(`Imported ${dirs.length - failed}/${dirs.length} templates.`);
    if (failed > 0) {
      process.exitCode = 1;
    }
  } finally {
    await app.close();
  }
}

void main();
