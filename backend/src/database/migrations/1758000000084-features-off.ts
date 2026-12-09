import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * ADMIN FEATURES (you, 2026-12-07): each account feature has an everyone switch plus two account lists. While it's on
 * for everyone, accounts on its "off" list don't have it (`featuresOff`); while it's off, accounts on its "on" list do
 * (`features`, as before). Additive and empty: nothing changes until our team adds an account to a list.
 */
export class FeaturesOff1758000000084 implements MigrationInterface {
  name = 'FeaturesOff1758000000084';

  async up(runner: QueryRunner): Promise<void> {
    await runner.query(`ALTER TABLE "users" ADD "featuresOff" text[] NOT NULL DEFAULT '{}'`);
  }

  async down(runner: QueryRunner): Promise<void> {
    await runner.query(`ALTER TABLE "users" DROP COLUMN "featuresOff"`);
  }
}
