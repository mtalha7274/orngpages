import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * ORNGBOT-AUTH-PLAN BS10: OrngBot's own accounts (BS0.1: completely separate from OrngPages').
 *
 * - `users.product` (`pages`, `bot`): which product an account belongs to. Existing rows are OrngPages'. Email is now
 *   unique per product, so one inbox may hold an OrngPages account and an unrelated OrngBot account.
 * - `users.billingCustomerId`: Lemon Squeezy keeps one customer per email, so both of a person's accounts may carry
 *   the same customer id: unique per product.
 * - `user_identities.product`: a Google account may sign in to one account per product.
 * - `welcome_grants.product`: each product's welcome credits once per inbox (BS0.6).
 * - BS10.7 The split: every OrngPages account that used OrngBot (a bot of its own, an OrngBot plan, an account key,
 *   OrngBot credits, or switched on in the admin) gets an OrngBot account with the same email, name, password and
 *   Google sign-in, and its OrngBot things move there: its own bots (not the bots OrngPages' AI made, which stay with
 *   OrngPages), account keys, the OrngBot subscription, the OrngBot wallet and its ledger rows, bot transfers it sent,
 *   and the bots' AI usage rows. Sessions aren't copied: people sign in to OrngBot again.
 */
export class OrngbotAccounts1758000000070 implements MigrationInterface {
  name = 'OrngbotAccounts1758000000070';

  async up(runner: QueryRunner): Promise<void> {
    await runner.query(`ALTER TABLE "users" ADD "product" text NOT NULL DEFAULT 'pages'`);
    await runner.query(
      `ALTER TABLE "users" ADD CONSTRAINT "CHK_users_product" CHECK ("product" IN ('pages', 'bot'))`,
    );
    // The first schema's unique index on `email` (TypeORM's generated name) and S4.2's on `emailNormalized`.
    await runner.query(`DROP INDEX IF EXISTS "IDX_97672ac88f789774dd47f7c8be"`);
    await runner.query(`DROP INDEX IF EXISTS "IDX_users_email_normalized"`);
    await runner.query(
      `CREATE UNIQUE INDEX "UQ_users_email_product" ON "users" ("email", "product")`,
    );
    await runner.query(
      `CREATE UNIQUE INDEX "UQ_users_email_normalized_product" ON "users" ("emailNormalized", "product")`,
    );
    await runner.query(`DROP INDEX IF EXISTS "users_billing_customer_id"`);
    await runner.query(
      `CREATE UNIQUE INDEX "UQ_users_billing_customer_product" ON "users" ("billingCustomerId", "product")
         WHERE "billingCustomerId" IS NOT NULL`,
    );

    await runner.query(`ALTER TABLE "user_identities" ADD "product" text NOT NULL DEFAULT 'pages'`);
    await runner.query(
      `ALTER TABLE "user_identities" ADD CONSTRAINT "CHK_user_identities_product" CHECK ("product" IN ('pages', 'bot'))`,
    );
    await runner.query(
      `ALTER TABLE "user_identities" DROP CONSTRAINT IF EXISTS "UQ_user_identities_provider_subject"`,
    );
    await runner.query(`DROP INDEX IF EXISTS "UQ_user_identities_provider_subject"`);
    await runner.query(
      `CREATE UNIQUE INDEX "UQ_user_identities_provider_subject_product"
         ON "user_identities" ("provider", "subject", "product")`,
    );

    await runner.query(`ALTER TABLE "welcome_grants" ADD "product" text NOT NULL DEFAULT 'pages'`);
    await runner.query(
      `ALTER TABLE "welcome_grants" ADD CONSTRAINT "CHK_welcome_grants_product" CHECK ("product" IN ('pages', 'bot'))`,
    );

    await this.split(runner);
  }

  /** BS10.7: one OrngBot account for every OrngPages account that used OrngBot, with its OrngBot things moved. */
  private async split(runner: QueryRunner): Promise<void> {
    await runner.query(`
      CREATE TEMP TABLE "bs_split" ON COMMIT DROP AS
      SELECT u.id AS "pagesId", gen_random_uuid() AS "botId"
        FROM users u
       WHERE u.product = 'pages'
         AND (u."assistantEnabledAt" IS NOT NULL
           OR EXISTS (SELECT 1 FROM assistant_bots b WHERE b."userId" = u.id AND b."partnerKeyId" IS NULL)
           OR EXISTS (SELECT 1 FROM assistant_api_keys k WHERE k."userId" = u.id)
           OR EXISTS (SELECT 1 FROM subscriptions s WHERE s."userId" = u.id AND s.product = 'bot')
           OR EXISTS (SELECT 1 FROM credit_ledger l WHERE l."userId" = u.id AND l.wallet = 'bot'))`);

    await runner.query(`
      INSERT INTO users (id, product, email, "emailNormalized", "signupIpHash", "passwordHash", name,
                         "emailVerifiedAt", "assistantEnabledAt", "suspendedAt", "lastActiveAt")
      SELECT s."botId", 'bot', u.email, u."emailNormalized", u."signupIpHash", u."passwordHash", u.name,
             u."emailVerifiedAt", COALESCE(u."assistantEnabledAt", now()), u."suspendedAt", u."lastActiveAt"
        FROM bs_split s JOIN users u ON u.id = s."pagesId"`);

    await runner.query(`
      INSERT INTO user_identities (id, "userId", provider, subject, email, "createdAt", "lastUsedAt", product)
      SELECT gen_random_uuid(), s."botId", i.provider, i.subject, i.email, i."createdAt", i."lastUsedAt", 'bot'
        FROM bs_split s JOIN user_identities i ON i."userId" = s."pagesId"`);

    // The AI usage of the bots that move, before the bots themselves.
    await runner.query(`
      UPDATE ai_usages a SET "userId" = s."botId"
        FROM bs_split s, assistant_bots b
       WHERE a."botId" = b.id AND b."userId" = s."pagesId" AND b."partnerKeyId" IS NULL
         AND a."userId" = s."pagesId"`);
    await runner.query(`
      UPDATE assistant_bot_transfers t SET "senderId" = s."botId"
        FROM bs_split s, assistant_bots b
       WHERE t."botId" = b.id AND b."userId" = s."pagesId" AND b."partnerKeyId" IS NULL
         AND t."senderId" = s."pagesId"`);
    await runner.query(`
      UPDATE assistant_bots b SET "userId" = s."botId"
        FROM bs_split s WHERE b."userId" = s."pagesId" AND b."partnerKeyId" IS NULL`);
    await runner.query(`
      UPDATE assistant_api_keys k SET "userId" = s."botId" FROM bs_split s WHERE k."userId" = s."pagesId"`);
    await runner.query(`
      UPDATE subscriptions x SET "userId" = s."botId"
        FROM bs_split s WHERE x."userId" = s."pagesId" AND x.product = 'bot'`);
    await runner.query(`
      UPDATE bot_wallets w SET "userId" = s."botId" FROM bs_split s WHERE w."userId" = s."pagesId"`);
    await runner.query(`
      UPDATE credit_ledger l SET "userId" = s."botId"
        FROM bs_split s WHERE l."userId" = s."pagesId" AND l.wallet = 'bot'`);
  }

