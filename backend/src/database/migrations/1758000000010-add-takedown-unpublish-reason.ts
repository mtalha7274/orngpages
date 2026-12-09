import { MigrationInterface, QueryRunner } from 'typeorm';

/** B15.4.6: `pnpm ops:takedown` unpublishes a project with `unpublishReason='TAKEDOWN'` and records the
 * operator's reason — distinct from `OWNER` so `DeploymentsService.create` can specifically block a
 * republish attempt on a taken-down project while still allowing one after a normal owner unpublish. */
export class AddTakedownUnpublishReason1758000000010 implements MigrationInterface {
  name = 'AddTakedownUnpublishReason1758000000010';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TYPE "public"."projects_unpublishreason_enum" ADD VALUE 'TAKEDOWN'`,
    );
    await queryRunner.query(`ALTER TABLE "projects" ADD "takedownReason" text`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "projects" DROP COLUMN "takedownReason"`);
    await queryRunner.query(
      `CREATE TYPE "public"."projects_unpublishreason_enum_old" AS ENUM('OWNER', 'SUBSCRIPTION_ENDED')`,
    );
    await queryRunner.query(
      `ALTER TABLE "projects" ALTER COLUMN "unpublishReason" TYPE "public"."projects_unpublishreason_enum_old" USING "unpublishReason"::"text"::"public"."projects_unpublishreason_enum_old"`,
    );
    await queryRunner.query(`DROP TYPE "public"."projects_unpublishreason_enum"`);
    await queryRunner.query(
      `ALTER TYPE "public"."projects_unpublishreason_enum_old" RENAME TO "projects_unpublishreason_enum"`,
    );
  }
}
