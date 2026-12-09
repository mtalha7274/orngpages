import { MigrationInterface, QueryRunner } from 'typeorm';

/** The owner's logo in the popup's header: its version (null: none). The image itself is in R2. Additive. */
export class AssistantLogo1758000000061 implements MigrationInterface {
  name = 'AssistantLogo1758000000061';

  async up(runner: QueryRunner): Promise<void> {
    await runner.query(`ALTER TABLE "assistant_bots" ADD "logoVersion" integer`);
  }

  async down(runner: QueryRunner): Promise<void> {
    await runner.query(`ALTER TABLE "assistant_bots" DROP COLUMN "logoVersion"`);
  }
}
