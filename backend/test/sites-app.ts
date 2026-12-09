import express from 'express';
import type { DynamicModule } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { applyHttpHardening } from '../src/common/http-hardening';
import { SitesRootModule } from '../src/sites-root.module';
import { StorageService } from '../src/storage/storage.service';
import { testEdition } from './edition';
import type { InMemoryStorageService } from './fakes/in-memory-storage';

/** The `sites` process's root for a test, in the same edition as the api test app (`test/edition.ts`). `withAppApi`
 * runs the App API in it too (DY1.5, as `APP_API_IN_SITES` does in development). */
export async function sitesTestModule(
  options: { withAppApi?: boolean; edition?: 'cloud' | 'self-hosted' } = {},
): Promise<DynamicModule> {
  const { edition } = await testEdition(options.edition);
  return SitesRootModule.register(edition, { withAppApi: options.withAppApi });
}

/** The `sites` process (published sites + the lead form endpoint) for integration tests, bootstrapped like
 * `main-sites.ts` and sharing the api test app's in-memory storage, so what a publish uploads is what it
 * serves. Each call is a separate instance (its own host and file caches), like another sites replica. */
export async function createSitesTestApp(
  storage: InMemoryStorageService,
): Promise<NestExpressApplication> {
  const moduleRef = await Test.createTestingModule({ imports: [await sitesTestModule()] })
    .overrideProvider(StorageService)
    .useValue(storage)
    .compile();
  const app = moduleRef.createNestApplication<NestExpressApplication>({ bodyParser: false });
  app.use(express.json({ limit: '32kb' }));
  app.use(express.urlencoded({ extended: false, limit: '32kb' }));
  applyHttpHardening(app, { ownCsp: true });
  await app.init();
  return app;
}
