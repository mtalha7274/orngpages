import { DataSource } from 'typeorm';
import type { EditionEntities } from '../edition/edition';
import { ENTITIES } from './entities';

/** What an edition adds to the core's database: its entities, and folders of its own migrations (`…/*.js` globs). */
export interface DataSourceExtras {
  entities?: EditionEntities;
  migrations?: string[];
}

/**
 * Used by the TypeORM CLI (`migration:generate`/`migration:run`/…) and by tests. The Nest app itself gets
 * its DataSource from `DatabaseModule`, which reads config through `AppConfigService` instead of `process.env`
 * directly. Since the CLI runs outside Nest, `DATABASE_URL` must already be in the environment — the `db:*`
 * scripts in package.json load it with `node --env-file`. An edition with tables of its own builds its data source
 * from this one (`extras`): the core's migrations and its own share one history (`typeorm_migrations`).
 */
export function createDataSource(
  url = process.env.DATABASE_URL,
  extras: DataSourceExtras = {},
): DataSource {
  if (!url) {
    throw new Error(
      'DATABASE_URL is not set. Run this through the db:* scripts (see package.json), which load backend/.env.<APP_ENV> and the root .env.<APP_ENV> first.',
    );
  }
  return new DataSource({
    type: 'postgres',
    url,
    entities: [...ENTITIES, ...(extras.entities ?? [])],
    migrations: [`${__dirname}/migrations/*.js`, ...(extras.migrations ?? [])],
    migrationsTableName: 'typeorm_migrations',
    synchronize: false,
  });
}

export default createDataSource();
