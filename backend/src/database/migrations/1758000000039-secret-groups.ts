import { MigrationInterface, QueryRunner } from 'typeorm';

/** APP-INTENT-PLAN AD16: owners' own secrets, in groups with a note on what each is for. */
export class SecretGroups1758000000039 implements MigrationInterface {
  name = 'SecretGroups1758000000039';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "site_secrets" ADD "group" text`);
    await queryRunner.query(`ALTER TABLE "site_secrets" ADD "description" text`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "site_secrets" DROP COLUMN "description"`);
    await queryRunner.query(`ALTER TABLE "site_secrets" DROP COLUMN "group"`);
  }
}
