import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * EXPERIENCE-PLAN U1.4 (revised): no more guest accounts; the first build needs a sign-up. The free first build
 * is once per account (`freeBuildAt`), so deleting and re-creating a site can't farm free builds. Accounts that
 * already built a site have used theirs.
 */
export class FreeBuildOnce1758000000018 implements MigrationInterface {
  name = 'FreeBuildOnce1758000000018';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DELETE FROM "users" WHERE "guestAt" IS NOT NULL`);
    await queryRunner.query(`DROP INDEX IF EXISTS "public"."IDX_users_guest"`);
    await queryRunner.query(`ALTER TABLE "users" DROP COLUMN "guestAt"`);
    await queryRunner.query(`ALTER TABLE "users" ADD "freeBuildAt" TIMESTAMP WITH TIME ZONE`);
    await queryRunner.query(
      `UPDATE "users" u SET "freeBuildAt" = now()
        WHERE EXISTS (SELECT 1 FROM "projects" p WHERE p."userId" = u.id AND p."intakeCompletedAt" IS NOT NULL)`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "users" DROP COLUMN "freeBuildAt"`);
    await queryRunner.query(`ALTER TABLE "users" ADD "guestAt" TIMESTAMP WITH TIME ZONE`);
    await queryRunner.query(
      `CREATE INDEX "IDX_users_guest" ON "users" ("guestAt") WHERE "guestAt" IS NOT NULL`,
    );
  }
}
