import {
  AppSchemaSchema,
  compileRule,
  evaluateRule,
  loadRule,
  toPublicRecord,
} from '@repo/shared/app';
import { DataSource } from 'typeorm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppDbService } from '../../src/apps/app-db.service';
import { AppConfigService } from '../../src/config/app-config.service';
import { AppRecordEntity, ENTITIES } from '../../src/database/entities';
import { projectFactory, userFactory } from '../factories';
import { closeResetStateConnection, resetState } from './reset';

/**
 * DYNAMIC-SITES-PLAN DY1.7: the critical tests for app data. With project A in scope, nothing of project B (or of A's
 * other env) can be read or written, even by queries that forget their filter; rules mean the same in SQL and in
 * memory; private fields never leave.
 */

const SCHEMA = AppSchemaSchema.parse({
  version: 1,
  collections: {
    products: {
      label: 'Products',
      kind: 'content',
      fields: {
        name: { type: 'text', required: true },
        slug: { type: 'slug', from: 'name' },
        price: { type: 'money', required: true },
        compareAtPrice: { type: 'money' },
        category: { type: 'select', options: ['rings', 'necklaces', 'earrings'] },
        stock: { type: 'stock' },
        active: { type: 'boolean' },
        featured: { type: 'boolean' },
        launchAt: { type: 'datetime' },
        cost: { type: 'money', hidden: true },
      },
      rules: { list: 'active == true', view: 'active == true' },
    },
  },
});
const products = SCHEMA.collections.products!;

const PARITY_RULES = [
  'true',
  'false',
  'owner',
  'active',
  '!active',
  'active == true',
  'active != true',
  'active == null',
  'price < 5000',
  '!(price < 5000)',
  'compareAtPrice > price',
  '!(compareAtPrice > price)',
  'compareAtPrice == null || compareAtPrice <= 3000',
  "category in ['rings', 'earrings']",
  "!(category in ['rings'])",
  "category == 'necklaces' && active",
  'stock > 0',
  'stock == null',
  '!(stock >= 3)',
  'launchAt < now',
  '!(launchAt < now)',
  "featured || (active && price >= 2000 && category != 'rings')",
  'owner || active == true',
];

/** Varied rows: missing values, nulls, booleans, zero stock, dates either side of `now`. */
const ROWS: { data: Record<string, unknown>; stock: number | null }[] = [
  { data: { name: 'A', price: 1000, active: true, category: 'rings' }, stock: 0 },
  {
    data: { name: 'B', price: 5000, compareAtPrice: 6000, active: false, category: 'necklaces' },
    stock: 3,
  },
  {
    data: {
      name: 'C',
      price: 2500,
      active: true,
      featured: true,
      launchAt: '2020-01-01T00:00:00.000Z',
    },
    stock: null,
  },
  {
    data: {
      name: 'D',
      price: 7000,
      compareAtPrice: null,
      category: 'earrings',
      launchAt: '2999-01-01T00:00:00.000Z',
    },
    stock: 10,
  },
  {
    data: {
      name: 'E',
      price: 3000,
      compareAtPrice: 2000,
      active: true,
      category: 'necklaces',
      cost: 900,
    },
    stock: 1,
  },
  { data: { name: 'F', price: 0, active: null, featured: false }, stock: 2 },
];

