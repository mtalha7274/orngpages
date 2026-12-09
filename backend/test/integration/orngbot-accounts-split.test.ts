import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { DataSource } from 'typeorm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { OrngbotAccounts1758000000070 } from '../../src/database/migrations/1758000000070-orngbot-accounts';
import { AccountFeatures1758000000072 } from '../../src/database/migrations/1758000000072-account-features';

/**
 * ORNGBOT-AUTH-PLAN BS10.7: migration 070's split, on a database of its own: migrated like every test database,
 * taken back to 069 with 070's `down`, seeded the way an OrngPages account that used OrngBot looked, then 070's `up`. Its OrngBot things move to a new OrngBot account with the
 * same email, password and Google sign-in; OrngPages' AI bots, its OrngPages plan and credits stay.
 */
describe('migration 070: OrngBot accounts split from OrngPages ones', () => {
  const name = `bs_split_${randomUUID().replaceAll('-', '')}`;
  let admin: DataSource;
  let db: DataSource;
  const ids = {
    user: randomUUID(),
    plain: randomUUID(),
    ownBot: randomUUID(),
    partnerBot: randomUUID(),
    partnerKey: randomUUID(),
    pagesSub: randomUUID(),
    botSub: randomUUID(),
  };

  beforeAll(async () => {
    const url = new URL(process.env.DATABASE_URL!);
    admin = new DataSource({ type: 'postgres', url: url.toString() });
    await admin.initialize();
    await admin.query(`CREATE DATABASE "${name}"`);
    url.pathname = `/${name}`;
    // The same CLI path as the integration setup (test/integration/setup.ts).
    execFileSync(
      'node',
      [
        'node_modules/typeorm/cli.js',
        'migration:run',
        '-d',
        `${process.env.INTEGRATION_BUILD_DIR ?? 'dist'}/database/data-source.js`,
      ],
      { env: { ...process.env, DATABASE_URL: url.toString() }, stdio: 'ignore' },
    );
    db = new DataSource({ type: 'postgres', url: url.toString() });
    await db.initialize();
    const migration = new OrngbotAccounts1758000000070();
    const back = db.createQueryRunner();
    await back.startTransaction();
    // 072 dropped `assistantEnabledAt`, which 070 reads: put it back first.
    await new AccountFeatures1758000000072().down(back);
    await migration.down(back);
    await back.commitTransaction();
    await back.release();

    // An OrngPages account that used OrngBot, and one that never did.
    await db.query(
      `INSERT INTO users (id, email, "emailNormalized", "passwordHash", name, "emailVerifiedAt", "assistantEnabledAt",
                          "creditsPack")
       VALUES ($1, 'sam@example.com', 'sam@example.com', 'hash-1', 'Sam', now(), now(), 500000),
              ($2, 'pat@example.com', 'pat@example.com', 'hash-2', 'Pat', now(), NULL, 0)`,
      [ids.user, ids.plain],
    );
    await db.query(
      `INSERT INTO user_identities (id, "userId", provider, subject, email)
       VALUES (gen_random_uuid(), $1, 'google', 'google-sub-1', 'sam@example.com')`,
      [ids.user],
    );
    await db.query(
      `INSERT INTO assistant_partner_keys (id, "userId", name, prefix, hash, "botCap", "createdBy")
       VALUES ($1, $2, 'OrngPages', 'pk_x', 'hash-pk', 10, 'test')`,
      [ids.partnerKey, ids.plain],
    );
    await db.query(
      `INSERT INTO assistant_bots (id, "userId", "publicId", "businessName", name, greeting, "partnerKeyId")
       VALUES ($1, $3, 'b_OWN0000001', 'Own', 'Own', 'Hi', NULL),
              ($2, $3, 'b_PARTNER001', 'Site AI', 'Site AI', 'Hi', $4)`,
      [ids.ownBot, ids.partnerBot, ids.user, ids.partnerKey],
    );
    await db.query(
      `INSERT INTO assistant_api_keys (id, "userId", name, prefix, hash, scopes)
       VALUES (gen_random_uuid(), $1, 'Zapier', 'ob_x', 'hash-key', ARRAY['bots:read'])`,
      [ids.user],
    );
    await db.query(
      `INSERT INTO subscriptions (id, "userId", product, plan, status, "currentPeriodEnd")
       VALUES ($1, $3, 'pages', 'pro', 'active', now() + interval '20 days'),
              ($2, $3, 'bot', 'growth', 'active', now() + interval '20 days')`,
      [ids.pagesSub, ids.botSub, ids.user],
    );
    await db.query(`INSERT INTO bot_wallets ("userId", welcome) VALUES ($1, 500000)`, [ids.user]);
    await db.query(
      `INSERT INTO credit_ledger (id, "userId", wallet, delta, bucket, kind)
       VALUES (gen_random_uuid(), $1, 'bot', 500000, 'welcome', 'grant'),
              (gen_random_uuid(), $1, 'pages', 500000, 'pack', 'purchase')`,
      [ids.user],
    );
    await db.query(
      `INSERT INTO ai_usages (id, "userId", "botId", purpose, model, "inputTokens", "outputTokens", "costUsd")
       VALUES (gen_random_uuid(), $1, $2, 'assistant', 'm', 1, 1, 0.001),
              (gen_random_uuid(), $1, $3, 'assistant', 'm', 1, 1, 0.001)`,
      [ids.user, ids.ownBot, ids.partnerBot],
    );

    const runner = db.createQueryRunner();
    await runner.startTransaction();
    await migration.up(runner);
    await runner.commitTransaction();
    await runner.release();
  }, 120_000);

  afterAll(async () => {
    await db?.destroy();
    await admin?.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
    await admin?.destroy();
  });

  async function botAccount(): Promise<
    { id: string; passwordHash: string; name: string } | undefined
  > {
    const [row] = (await db.query(
      `SELECT id, "passwordHash", name, "emailVerifiedAt" FROM users WHERE email = 'sam@example.com' AND product = 'bot'`,
    )) as { id: string; passwordHash: string; name: string }[];
    return row;
  }

  it('makes one OrngBot account with the same email, password, name and Google sign-in', async () => {
    const bot = await botAccount();
    expect(bot).toMatchObject({ passwordHash: 'hash-1', name: 'Sam' });
    const identities = (await db.query(
      `SELECT "userId", product FROM user_identities WHERE subject = 'google-sub-1' ORDER BY product`,
    )) as { userId: string; product: string }[];
    expect(identities).toEqual([
      { userId: bot!.id, product: 'bot' },
      { userId: ids.user, product: 'pages' },
    ]);
    // An account that never used OrngBot gets none.
    const [row] = (await db.query(
      `SELECT COUNT(*)::int AS count FROM users WHERE email = 'pat@example.com'`,
    )) as { count: number }[];
    expect(row!.count).toBe(1);
  });

  it('moves its own bot, keys, OrngBot plan, wallet, ledger and usage; OrngPages things stay', async () => {
    const bot = (await botAccount())!;
    const owners = (await db.query(`SELECT id, "userId" FROM assistant_bots`)) as {
      id: string;
      userId: string;
    }[];
    expect(owners.find((row) => row.id === ids.ownBot)?.userId).toBe(bot.id);
    expect(owners.find((row) => row.id === ids.partnerBot)?.userId).toBe(ids.user);
    expect(await db.query(`SELECT "userId" FROM assistant_api_keys`)).toEqual([{ userId: bot.id }]);
    const subs = (await db.query(`SELECT id, "userId" FROM subscriptions`)) as {
      id: string;
      userId: string;
    }[];
    expect(subs.find((row) => row.id === ids.botSub)?.userId).toBe(bot.id);
    expect(subs.find((row) => row.id === ids.pagesSub)?.userId).toBe(ids.user);
    expect(await db.query(`SELECT "userId", welcome::int AS welcome FROM bot_wallets`)).toEqual([
      { userId: bot.id, welcome: 500000 },
    ]);
    expect(await db.query(`SELECT wallet, "userId" FROM credit_ledger ORDER BY wallet`)).toEqual([
      { wallet: 'bot', userId: bot.id },
      { wallet: 'pages', userId: ids.user },
    ]);
    const usage = (await db.query(`SELECT "botId", "userId" FROM ai_usages`)) as {
      botId: string;
      userId: string;
    }[];
    expect(usage.find((row) => row.botId === ids.ownBot)?.userId).toBe(bot.id);
    expect(usage.find((row) => row.botId === ids.partnerBot)?.userId).toBe(ids.user);
  });

  it('keeps email unique per product only', async () => {
    await expect(
      db.query(
        `INSERT INTO users (id, email, "emailNormalized", product) VALUES (gen_random_uuid(), 'sam@example.com', 'sam@example.com', 'bot')`,
      ),
    ).rejects.toThrow(/duplicate key/);
    await db.query(
      `INSERT INTO users (id, email, "emailNormalized", product) VALUES (gen_random_uuid(), 'pat@example.com', 'pat@example.com', 'bot')`,
    );
  });
});
