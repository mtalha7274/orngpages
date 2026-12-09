import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * OFFER-PLAN OF3.10: sign-in emails, like order emails, carry the owner's address as Reply-To, so a visitor's reply
 * reaches the business. The `apps` process sends them as the app role, which can't read `users`. This function gives
 * it one value: the email of the project in the current app scope (`orngpages.project_id`, set by `withAppScope`),
 * and nothing outside a scope.
 */
export class AppEmailReplyTo1758000000046 implements MigrationInterface {
  name = 'AppEmailReplyTo1758000000046';

  async up(runner: QueryRunner): Promise<void> {
    await runner.query(`
      CREATE OR REPLACE FUNCTION orngpages_app_reply_to() RETURNS text
      LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $fn$
        SELECT u.email FROM projects p JOIN users u ON u.id = p."userId"
         WHERE p.id = NULLIF(current_setting('orngpages.project_id', true), '')::uuid
           AND p."deletedAt" IS NULL
      $fn$`);
    await runner.query(`REVOKE ALL ON FUNCTION orngpages_app_reply_to() FROM PUBLIC`);
    await runner.query(`GRANT EXECUTE ON FUNCTION orngpages_app_reply_to() TO orngpages_app`);
  }

  async down(runner: QueryRunner): Promise<void> {
    await runner.query(`DROP FUNCTION IF EXISTS orngpages_app_reply_to()`);
  }
}
