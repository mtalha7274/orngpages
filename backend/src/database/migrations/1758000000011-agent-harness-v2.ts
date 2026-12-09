/* oxlint-disable eslint/no-await-in-loop -- a one-time copy: rows are inserted in order, per project */
import type { MigrationInterface, QueryRunner } from 'typeorm';
import { uuidv7 } from 'uuidv7';

interface LegacyRow {
  id: string;
  projectId: string;
  turnId: string | null;
  role: 'USER' | 'ASSISTANT' | 'TOOL';
  content: string;
  toolCalls: { id: string; name: string; arguments: unknown; label?: string }[] | null;
  toolCallId: string | null;
  toolName: string | null;
  toolResult: unknown;
  ui: Record<string, unknown> | null;
  createdAt: Date;
}

interface LegacyTurn {
  id: string;
  projectId: string;
  status: 'RUNNING' | 'COMPLETED' | 'FAILED' | 'ABORTED';
  promptVersion: string;
  model: string | null;
  error: string | null;
  idempotencyKey: string | null;
  startedAt: Date;
  finishedAt: Date | null;
}

const RUN_STATUS: Record<LegacyTurn['status'], string> = {
  RUNNING: 'INTERRUPTED',
  COMPLETED: 'COMPLETED',
  FAILED: 'FAILED',
  ABORTED: 'ABORTED',
};

function toolSummary(result: unknown): {
  ok: boolean;
  summary: string | null;
  changeSetId: string | null;
  affected: string[];
} {
  const value = (result ?? {}) as {
    ok?: boolean;
    summary?: string;
    changeSetId?: string;
    affectedSectionIds?: string[];
    error?: { message?: string };
  };
  const ok = value.ok === true;
  return {
    ok,
    summary: ok ? (value.summary ?? null) : (value.error?.message ?? null),
    changeSetId: ok ? (value.changeSetId ?? null) : null,
    affected: ok ? (value.affectedSectionIds ?? []) : [],
  };
}

/**
 * AGENT-PLAN A2: the AI v2 agent harness tables (chats, runs, UIMessage rows, compactions), `turnId` →
 * `runId` on `change_sets`/`ai_usages`, then a one-time import of every project's old single-thread chat
 * into an "Earlier chat" session, and finally the old `chat_turns`/`chat_messages` tables are dropped. Pre-
 * launch clean break: `down` recreates the old tables empty rather than trying to convert back.
 */
