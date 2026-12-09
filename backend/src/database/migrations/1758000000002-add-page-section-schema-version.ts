import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddPageSectionSchemaVersion1758000000002 implements MigrationInterface {
  name = 'AddPageSectionSchemaVersion1758000000002';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "page_sections" ADD "schemaVersion" integer NOT NULL DEFAULT '1'`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "change_set_idempotency" ON "change_sets"  ("turnId", "toolCallId") WHERE "turnId" IS NOT NULL AND "toolCallId" IS NOT NULL`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX "public"."change_set_idempotency"`);
    await queryRunner.query(`ALTER TABLE "page_sections" DROP COLUMN "schemaVersion"`);
  }
}
