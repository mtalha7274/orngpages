import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * ORNGBOT-APP-PLAN BA22: the model a bot answers with, picked by its owner: `default` (the platform's pick) or an
 * OpenRouter id from `ASSISTANT_MODEL_IDS`. Every bot starts on `default`, so nothing changes until an owner chooses.
 * No CHECK constraint: the list changes as models come and go, the app validates what is saved, and a stored id that
 * is no longer listed answers with the default (`assistant/answer/models.ts`). Additive.
 */
export class AssistantBotModel1758000000062 implements MigrationInterface {
  name = 'AssistantBotModel1758000000062';

  async up(runner: QueryRunner): Promise<void> {
    await runner.query(`ALTER TABLE "assistant_bots" ADD "model" text NOT NULL DEFAULT 'default'`);
  }

  async down(runner: QueryRunner): Promise<void> {
    await runner.query(`ALTER TABLE "assistant_bots" DROP COLUMN "model"`);
  }
}
