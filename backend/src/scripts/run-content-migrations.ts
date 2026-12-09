import { createDataSource } from '../database/data-source';
import { runContentMigrations } from './content-migrations/runner';

async function main(): Promise<void> {
  const dataSource = createDataSource();
  await dataSource.initialize();
  try {
    await runContentMigrations(dataSource);
  } finally {
    await dataSource.destroy();
  }
}

main()
  .then(() => console.log('Content migrations complete'))
  .catch((error: unknown) => {
    console.error('Content migrations failed', error);
    process.exitCode = 1;
  });
