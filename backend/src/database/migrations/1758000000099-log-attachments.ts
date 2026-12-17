import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * YOUR-AI-PLAN YA1.2: images and text files the owner attaches to a message for their AI. Additive: a new, empty table,
 * gone with its project or its message.
 */
export class LogAttachments1758000000099 implements MigrationInterface {
  name = 'LogAttachments1758000000099';

  async up(runner: QueryRunner): Promise<void> {
    await runner.query(
      `CREATE TABLE "project_log_attachments" (
        "id" uuid NOT NULL,
        "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        "projectId" uuid NOT NULL,
        "entryId" uuid,
        "kind" text NOT NULL,
        "name" text NOT NULL,
        "mimeType" text NOT NULL,
        "bytes" integer NOT NULL,
        "width" integer,
        "height" integer,
        "chars" integer,
        "storageKey" text,
        "previewKey" text,
        "text" text,
        "savedAssetId" uuid,
        "expiresAt" TIMESTAMP WITH TIME ZONE,
        "expiredAt" TIMESTAMP WITH TIME ZONE,
        "createdBy" uuid NOT NULL,
        CONSTRAINT "PK_project_log_attachments" PRIMARY KEY ("id"),
        CONSTRAINT "CHK_project_log_attachments_kind" CHECK ("kind" IN ('image', 'text')),
        CONSTRAINT "FK_project_log_attachments_project" FOREIGN KEY ("projectId") REFERENCES "projects"("id") ON DELETE CASCADE,
        CONSTRAINT "FK_project_log_attachments_entry" FOREIGN KEY ("entryId") REFERENCES "project_log_entries"("id") ON DELETE CASCADE
      )`,
    );
    await runner.query(
      `CREATE INDEX "IDX_project_log_attachments_entry" ON "project_log_attachments" ("entryId")`,
    );
    await runner.query(
      `CREATE INDEX "IDX_project_log_attachments_project" ON "project_log_attachments" ("projectId", "createdBy")`,
    );
    // The cleanup's two questions (YA1.3): unsent uploads by age, sent ones by their expiry.
    await runner.query(
      `CREATE INDEX "IDX_project_log_attachments_expiry" ON "project_log_attachments" ("expiresAt")
        WHERE "expiredAt" IS NULL`,
    );
  }

  async down(runner: QueryRunner): Promise<void> {
    await runner.query(`DROP TABLE "project_log_attachments"`);
  }
}
