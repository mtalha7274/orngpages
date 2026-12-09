import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * PADDLE-PLAN: `users.billingCustomerId` held Lemon Squeezy's customer ids (plain numbers). Paddle's are `ctm_…`, and
 * a Lemon Squeezy id sent to Paddle is refused, so the checkout return's sync failed. They're cleared; the next
 * checkout, sync or webhook stores the Paddle id (each sets it when the column is empty). Not reversible: the old
 * ids aren't needed once Lemon Squeezy is gone.
 */
export class PaddleCustomerIds1758000000078 implements MigrationInterface {
  name = 'PaddleCustomerIds1758000000078';

  async up(runner: QueryRunner): Promise<void> {
    await runner.query(
      `UPDATE "users" SET "billingCustomerId" = NULL
        WHERE "billingCustomerId" IS NOT NULL AND "billingCustomerId" NOT LIKE 'ctm\\_%'`,
    );
  }

  async down(): Promise<void> {
    // Nothing to restore.
  }
}
