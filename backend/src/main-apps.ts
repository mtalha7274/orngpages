import 'reflect-metadata';
import { Logger as PinoLogger } from 'nestjs-pino';
import { Logger } from '@nestjs/common';
import { createAppsApp } from './apps-http';
import { AppsModule } from './apps.module';
import { AppDbService } from './apps/app-db.service';
import { runProcess } from './common/run-process';
import { envValue } from './config/app-config.module';
import { AppConfigService } from './config/app-config.service';
import { initSentry } from './observability/sentry';

initSentry('apps');

void runProcess('apps', async () => {
  // §3.4, DY3.1: with its own login set, this process connects only as the app role, also for the few public columns
  // of OrngPages' tables it resolves hosts and store settings from (migration 034 grants them). Set before Nest loads
  // the env files, which never override a real variable.
  const appDatabaseUrl = envValue('APP_DATABASE_URL');
  if (appDatabaseUrl) {
    process.env.DATABASE_URL = appDatabaseUrl;
    process.env.DB_POOL_SIZE ??= '3';
  }
  // Middleware first, then init (`createAppsApp`): added after init, it never reaches a route.
  const app = await createAppsApp(AppsModule);
  const config = app.get(AppConfigService);
  app.useLogger(app.get(PinoLogger));
  // §3.4: this process faces the internet; in production it must never hold the main database login.
  if (config.get('core').NODE_ENV === 'production' && !app.get(AppDbService).hasOwnLogin) {
    throw new Error(
      'APP_DATABASE_URL must be set for the apps process in production (pnpm ops:app-db-role)',
    );
  }

  const { APPS_PORT } = config.get('core');
  await app.listen(APPS_PORT);
  Logger.log(`App API listening on http://localhost:${APPS_PORT}`, 'apps');
});
