import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddAssetFields1758000000003 implements MigrationInterface {
  name = 'AddAssetFields1758000000003';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TYPE "public"."assets_status_enum" AS ENUM('PENDING', 'READY', 'FAILED')`,
    );
    await queryRunner.query(
      `ALTER TABLE "assets" ADD "status" "public"."assets_status_enum" NOT NULL DEFAULT 'PENDING'`,
    );
    await queryRunner.query(`ALTER TABLE "assets" ADD "variants" jsonb NOT NULL DEFAULT '[]'`);
    await queryRunner.query(`ALTER TABLE "assets" ADD "palette" jsonb NOT NULL DEFAULT '[]'`);
    await queryRunner.query(`ALTER TABLE "assets" ADD "stockPhotoId" text`);
    await queryRunner.query(
      `CREATE UNIQUE INDEX "IDX_ca262badd58053fcc0186621da" ON "assets" ("projectId", "stockPhotoId") WHERE "stockPhotoId" IS NOT NULL`,
    );
    // Pre-existing rows (none yet outside dev, but keep this migration honest) predate the pending/ready
    // split — they were only ever inserted after processing succeeded.
    await queryRunner.query(`UPDATE "assets" SET "status" = 'READY'`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX "public"."IDX_ca262badd58053fcc0186621da"`);
    await queryRunner.query(`ALTER TABLE "assets" DROP COLUMN "stockPhotoId"`);
    await queryRunner.query(`ALTER TABLE "assets" DROP COLUMN "palette"`);
    await queryRunner.query(`ALTER TABLE "assets" DROP COLUMN "variants"`);
    await queryRunner.query(`ALTER TABLE "assets" DROP COLUMN "status"`);
    await queryRunner.query(`DROP TYPE "public"."assets_status_enum"`);
  }
}