export class AgentHarnessV21758000000011 implements MigrationInterface {
  name = 'AgentHarnessV21758000000011';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX "public"."change_set_idempotency"`);
    await queryRunner.query(`ALTER TABLE "ai_usages" RENAME COLUMN "turnId" TO "runId"`);
    await queryRunner.query(`ALTER TABLE "change_sets" RENAME COLUMN "turnId" TO "runId"`);
    await queryRunner.query(
      `CREATE TYPE "public"."agent_compactions_trigger_enum" AS ENUM('AUTO', 'PRE_RUN', 'MANUAL')`,
    );
    await queryRunner.query(
      `CREATE TABLE "agent_compactions" ("id" uuid NOT NULL, "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "sessionId" uuid NOT NULL, "throughMessageId" text NOT NULL, "throughCreatedAt" TIMESTAMP WITH TIME ZONE NOT NULL, "summary" text NOT NULL, "trigger" "public"."agent_compactions_trigger_enum" NOT NULL, "tokensBefore" integer NOT NULL, "tokensAfter" integer NOT NULL, "model" text NOT NULL, CONSTRAINT "PK_4a4c92dc3c97bef1f2cfc066bcd" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_7c5faac77e1d2a8f6caa9dea78" ON "agent_compactions"  ("sessionId", "createdAt") `,
    );
    await queryRunner.query(
      `CREATE TYPE "public"."agent_sessions_titlesource_enum" AS ENUM('AUTO', 'OWNER')`,
    );
    await queryRunner.query(
      `CREATE TYPE "public"."agent_sessions_status_enum" AS ENUM('ACTIVE', 'ARCHIVED')`,
    );
    await queryRunner.query(
      `CREATE TABLE "agent_sessions" ("id" uuid NOT NULL, "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "updatedAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "projectId" uuid NOT NULL, "userId" uuid NOT NULL, "title" text NOT NULL DEFAULT 'New chat', "titleSource" "public"."agent_sessions_titlesource_enum" NOT NULL DEFAULT 'AUTO', "status" "public"."agent_sessions_status_enum" NOT NULL DEFAULT 'ACTIVE', "lastActivityAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "lastContextTokens" integer, "activeCompactionId" uuid, CONSTRAINT "PK_56f9e856ca24a6064c903044605" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_1dc4604729f334091534ddd6ca" ON "agent_sessions"  ("projectId", "status", "lastActivityAt") `,
    );
    await queryRunner.query(
      `CREATE TYPE "public"."agent_messages_role_enum" AS ENUM('user', 'assistant', 'system')`,
    );
    await queryRunner.query(
      `CREATE TABLE "agent_messages" ("id" text NOT NULL, "sessionId" uuid NOT NULL, "projectId" uuid NOT NULL, "runId" uuid, "role" "public"."agent_messages_role_enum" NOT NULL, "parts" jsonb NOT NULL DEFAULT '[]', "metadata" jsonb NOT NULL DEFAULT '{}', "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "updatedAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "PK_8c7cdeda30e81dba421925df4fe" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_83327b0ba102c23d4b9a8fdc59" ON "agent_messages"  ("projectId", "createdAt") `,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_042c83ebac0275c8591e9dd367" ON "agent_messages"  ("sessionId", "createdAt") `,
    );
    await queryRunner.query(
      `CREATE TYPE "public"."agent_runs_status_enum" AS ENUM('QUEUED', 'RUNNING', 'AWAITING_APPROVAL', 'COMPLETED', 'FAILED', 'ABORTED', 'INTERRUPTED', 'CANCELLED')`,
    );
    await queryRunner.query(
      `CREATE TABLE "agent_runs" ("id" uuid NOT NULL, "sessionId" uuid NOT NULL, "projectId" uuid NOT NULL, "userId" uuid NOT NULL, "triggerMessageId" text NOT NULL, "status" "public"."agent_runs_status_enum" NOT NULL DEFAULT 'QUEUED', "idempotencyKey" text, "clientTimezone" text NOT NULL DEFAULT 'UTC', "model" text, "promptVersion" text NOT NULL, "stepCount" integer NOT NULL DEFAULT '0', "inputTokens" integer NOT NULL DEFAULT '0', "outputTokens" integer NOT NULL DEFAULT '0', "cachedTokens" integer NOT NULL DEFAULT '0', "costUsd" numeric(10,6) NOT NULL DEFAULT '0', "error" jsonb, "pendingApproval" jsonb, "heartbeatAt" TIMESTAMP WITH TIME ZONE, "queuedAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "startedAt" TIMESTAMP WITH TIME ZONE, "finishedAt" TIMESTAMP WITH TIME ZONE, CONSTRAINT "PK_442f7e0ec4ae860cf17edc57825" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "IDX_2b5758f76ffe7f52ac02c7f04c" ON "agent_runs"  ("idempotencyKey") WHERE "idempotencyKey" IS NOT NULL`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "agent_run_one_running_per_project" ON "agent_runs"  ("projectId") WHERE "status" = 'RUNNING'`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_d4b9210d4328b8055a76013e0d" ON "agent_runs"  ("projectId", "status", "queuedAt") `,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "change_set_idempotency" ON "change_sets"  ("runId", "toolCallId") WHERE "runId" IS NOT NULL AND "toolCallId" IS NOT NULL`,
    );
    await queryRunner.query(
      `ALTER TABLE "agent_sessions" ADD CONSTRAINT "FK_3c4fbc4153fb46b9ff94b0a7f0c" FOREIGN KEY ("projectId") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "agent_sessions" ADD CONSTRAINT "FK_40a6b0600d60c067ae0f8659ce0" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "agent_messages" ADD CONSTRAINT "FK_2f31beb174c2443c9b425ecc77f" FOREIGN KEY ("sessionId") REFERENCES "agent_sessions"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
    await this.importLegacyChats(queryRunner);
    await queryRunner.query(`DROP TABLE "chat_messages"`);
    await queryRunner.query(`DROP TYPE "public"."chat_messages_role_enum"`);
    await queryRunner.query(`DROP TABLE "chat_turns"`);
    await queryRunner.query(`DROP TYPE "public"."chat_turns_status_enum"`);
  }

  /** A2.3: one "Earlier chat" per project with history, one run per old turn, and one `UIMessage` per user
   * message and per turn's worth of assistant/tool rows. */
  private async importLegacyChats(queryRunner: QueryRunner): Promise<void> {
    const projects = (await queryRunner.query(
      `SELECT DISTINCT m."projectId", p."userId" FROM "chat_messages" m JOIN "projects" p ON p."id" = m."projectId"`,
    )) as { projectId: string; userId: string }[];

    for (const { projectId, userId } of projects) {
      const rows = (await queryRunner.query(
        `SELECT * FROM "chat_messages" WHERE "projectId" = $1 ORDER BY "createdAt" ASC, "id" ASC`,
        [projectId],
      )) as LegacyRow[];
      const turns = (await queryRunner.query(`SELECT * FROM "chat_turns" WHERE "projectId" = $1`, [
        projectId,
      ])) as LegacyTurn[];
      if (rows.length === 0) {
        continue;
      }
      const sessionId = uuidv7();
      const lastActivity = rows[rows.length - 1]!.createdAt;
      await queryRunner.query(
        `INSERT INTO "agent_sessions" ("id", "projectId", "userId", "title", "titleSource", "status", "lastActivityAt", "createdAt", "updatedAt")
         VALUES ($1, $2, $3, 'Earlier chat', 'OWNER', 'ACTIVE', $4, $5, $4)`,
        [sessionId, projectId, userId, lastActivity, rows[0]!.createdAt],
      );

      const firstUserByTurn = new Map<string, string>();
      for (const row of rows) {
        if (row.role === 'USER' && row.turnId && !firstUserByTurn.has(row.turnId)) {
          firstUserByTurn.set(row.turnId, row.id);
        }
      }
      for (const turn of turns) {
        await queryRunner.query(
          `INSERT INTO "agent_runs" ("id", "sessionId", "projectId", "userId", "triggerMessageId", "status", "idempotencyKey", "model", "promptVersion", "error", "queuedAt", "startedAt", "finishedAt")
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $11, $12)`,
          [
            turn.id,
            sessionId,
            projectId,
            userId,
            firstUserByTurn.get(turn.id) ?? turn.id,
            RUN_STATUS[turn.status],
            turn.idempotencyKey,
            turn.model,
            turn.promptVersion,
            turn.error
              ? JSON.stringify({ code: 'LEGACY', message: turn.error, retryable: false })
              : null,
            turn.startedAt,
            turn.finishedAt ?? turn.startedAt,
          ],
        );
      }

      const toolRowByCallId = new Map(
        rows
          .filter((row) => row.role === 'TOOL' && row.toolCallId)
          .map((row) => [row.toolCallId!, row]),
      );
      const assistantRowsByTurn = new Map<string, LegacyRow[]>();
      const turnOrder: string[] = [];
      for (const row of rows) {
        if (row.role === 'USER') {
          const ui = (row.ui ?? {}) as { attachmentAssetIds?: string[]; sectionRefs?: unknown[] };
          await this.insertMessage(queryRunner, {
            id: row.id,
            sessionId,
            projectId,
            runId: row.turnId,
            role: 'user',
            parts: [{ type: 'text', text: row.content }],
            metadata: {
              createdAt: row.createdAt.toISOString(),
              runId: row.turnId,
              status: 'complete',
              sectionRefs: ui.sectionRefs ?? [],
              attachmentAssetIds: ui.attachmentAssetIds ?? [],
              optionId: null,
            },
            createdAt: row.createdAt,
          });
          continue;
        }
        if (row.role !== 'ASSISTANT' || !row.turnId) {
          continue;
        }
        if (!assistantRowsByTurn.has(row.turnId)) {
          assistantRowsByTurn.set(row.turnId, []);
          turnOrder.push(row.turnId);
        }
        assistantRowsByTurn.get(row.turnId)!.push(row);
      }

      for (const turnId of turnOrder) {
        const assistantRows = assistantRowsByTurn.get(turnId)!;
        const parts: Record<string, unknown>[] = [];
        for (const row of assistantRows) {
          if (row.content.trim()) {
            parts.push({ type: 'text', text: row.content, state: 'done' });
          }
          for (const call of row.toolCalls ?? []) {
            const toolRow = toolRowByCallId.get(call.id);
            const result = toolSummary(toolRow?.toolResult);
            parts.push({
              type: `tool-${call.name}`,
              toolCallId: call.id,
              state: 'output-available',
              input: call.arguments ?? {},
              output: toolRow?.toolResult ?? {
                ok: false,
                error: { code: 'MISSING', message: 'No result.' },
              },
            });
            parts.push({
              type: 'data-step',
              id: call.id,
              data: {
                toolCallId: call.id,
                label: call.label ?? call.name,
                status: result.ok ? 'done' : 'failed',
                summary: result.summary,
                changeSetId: result.changeSetId,
                affectedSectionIds: result.affected,
                before: null,
                after: null,
                undone: false,
              },
            });
          }
        }
        const finalRow = assistantRows[assistantRows.length - 1]!;
        const ui = (finalRow.ui ?? {}) as {
          options?: unknown;
          cards?: unknown[];
          suggestions?: string[];
        };
        if (ui.options) {
          parts.push({ type: 'data-options', id: `options-${turnId}`, data: ui.options });
        }
        for (const [index, card] of (ui.cards ?? []).entries()) {
          parts.push({ type: 'data-card', id: `card-${turnId}-${index}`, data: card });
        }
        if (ui.suggestions && ui.suggestions.length > 0) {
          parts.push({
            type: 'data-suggestions',
            id: `suggestions-${turnId}`,
            data: { items: ui.suggestions.slice(0, 3) },
          });
        }
        await this.insertMessage(queryRunner, {
          id: finalRow.id,
          sessionId,
          projectId,
          runId: turnId,
          role: 'assistant',
          parts,
          metadata: {
            createdAt: finalRow.createdAt.toISOString(),
            runId: turnId,
            status: 'complete',
            sectionRefs: [],
            attachmentAssetIds: [],
            optionId: null,
          },
          createdAt: finalRow.createdAt,
        });
      }
    }
  }

  private async insertMessage(
    queryRunner: QueryRunner,
    message: {
      id: string;
      sessionId: string;
      projectId: string;
      runId: string | null;
      role: 'user' | 'assistant';
      parts: unknown[];
      metadata: Record<string, unknown>;
      createdAt: Date;
    },
  ): Promise<void> {
    await queryRunner.query(
      `INSERT INTO "agent_messages" ("id", "sessionId", "projectId", "runId", "role", "parts", "metadata", "createdAt", "updatedAt")
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $8)`,
      [
        message.id,
        message.sessionId,
        message.projectId,
        message.runId,
        message.role,
        JSON.stringify(message.parts),
        JSON.stringify(message.metadata),
        message.createdAt,
      ],
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TYPE "public"."chat_messages_role_enum" AS ENUM('USER', 'ASSISTANT', 'TOOL')`,
    );
    await queryRunner.query(
      `CREATE TABLE "chat_messages" ("id" uuid NOT NULL, "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "projectId" uuid NOT NULL, "turnId" uuid, "role" "public"."chat_messages_role_enum" NOT NULL, "content" text NOT NULL DEFAULT '', "toolCalls" jsonb, "toolCallId" text, "toolName" text, "toolResult" jsonb, "ui" jsonb, CONSTRAINT "PK_40c55ee0e571e268b0d3cd37d10" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_8e2f3207cb839cb44d03547509" ON "chat_messages"  ("projectId", "createdAt") `,
    );
    await queryRunner.query(
      `CREATE TYPE "public"."chat_turns_status_enum" AS ENUM('RUNNING', 'COMPLETED', 'FAILED', 'ABORTED')`,
    );
    await queryRunner.query(
      `CREATE TABLE "chat_turns" ("id" uuid NOT NULL, "projectId" uuid NOT NULL, "status" "public"."chat_turns_status_enum" NOT NULL DEFAULT 'RUNNING', "promptVersion" character varying NOT NULL, "model" text, "error" text, "idempotencyKey" text, "startedAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "finishedAt" TIMESTAMP WITH TIME ZONE, CONSTRAINT "PK_9c119ef89d559a27ddc02f9d9ab" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "IDX_cef4c763f40a4d91ac0b74ff9b" ON "chat_turns"  ("idempotencyKey") WHERE "idempotencyKey" IS NOT NULL`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "chat_turn_one_running_per_project" ON "chat_turns"  ("projectId") WHERE "status" = 'RUNNING'`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_5a4fe0d3cbbb7e8a7330676068" ON "chat_turns"  ("projectId", "startedAt") `,
    );
    await queryRunner.query(
      `ALTER TABLE "chat_messages" ADD CONSTRAINT "FK_75c3820dfc49f4e5acd43f53dcf" FOREIGN KEY ("projectId") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "chat_turns" ADD CONSTRAINT "FK_fd5f09e5427d327b08aaf7823ab" FOREIGN KEY ("projectId") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "agent_messages" DROP CONSTRAINT "FK_2f31beb174c2443c9b425ecc77f"`,
    );
    await queryRunner.query(
      `ALTER TABLE "agent_sessions" DROP CONSTRAINT "FK_40a6b0600d60c067ae0f8659ce0"`,
    );
    await queryRunner.query(
      `ALTER TABLE "agent_sessions" DROP CONSTRAINT "FK_3c4fbc4153fb46b9ff94b0a7f0c"`,
    );
    await queryRunner.query(`DROP INDEX "public"."change_set_idempotency"`);
    await queryRunner.query(`DROP INDEX "public"."IDX_d4b9210d4328b8055a76013e0d"`);
    await queryRunner.query(`DROP INDEX "public"."agent_run_one_running_per_project"`);
    await queryRunner.query(`DROP INDEX "public"."IDX_2b5758f76ffe7f52ac02c7f04c"`);
    await queryRunner.query(`DROP TABLE "agent_runs"`);
    await queryRunner.query(`DROP TYPE "public"."agent_runs_status_enum"`);
    await queryRunner.query(`DROP INDEX "public"."IDX_042c83ebac0275c8591e9dd367"`);
    await queryRunner.query(`DROP INDEX "public"."IDX_83327b0ba102c23d4b9a8fdc59"`);
    await queryRunner.query(`DROP TABLE "agent_messages"`);
    await queryRunner.query(`DROP TYPE "public"."agent_messages_role_enum"`);
    await queryRunner.query(`DROP INDEX "public"."IDX_1dc4604729f334091534ddd6ca"`);
    await queryRunner.query(`DROP TABLE "agent_sessions"`);
    await queryRunner.query(`DROP TYPE "public"."agent_sessions_status_enum"`);
    await queryRunner.query(`DROP TYPE "public"."agent_sessions_titlesource_enum"`);
    await queryRunner.query(`DROP INDEX "public"."IDX_7c5faac77e1d2a8f6caa9dea78"`);
    await queryRunner.query(`DROP TABLE "agent_compactions"`);
    await queryRunner.query(`DROP TYPE "public"."agent_compactions_trigger_enum"`);
    await queryRunner.query(`ALTER TABLE "change_sets" RENAME COLUMN "runId" TO "turnId"`);
    await queryRunner.query(`ALTER TABLE "ai_usages" RENAME COLUMN "runId" TO "turnId"`);
    await queryRunner.query(
      `CREATE UNIQUE INDEX "change_set_idempotency" ON "change_sets" USING btree ("toolCallId", "turnId") WHERE (("turnId" IS NOT NULL) AND ("toolCallId" IS NOT NULL))`,
    );
  }
}
