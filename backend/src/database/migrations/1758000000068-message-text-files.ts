import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * CHAT-ATTACHMENTS-PLAN FA4.1 (FA0.5): the text files attached to a chat message, kept with the message. A column of
 * its own, not the metadata, because the metadata goes to the browser with every message and the text must not.
 * Additive.
 */
export class MessageTextFiles1758000000068 implements MigrationInterface {
  name = 'MessageTextFiles1758000000068';

  async up(runner: QueryRunner): Promise<void> {
    await runner.query(
      `ALTER TABLE "agent_messages" ADD "textFiles" jsonb NOT NULL DEFAULT '[]'::jsonb`,
    );
  }

  async down(runner: QueryRunner): Promise<void> {
    await runner.query(`ALTER TABLE "agent_messages" DROP COLUMN "textFiles"`);
  }
}
