import { DataSource } from 'typeorm';
import { ENTITIES } from './entities';

/**
 * Used by the TypeORM CLI (`migration:generate`/`migration:run`/…) and by tests. The Nest app itself gets
 * its DataSource from `DatabaseModule`, which reads config through `AppConfigService` instead of `process.env`
 * directly. Since the CLI runs outside Nest, `DATABASE_URL` must already be in the environment — the `db:*`
 * scripts in package.json load it with `node --env-file`.
 */
export function createDataSource(url = process.env.DATABASE_URL): DataSource {
  if (!url) {
    throw new Error(
      'DATABASE_URL is not set. Run this through the db:* scripts (see package.json), which load backend/.env.<APP_ENV> and the root .env.<APP_ENV> first.',
    );
  }
  return new DataSource({
    type: 'postgres',
    url,
    entities: ENTITIES,
    migrations: [`${__dirname}/migrations/*.js`],
    migrationsTableName: 'typeorm_migrations',
    synchronize: false,
  });
}

export default createDataSource();
