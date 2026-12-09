import { execFileSync } from 'node:child_process';
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { RedisContainer, type StartedRedisContainer } from '@testcontainers/redis';

let postgres: StartedPostgreSqlContainer | undefined;
let redis: StartedRedisContainer | undefined;

/**
 * Vitest global setup (B1.8.2): starts real Postgres 17 + Redis 7 containers once per integration run,
 * runs the TypeORM migrations against the fresh database, and exposes connection strings on `process.env`
 * for `createTestApp` and the TypeORM `DataSource` tests use directly.
 */
export async function setup(): Promise<void> {
  [postgres, redis] = await Promise.all([
    // ORNGBOT-APP-PLAN BA11.1: `TEST_POSTGRES_IMAGE=orngpages-postgres:17-pgvector` runs the vector tests too.
    new PostgreSqlContainer(process.env.TEST_POSTGRES_IMAGE ?? 'postgres:17-alpine').start(),
    new RedisContainer('redis:7-alpine').start(),
  ]);

  process.env.DATABASE_URL = postgres.getConnectionUri();
  process.env.REDIS_URL = `redis://${redis.getHost()}:${redis.getMappedPort(6379)}`;
  // SIGNUP-ABUSE-PLAN S9.3: test signups use made-up domains (example.com publishes a null MX).
  process.env.SIGNUP_REQUIRE_MX = 'false';
  // Mail goes through Resend's API only; the test apps swap the transport for a fake, so the key is never used.
  process.env.RESEND_API_KEY ??= 're_test_unused';
  // DY4.1: a throwaway master key for owners' secrets (32 zero-ish bytes are fine for tests, never anywhere else).
  process.env.SITE_SECRETS_KEYS = `v1:${Buffer.alloc(32, 7).toString('base64')}`;
  process.env.SITE_SECRETS_CURRENT = 'v1';
  // BUILDER-QUALITY-PLAN BQ4.4: first builds start from the starter here unless a test turns design packs on (their
  // own tests do), so the scripted builds don't depend on which pack a random direction lands on.
  process.env.AI_DESIGN_PACKS = 'false';

  // Migrations run against the already-built dist/ output — same CLI path as `pnpm db:migrate` (see
  // backend/src/database/README.md). Integration tests always run after `pnpm build`.
  execFileSync(
    'node',
    [
      'node_modules/typeorm/cli.js',
      'migration:run',
      '-d',
      `${process.env.INTEGRATION_BUILD_DIR ?? 'dist'}/database/data-source.js`,
    ],
    { env: { ...process.env, DATABASE_URL: process.env.DATABASE_URL }, stdio: 'inherit' },
  );
}

export async function teardown(): Promise<void> {
  await Promise.all([postgres?.stop(), redis?.stop()]);
}
