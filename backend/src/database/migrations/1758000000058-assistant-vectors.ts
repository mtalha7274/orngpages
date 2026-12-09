import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * ORNGBOT-APP-PLAN BA11.1: search by meaning for OrngBot. pgvector, an `embedding vector(1536)` column on passages
 * (`text-embedding-3-small`) and an HNSW index for cosine distance. A Postgres without pgvector (the stock image, the
 * test containers) skips all of it and search stays full-text only; the worker adds it on start once the image has
 * pgvector (`AssistantVectors.ensureSchema`).
 */
export class AssistantVectors1758000000058 implements MigrationInterface {
  name = 'AssistantVectors1758000000058';

  async up(runner: QueryRunner): Promise<void> {
    await runner.query(`
      DO $$
      BEGIN
        IF EXISTS (SELECT 1 FROM pg_available_extensions WHERE name = 'vector') THEN
          EXECUTE 'CREATE EXTENSION IF NOT EXISTS vector';
          EXECUTE 'ALTER TABLE assistant_passages ADD COLUMN IF NOT EXISTS embedding vector(1536)';
          EXECUTE 'CREATE INDEX IF NOT EXISTS "IDX_assistant_passages_embedding" ON assistant_passages USING hnsw (embedding vector_cosine_ops)';
        ELSE
          RAISE NOTICE 'pgvector is not installed: OrngBot searches by words only';
        END IF;
      END $$`);
  }

  async down(runner: QueryRunner): Promise<void> {
    await runner.query(`DROP INDEX IF EXISTS "IDX_assistant_passages_embedding"`);
    await runner.query(`ALTER TABLE assistant_passages DROP COLUMN IF EXISTS embedding`);
  }
}
