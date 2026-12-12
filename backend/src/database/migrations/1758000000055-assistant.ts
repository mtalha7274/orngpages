import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * How a passage is indexed: title and heading weighted above the body, in the passage's own language. Written out here
 * (a migration is history): OrngBot's entity, now in the hosted repo, declares the same expression.
 */
const PASSAGE_SEARCH_EXPRESSION = `setweight(to_tsvector("language", coalesce("title", '') || ' ' || coalesce("heading", '')), 'A') || setweight(to_tsvector("language", "body"), 'B')`;

/**
 * ORNGBOT-PLAN §6 (OB2): the chat assistant's bots, memory, conversations, leads and daily usage, plus the per-account
 * switch and the bot on AI usage rows. Additive only: new tables and two nullable columns.
 */
export class Assistant1758000000055 implements MigrationInterface {
  name = 'Assistant1758000000055';

  async up(runner: QueryRunner): Promise<void> {
    await runner.query(`
      CREATE TABLE "assistant_bots" (
        "id" uuid NOT NULL,
        "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        "updatedAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        "userId" uuid NOT NULL,
        "projectId" uuid,
        "publicId" text NOT NULL,
        "businessName" text NOT NULL,
        "name" text NOT NULL,
        "greeting" text NOT NULL,
        "accentColor" text NOT NULL,
        "position" text NOT NULL DEFAULT 'right',
        "allowedDomains" text[] NOT NULL DEFAULT '{}',
        "dailyCapMicros" bigint NOT NULL DEFAULT 0,
        "leadEmail" citext,
        "language" regconfig NOT NULL DEFAULT 'english',
        "pausedAt" TIMESTAMP WITH TIME ZONE,
        CONSTRAINT "PK_assistant_bots" PRIMARY KEY ("id"),
        CONSTRAINT "UQ_assistant_bots_public" UNIQUE ("publicId"),
        CONSTRAINT "CHK_assistant_bots_position" CHECK ("position" IN ('right', 'left')),
        CONSTRAINT "FK_assistant_bots_user" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE,
        CONSTRAINT "FK_assistant_bots_project"
          FOREIGN KEY ("projectId") REFERENCES "projects"("id") ON DELETE SET NULL
      )`);
    await runner.query(
      `CREATE UNIQUE INDEX "UQ_assistant_bots_user" ON "assistant_bots" ("userId")`,
    );
    await runner.query(
      `CREATE UNIQUE INDEX "UQ_assistant_bots_project" ON "assistant_bots" ("projectId") WHERE "projectId" IS NOT NULL`,
    );

    await runner.query(`
      CREATE TABLE "assistant_sources" (
        "id" uuid NOT NULL,
        "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        "updatedAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        "botId" uuid NOT NULL,
        "kind" text NOT NULL,
        "title" text NOT NULL,
        "url" text,
        "schedule" text,
        "status" text NOT NULL DEFAULT 'pending',
        "error" text,
        "pages" integer NOT NULL DEFAULT 0,
        "chars" integer NOT NULL DEFAULT 0,
        "contentHash" text,
        "fileKey" text,
        "body" text,
        "lastSyncedAt" TIMESTAMP WITH TIME ZONE,
        "nextSyncAt" TIMESTAMP WITH TIME ZONE,
        "failures" integer NOT NULL DEFAULT 0,
        CONSTRAINT "PK_assistant_sources" PRIMARY KEY ("id"),
        CONSTRAINT "CHK_assistant_sources_kind" CHECK ("kind" IN ('website', 'text', 'file', 'live', 'site')),
        CONSTRAINT "CHK_assistant_sources_status" CHECK ("status" IN ('pending', 'syncing', 'ready', 'failed')),
        CONSTRAINT "CHK_assistant_sources_schedule" CHECK ("schedule" IS NULL OR "schedule" IN ('daily', 'weekly')),
        CONSTRAINT "FK_assistant_sources_bot" FOREIGN KEY ("botId") REFERENCES "assistant_bots"("id") ON DELETE CASCADE
      )`);
    await runner.query(
      `CREATE INDEX "IDX_assistant_sources_bot" ON "assistant_sources" ("botId", "createdAt")`,
    );
    await runner.query(
      `CREATE INDEX "IDX_assistant_sources_due" ON "assistant_sources" ("nextSyncAt") WHERE "nextSyncAt" IS NOT NULL`,
    );

    await runner.query(`
      CREATE TABLE "assistant_passages" (
        "id" uuid NOT NULL,
        "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        "botId" uuid NOT NULL,
        "sourceId" uuid NOT NULL,
        "position" integer NOT NULL,
        "pageUrl" text,
        "title" text NOT NULL,
        "heading" text NOT NULL DEFAULT '',
        "body" text NOT NULL,
        "tokens" integer NOT NULL,
        "core" boolean NOT NULL DEFAULT false,
        "language" regconfig NOT NULL DEFAULT 'english',
        "search" tsvector GENERATED ALWAYS AS (${PASSAGE_SEARCH_EXPRESSION}) STORED,
        CONSTRAINT "PK_assistant_passages" PRIMARY KEY ("id"),
        CONSTRAINT "FK_assistant_passages_bot" FOREIGN KEY ("botId") REFERENCES "assistant_bots"("id") ON DELETE CASCADE,
        CONSTRAINT "FK_assistant_passages_source"
          FOREIGN KEY ("sourceId") REFERENCES "assistant_sources"("id") ON DELETE CASCADE
      )`);
    await runner.query(
      `CREATE INDEX "IDX_assistant_passages_source" ON "assistant_passages" ("sourceId", "position")`,
    );
    await runner.query(
      `CREATE INDEX "IDX_assistant_passages_bot" ON "assistant_passages" ("botId")`,
    );
    await runner.query(
      `CREATE INDEX "IDX_assistant_passages_search" ON "assistant_passages" USING gin ("search")`,
    );

    await runner.query(`
      CREATE TABLE "assistant_conversations" (
        "id" uuid NOT NULL,
        "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        "updatedAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        "botId" uuid NOT NULL,
        "visitorId" text NOT NULL,
        "pageUrl" text,
        "country" text,
        "messageCount" integer NOT NULL DEFAULT 0,
        "answeredCount" integer NOT NULL DEFAULT 0,
        "costMicros" bigint NOT NULL DEFAULT 0,
        "leadId" uuid,
        "test" boolean NOT NULL DEFAULT false,
        "lastMessageAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        CONSTRAINT "PK_assistant_conversations" PRIMARY KEY ("id"),
        CONSTRAINT "FK_assistant_conversations_bot"
          FOREIGN KEY ("botId") REFERENCES "assistant_bots"("id") ON DELETE CASCADE
      )`);
    await runner.query(
      `CREATE INDEX "IDX_assistant_conversations_bot" ON "assistant_conversations" ("botId", "lastMessageAt")`,
    );

    await runner.query(`
      CREATE TABLE "assistant_messages" (
        "id" uuid NOT NULL,
        "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        "conversationId" uuid NOT NULL,
        "role" text NOT NULL,
        "text" text NOT NULL,
        "outcome" text,
        "passages" jsonb NOT NULL DEFAULT '[]',
        "costMicros" bigint NOT NULL DEFAULT 0,
        "ms" integer,
        CONSTRAINT "PK_assistant_messages" PRIMARY KEY ("id"),
        CONSTRAINT "CHK_assistant_messages_role" CHECK ("role" IN ('visitor', 'assistant')),
        CONSTRAINT "CHK_assistant_messages_outcome"
          CHECK ("outcome" IS NULL OR "outcome" IN ('answered', 'no_answer', 'limited', 'error')),
        CONSTRAINT "FK_assistant_messages_conversation"
          FOREIGN KEY ("conversationId") REFERENCES "assistant_conversations"("id") ON DELETE CASCADE
      )`);
    await runner.query(
      `CREATE INDEX "IDX_assistant_messages_conversation" ON "assistant_messages" ("conversationId", "createdAt")`,
    );

    await runner.query(`
      CREATE TABLE "assistant_leads" (
        "id" uuid NOT NULL,
        "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        "botId" uuid NOT NULL,
        "conversationId" uuid,
        "name" text NOT NULL,
        "email" citext NOT NULL,
        "message" text NOT NULL DEFAULT '',
        "contactId" uuid,
        "emailedAt" TIMESTAMP WITH TIME ZONE,
        CONSTRAINT "PK_assistant_leads" PRIMARY KEY ("id"),
        CONSTRAINT "FK_assistant_leads_bot" FOREIGN KEY ("botId") REFERENCES "assistant_bots"("id") ON DELETE CASCADE,
        CONSTRAINT "FK_assistant_leads_conversation"
          FOREIGN KEY ("conversationId") REFERENCES "assistant_conversations"("id") ON DELETE SET NULL,
        CONSTRAINT "FK_assistant_leads_contact" FOREIGN KEY ("contactId") REFERENCES "contacts"("id") ON DELETE SET NULL
      )`);
    await runner.query(
      `CREATE INDEX "IDX_assistant_leads_bot" ON "assistant_leads" ("botId", "createdAt")`,
    );

    await runner.query(`
      CREATE TABLE "assistant_usage_daily" (
        "botId" uuid NOT NULL,
        "day" date NOT NULL,
        "answers" integer NOT NULL DEFAULT 0,
        "noAnswers" integer NOT NULL DEFAULT 0,
        "limited" integer NOT NULL DEFAULT 0,
        "costMicros" bigint NOT NULL DEFAULT 0,
        CONSTRAINT "PK_assistant_usage_daily" PRIMARY KEY ("botId", "day")
      )`);

    await runner.query(
      `ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "assistantEnabledAt" TIMESTAMP WITH TIME ZONE`,
    );
    await runner.query(`ALTER TABLE "ai_usages" ADD COLUMN IF NOT EXISTS "botId" uuid`);
  }

  async down(runner: QueryRunner): Promise<void> {
    await runner.query(`ALTER TABLE "ai_usages" DROP COLUMN IF EXISTS "botId"`);
    await runner.query(`ALTER TABLE "users" DROP COLUMN IF EXISTS "assistantEnabledAt"`);
    await runner.query(`DROP TABLE "assistant_usage_daily"`);
    await runner.query(`DROP TABLE "assistant_leads"`);
    await runner.query(`DROP TABLE "assistant_messages"`);
    await runner.query(`DROP TABLE "assistant_conversations"`);
    await runner.query(`DROP TABLE "assistant_passages"`);
    await runner.query(`DROP TABLE "assistant_sources"`);
    await runner.query(`DROP TABLE "assistant_bots"`);
  }
}
