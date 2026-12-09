import { createDataSource } from '../database/data-source';
import { APP_DB_ROLE } from '../apps/app-db.service';

/**
 * `pnpm ops:app-db-role` (DYNAMIC-SITES-PLAN DY1.4): gives the `orngpages_app` role (created by a migration, without a
 * login) a login with the password in `APP_DATABASE_URL`. Run once per environment after `pnpm db:migrate`, and again
 * to change the password. Prints nothing secret.
 */
async function main(): Promise<void> {
  const raw = process.env.APP_DATABASE_URL;
  if (!raw) {
    console.error(
      'Set APP_DATABASE_URL (postgresql://orngpages_app:<password>@host:5432/<db>) first.',
    );
    process.exitCode = 1;
    return;
  }
  const url = new URL(raw);
  const user = decodeURIComponent(url.username);
  const password = decodeURIComponent(url.password);
  if (user !== APP_DB_ROLE) {
    console.error(`APP_DATABASE_URL must use the ${APP_DB_ROLE} user, not "${user}".`);
    process.exitCode = 1;
    return;
  }
  if (password.length < 24) {
    console.error('Use a password of at least 24 characters (openssl rand -hex 24).');
    process.exitCode = 1;
    return;
  }

  const dataSource = createDataSource();
  await dataSource.initialize();
  try {
    const [role] = (await dataSource.query(
      `SELECT rolbypassrls, rolsuper FROM pg_roles WHERE rolname = $1`,
      [APP_DB_ROLE],
    )) as { rolbypassrls: boolean; rolsuper: boolean }[];
    if (!role) {
      console.error(`The ${APP_DB_ROLE} role doesn't exist yet. Run pnpm db:migrate first.`);
      process.exitCode = 1;
      return;
    }
    if (role.rolbypassrls || role.rolsuper) {
      console.error(
        `${APP_DB_ROLE} can bypass row-level security. Fix the role before giving it a login.`,
      );
      process.exitCode = 1;
      return;
    }
    // ALTER ROLE takes no bind parameters; %L quotes the password as a literal.
    const [built] = (await dataSource.query(
      `SELECT format('ALTER ROLE ${APP_DB_ROLE} LOGIN PASSWORD %L', $1::text) AS statement`,
      [password],
    )) as { statement: string }[];
    await dataSource.query(built!.statement);
    console.log(`${APP_DB_ROLE} can now log in. Restart the apps and worker processes to use it.`);
  } finally {
    await dataSource.destroy();
  }
}

main().catch((error: unknown) => {
  console.error(
    'Setting up the app database role failed',
    error instanceof Error ? error.message : error,
  );
  process.exitCode = 1;
});