describe('app data isolation and rules (DY1.7)', () => {
  let dataSource: DataSource;
  let switching: AppDbService;
  let ownLogin: AppDbService;
  let projectA: string;
  let projectB: string;
  let ownerEmail: string;

  beforeAll(async () => {
    dataSource = new DataSource({
      type: 'postgres',
      url: process.env.DATABASE_URL,
      entities: ENTITIES,
    });
    await dataSource.initialize();
    await resetState(dataSource);

    const user = await userFactory(dataSource)();
    ownerEmail = user.email;
    projectA = (await projectFactory(dataSource)({ userId: user.id })).id;
    projectB = (await projectFactory(dataSource)({ userId: user.id })).id;

    switching = new AppDbService(
      dataSource,
      new AppConfigService({ DATABASE_URL: process.env.DATABASE_URL }),
    );

    // The production shape: the app role logs in itself (what `pnpm ops:app-db-role` sets up).
    await dataSource.query(
      `ALTER ROLE orngpages_app LOGIN PASSWORD 'integration-test-password-123456'`,
    );
    const url = new URL(process.env.DATABASE_URL!);
    url.username = 'orngpages_app';
    url.password = 'integration-test-password-123456';
    ownLogin = new AppDbService(
      dataSource,
      new AppConfigService({
        DATABASE_URL: process.env.DATABASE_URL,
        APP_DATABASE_URL: url.toString(),
      }),
    );
    await ownLogin.onModuleInit();
    if (!ownLogin.hasOwnLogin) {
      throw new Error('the app role login did not start');
    }

    await Promise.all(
      (
        [
          [projectA, 'live'],
          [projectA, 'preview'],
          [projectB, 'live'],
        ] as const
      ).map(([projectId, env]) =>
        switching.withAppScope(projectId, env, (scope) =>
          scope.records.save(
            ROWS.map((row, index) =>
              scope.records.create({
                ...scope.where,
                collection: 'products',
                data: row.data,
                stock: row.stock,
                slug: `p-${index}`,
                position: index,
              }),
            ),
          ),
        ),
      ),
    );
  });

  afterAll(async () => {
    await ownLogin?.onModuleDestroy();
    await dataSource?.destroy();
    await closeResetStateConnection();
  });

  describe.each(['main login switching role', 'own app login'] as const)('%s', (mode) => {
    {
      const db = () => (mode === 'own app login' ? ownLogin : switching);

      it('sees only its own project and env, even without a filter', async () => {
        const counts = await db().withAppScope(projectA, 'live', async (scope) => {
          const [row] = (await scope.manager.query(
            `SELECT count(*)::int AS all, count(*) FILTER (WHERE "projectId" = $1)::int AS other FROM app_records`,
            [projectB],
          )) as { all: number; other: number }[];
          return row!;
        });
        expect(counts).toEqual({ all: ROWS.length, other: 0 });
      });

      it("can't write another project's or env's rows", async () => {
        await expect(
          db().withAppScope(projectA, 'live', (scope) =>
            scope.manager.query(
              `INSERT INTO app_records (id, "projectId", env, collection, data) VALUES (gen_random_uuid(), $1, 'live', 'products', '{}')`,
              [projectB],
            ),
          ),
        ).rejects.toThrow(/row-level security/);
        await expect(
          db().withAppScope(projectA, 'live', (scope) =>
            scope.manager.query(
              `INSERT INTO app_records (id, "projectId", env, collection, data) VALUES (gen_random_uuid(), $1, 'preview', 'products', '{}')`,
              [projectA],
            ),
          ),
        ).rejects.toThrow(/row-level security/);
        // An unfiltered update touches only the scope's rows, and can't move a row out of it.
        const touched = await db().withAppScope(projectA, 'preview', async (scope) => {
          const result = (await scope.manager.query(
            `UPDATE app_records SET position = position RETURNING "projectId", env`,
          )) as [{ projectId: string; env: string }[], number];
          return result[0];
        });
        expect(touched).toHaveLength(ROWS.length);
        expect(new Set(touched.map((row) => `${row.projectId}:${row.env}`))).toEqual(
          new Set([`${projectA}:preview`]),
        );
        await expect(
          db().withAppScope(projectA, 'live', (scope) =>
            scope.manager.query(`UPDATE app_records SET "projectId" = $1`, [projectB]),
          ),
        ).rejects.toThrow(/row-level security/);
      });

      it("has no rows without a scope and can't read OrngPages' own tables", async () => {
        const source =
          mode === 'own app login' ? (ownLogin as unknown as { own: DataSource }).own : dataSource;
        const rows: { n: number }[] = await source.transaction(async (manager) => {
          if (mode !== 'own app login') {
            await manager.query('SET LOCAL ROLE orngpages_app');
          }
          return manager.query('SELECT count(*)::int AS n FROM app_records');
        });
        expect(rows[0]!.n).toBe(0);
        await expect(
          db().withAppScope(projectA, 'live', (scope) =>
            scope.manager.query('SELECT * FROM users LIMIT 1'),
          ),
        ).rejects.toThrow(/permission denied/);
        await expect(
          db().withAppScope(projectA, 'live', (scope) =>
            scope.manager.query('SELECT * FROM projects LIMIT 1'),
          ),
        ).rejects.toThrow(/permission denied/);
      });

      it("gets its own project's owner email for Reply-To (OF3.10), and only inside a scope", async () => {
        const [row] = await db().withAppScope(projectA, 'live', (scope) =>
          scope.manager.query<{ replyTo: string | null }[]>(
            'SELECT orngpages_app_reply_to() AS "replyTo"',
          ),
        );
        expect(row!.replyTo).toBe(ownerEmail);
        await expect(
          db().withAppScope(projectA, 'live', (scope) =>
            scope.manager.query('SELECT email FROM users LIMIT 1'),
          ),
        ).rejects.toThrow(/permission denied/);
        const source =
          mode === 'own app login' ? (ownLogin as unknown as { own: DataSource }).own : dataSource;
        const unscoped: { replyTo: string | null }[] = await source.transaction(async (manager) => {
          if (mode !== 'own app login') {
            await manager.query('SET LOCAL ROLE orngpages_app');
          }
          return manager.query('SELECT orngpages_app_reply_to() AS "replyTo"');
        });
        expect(unscoped[0]!.replyTo).toBeNull();
      });

      it('never lets stock go below zero', async () => {
        await db().withAppScope(projectA, 'live', async (scope) => {
          const record = await scope.records.findOneByOrFail({ ...scope.where, slug: 'p-1' });
          // The order path's atomic decrement: only succeeds while enough is left.
          const take = (quantity: number) =>
            scope.manager.query(
              `UPDATE app_records SET stock = stock - $2 WHERE id = $1 AND "projectId" = $3 AND env = $4 AND stock >= $2 RETURNING stock`,
              [record.id, quantity, scope.projectId, scope.env],
            ) as Promise<[{ stock: number }[], number]>;
          expect((await take(5))[0]).toHaveLength(0);
          expect((await take(3))[0]).toEqual([{ stock: 0 }]);
          await scope.records.update(record.id, { stock: 3 });
        });
        await expect(
          db().withAppScope(projectA, 'live', (scope) =>
            scope.manager.query(`UPDATE app_records SET stock = -1 WHERE slug = 'p-1'`),
          ),
        ).rejects.toThrow(/app_records_stock_nonnegative/);
      });
    }
  });

  it('means the same in SQL and in memory, for visitors and the owner', async () => {
    const now = new Date('2026-10-14T12:00:00Z');
    const mismatches = await switching.withAppScope(projectA, 'live', async (scope) => {
      const all = await scope.records.find({ where: { ...scope.where, collection: 'products' } });
      const cases = [false, true].flatMap((isOwner) =>
        PARITY_RULES.map((source) => ({ source, isOwner })),
      );
      const results = await Promise.all(
        cases.map(async ({ source, isOwner }) => {
          const caller = { isOwner, now };
          const compiled = compileRule(source, 'list', products, caller, {
            alias: 'r',
            paramOffset: 3,
          });
          const rows = (await scope.manager.query(
            `SELECT r.id FROM app_records r WHERE r."projectId" = $1 AND r.env = $2 AND r.collection = $3 AND r."deletedAt" IS NULL AND ${compiled.sql}`,
            [scope.projectId, scope.env, 'products', ...compiled.params],
          )) as { id: string }[];
          const rule = loadRule(source, 'list', products);
          const sql = rows.map((row) => row.id).toSorted();
          const memory = all
            .filter((record: AppRecordEntity) => evaluateRule(rule, products, record, caller))
            .map((record) => record.id)
            .toSorted();
          return { source, isOwner, sql, memory };
        }),
      );
      return results.filter(
        (result) => JSON.stringify(result.sql) !== JSON.stringify(result.memory),
      );
    });
    expect(mismatches).toEqual([]);
  });

  it('never serializes hidden fields', async () => {
    const records = await switching.withAppScope(projectA, 'live', (scope) =>
      scope.records.find({ where: { ...scope.where, collection: 'products' } }),
    );
    for (const record of records) {
      const published = toPublicRecord(products, record);
      expect(published).not.toHaveProperty('cost');
    }
  });
});