  async down(runner: QueryRunner): Promise<void> {
    // Moves every OrngBot account's things back to the OrngPages account with the same email (one is made when
    // there's none), then removes the OrngBot accounts and the columns.
    await runner.query(`
      INSERT INTO users (id, product, email, "emailNormalized", "signupIpHash", "passwordHash", name, "emailVerifiedAt")
      SELECT gen_random_uuid(), 'pages', b.email, b."emailNormalized", b."signupIpHash", b."passwordHash", b.name,
             b."emailVerifiedAt"
        FROM users b
       WHERE b.product = 'bot'
         AND NOT EXISTS (SELECT 1 FROM users p WHERE p.product = 'pages' AND p."emailNormalized" = b."emailNormalized")`);
    await runner.query(`
      CREATE TEMP TABLE "bs_merge" ON COMMIT DROP AS
      SELECT b.id AS "botId", p.id AS "pagesId"
        FROM users b JOIN users p ON p."emailNormalized" = b."emailNormalized" AND p.product = 'pages'
       WHERE b.product = 'bot'`);
    for (const [table, column] of [
      ['ai_usages', 'userId'],
      ['assistant_bot_transfers', 'senderId'],
      ['assistant_bots', 'userId'],
      ['assistant_api_keys', 'userId'],
      ['subscriptions', 'userId'],
      ['credit_ledger', 'userId'],
    ] as const) {
      // One table after another, inside the migration's transaction.
      // eslint-disable-next-line no-await-in-loop
      await runner.query(
        `UPDATE "${table}" t SET "${column}" = m."pagesId" FROM bs_merge m WHERE t."${column}" = m."botId"`,
      );
    }
    // A wallet the OrngPages account already has wins; the OrngBot account's goes with it.
    await runner.query(`
      UPDATE bot_wallets w SET "userId" = m."pagesId" FROM bs_merge m
       WHERE w."userId" = m."botId" AND NOT EXISTS (SELECT 1 FROM bot_wallets o WHERE o."userId" = m."pagesId")`);
    await runner.query(`UPDATE users p SET "assistantEnabledAt" = COALESCE(p."assistantEnabledAt", now())
      FROM bs_merge m WHERE p.id = m."pagesId"`);
    await runner.query(`DELETE FROM users WHERE product = 'bot'`);

    await runner.query(`ALTER TABLE "welcome_grants" DROP CONSTRAINT "CHK_welcome_grants_product"`);
    await runner.query(`ALTER TABLE "welcome_grants" DROP COLUMN "product"`);
    await runner.query(`DROP INDEX "UQ_user_identities_provider_subject_product"`);
    await runner.query(`DELETE FROM user_identities WHERE product = 'bot'`);
    await runner.query(
      `ALTER TABLE "user_identities" ADD CONSTRAINT "UQ_user_identities_provider_subject" UNIQUE ("provider", "subject")`,
    );
    await runner.query(
      `ALTER TABLE "user_identities" DROP CONSTRAINT "CHK_user_identities_product"`,
    );
    await runner.query(`ALTER TABLE "user_identities" DROP COLUMN "product"`);
    await runner.query(`DROP INDEX "UQ_users_billing_customer_product"`);
    await runner.query(
      `CREATE UNIQUE INDEX "users_billing_customer_id" ON "users" ("billingCustomerId") WHERE "billingCustomerId" IS NOT NULL`,
    );
    await runner.query(`DROP INDEX "UQ_users_email_normalized_product"`);
    await runner.query(`DROP INDEX "UQ_users_email_product"`);
    await runner.query(
      `CREATE UNIQUE INDEX "IDX_users_email_normalized" ON "users" ("emailNormalized")`,
    );
    await runner.query(`CREATE UNIQUE INDEX "IDX_97672ac88f789774dd47f7c8be" ON "users" ("email")`);
    await runner.query(`ALTER TABLE "users" DROP CONSTRAINT "CHK_users_product"`);
    await runner.query(`ALTER TABLE "users" DROP COLUMN "product"`);
  }
}
