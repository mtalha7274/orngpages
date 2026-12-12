import { MigrationInterface, QueryRunner } from 'typeorm';

/** `assistant_bots."headerColor"`: the popup's top bar in a colour of its own; null keeps it white, as before. */
export class AssistantHeaderColor1758000000097 implements MigrationInterface {
  name = 'AssistantHeaderColor1758000000097';

  async up(runner: QueryRunner): Promise<void> {
    await runner.query(`ALTER TABLE "assistant_bots" ADD COLUMN "headerColor" text`);
  }

  async down(runner: QueryRunner): Promise<void> {
    await runner.query(`ALTER TABLE "assistant_bots" DROP COLUMN "headerColor"`);
  }
}
