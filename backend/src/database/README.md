# Database (TypeORM)

- Entities: `entities/*.entity.ts`. Migrations: `migrations/*.ts`. Both compile through the normal SWC build
  (`pnpm build`) — the TypeORM CLI always runs against the compiled `dist/database/*.js`, since this repo's
  TypeScript toolchain has no `ts-node`-equivalent loader (TS 7 doesn't ship the JS API `ts-node` needs; see
  BACKEND-PLAN §0).
- `data-source.ts` builds the `DataSource` the CLI and tests use, from `DATABASE_URL` in the environment.
  The Nest app instead gets its `DataSource` from `DatabaseModule`, via `AppConfigService`.

## An edition's own tables

An edition (`src/edition/edition.ts`) may add tables of its own without changing this repo: it lists its entities in
`edition.entities` (the api, worker and sites hosts register them with `DatabaseModule.forRoot`), and it runs its own
migrations through `createDataSource(url, { entities, migrations })`, a data source of its own that runs this repo's
migrations first and then its own. Its migrations' timestamps sort after every one here, so a fresh database gets the
core's tables first. Older migrations here that once made tables an edition now owns stay, unchanged: databases record
them by name.

## Commands (run from `backend/`, or `pnpm db:*` from the repo root)

- `pnpm db:migrate` — build, then run pending migrations.
- `pnpm db:migrate:generate -- src/database/migrations/SomeName` — build, then diff the entities against the
  configured database and write a new migration. **Requires a running Postgres** with the _previous_ schema
  applied (start one with `docker compose up -d postgres`, or point `DATABASE_URL` at any scratch Postgres).
  Review the generated SQL before committing it — TypeORM's diff is usually right but not infallible.
- `pnpm db:migrate:revert` — roll back the last migration.
- `pnpm db:migrate:check` — dry-run diff; fails if the entities and migrations have drifted (CI, B0.4.4).
- `pnpm db:seed` — outside `NODE_ENV=production`, a demo user/project fixture. (The starter templates it used to
  upsert were retired, OPEN-ISSUES O30.)
- `pnpm db:reset` — drop the schema, migrate, seed. Destructive; local/dev only.
- `pnpm db:studio` — no TypeORM equivalent to Prisma Studio, so this starts Adminer
  (`docker compose --profile tools up -d adminer`) at `http://localhost:8081`.

## Rules

- **Never edit a migration that has already been applied anywhere** (another developer's machine, staging,
  production). Write a new migration instead — even to fix a mistake in the last one.
- **Destructive changes (drop/rename a column, change a type, tighten a constraint) use expand/contract across
  two deploys:** first migration adds the new shape and starts dual-writing/backfilling, application code
  reads the new shape, a later migration drops the old shape once nothing depends on it.
- Section content schema changes bump `SECTION_SCHEMA_VERSION` (`@repo/shared`) and get a script under
  `backend/src/scripts/content-migrations/` (B5.6), run by the deploy pipeline after the TypeORM migrations —
  content migrations are separate from schema migrations and never rewritten into them.
- `synchronize` is always `false`. Schema changes only ever happen through a committed migration.

## Development startup

`./run.sh dev`, `pnpm dev`, and each backend `dev:*` server command run `dev:prepare` before starting services.
It uses `db:migrate` to build once, run pending schema migrations, and run content migrations. A failure stops
startup before the servers or watchers launch. Applied migrations are skipped on subsequent starts.

Restart the dev command after adding a migration. Individual process hot reloads do not rerun migrations;
the shared preflight keeps the API, worker, sites host, and App API from racing to apply the same migration.
Production uses the existing deployment migration step. Dev startup refuses `APP_ENV=prod`.
