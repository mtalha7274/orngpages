import { MigrationInterface, QueryRunner } from 'typeorm';

/** B11.3.1: trigram search/fuzzy matching on contacts, plus B11.2.1's dedupe "returning" tracking. */
export class AddContactSearchAndSubmissionCount1758000000006 implements MigrationInterface {
  name = 'AddContactSearchAndSubmissionCount1758000000006';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`CREATE EXTENSION IF NOT EXISTS pg_trgm`);
    await queryRunner.query(
      `CREATE INDEX "contact_name_trgm" ON "contacts" USING GIN ("name" gin_trgm_ops)`,
    );
    await queryRunner.query(
      `CREATE INDEX "contact_email_trgm" ON "contacts" USING GIN ("email" gin_trgm_ops)`,
    );
    await queryRunner.query(
      `ALTER TABLE "contacts" ADD "submissionCount" integer NOT NULL DEFAULT 1`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "contacts" DROP COLUMN "submissionCount"`);
    await queryRunner.query(`DROP INDEX "contact_email_trgm"`);
    await queryRunner.query(`DROP INDEX "contact_name_trgm"`);
    await queryRunner.query(`DROP EXTENSION IF EXISTS pg_trgm`);
  }
}
