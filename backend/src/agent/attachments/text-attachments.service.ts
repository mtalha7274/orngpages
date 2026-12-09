import type { TextFileKind, TextFileMeta } from '@repo/shared/agent';
import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import type { Repository } from 'typeorm';
import { AgentMessageEntity } from '../../database/entities';
import { type StoredTextFileRow, toMeta } from './text-files';

/** A text file attached to a chat message, with its text (CHAT-ATTACHMENTS-PLAN FA4.1). */
export interface StoredTextFile extends TextFileMeta {
  messageId: string;
  kind: TextFileKind;
  text: string;
}

interface FilesRow {
  id: string;
  textFiles: StoredTextFileRow[] | null;
}

function withMessage(messageId: string, file: StoredTextFileRow): StoredTextFile {
  return { ...toMeta(file), messageId, kind: file.kind, text: file.text };
}

/**
 * FA0.5, FA4: the text of files attached to chat messages, kept in `agent_messages."textFiles"` and never loaded with
 * the message itself. Only user messages carry files. Used by the api (the file viewer, the admin) and the worker
 * (the agent's context and `read_attachment`).
 */
@Injectable()
export class TextAttachmentsService {
  constructor(
    @InjectRepository(AgentMessageEntity) private readonly messages: Repository<AgentMessageEntity>,
  ) {}

  /** Stores a just-saved user message's files (FA4.1). */
  async save(messageId: string, files: readonly StoredTextFileRow[]): Promise<void> {
    if (files.length === 0) return;
    await this.messages.query(
      `UPDATE "agent_messages" SET "textFiles" = $1::jsonb WHERE "id" = $2 AND "role" = 'user'`,
      [JSON.stringify(files), messageId],
    );
  }

  /** The file ids already used in a chat, so a new message's files get ids of their own (`uniqueInChat`). */
  async idsInSession(sessionId: string): Promise<Set<string>> {
    const rows = (await this.messages.query(
      `SELECT DISTINCT f->>'id' AS "id"
         FROM "agent_messages" m, jsonb_array_elements(m."textFiles") f
        WHERE m."sessionId" = $1 AND m."role" = 'user'`,
      [sessionId],
    )) as { id: string }[];
    return new Set(rows.map((row) => row.id));
  }

  async forMessage(messageId: string): Promise<StoredTextFile[]> {
    const rows = (await this.messages.query(
      `SELECT "id", "textFiles" FROM "agent_messages" WHERE "id" = $1 AND "role" = 'user'`,
      [messageId],
    )) as FilesRow[];
    const row = rows[0];
    return (row?.textFiles ?? []).map((file) => withMessage(row!.id, file));
  }

  /** One file of a user message in this chat (FA6.3); null when the file or its message is gone. Ids are unique
   * within a chat; should an older chat repeat one, the newest message's file wins. */
  async findInSession(sessionId: string, fileId: string): Promise<StoredTextFile | null> {
    const rows = (await this.messages.query(
      `SELECT m."id", jsonb_build_array(f) AS "textFiles"
         FROM "agent_messages" m, jsonb_array_elements(m."textFiles") f
        WHERE m."sessionId" = $1 AND m."role" = 'user' AND f->>'id' = $2
        ORDER BY m."createdAt" DESC, m."id" DESC
        LIMIT 1`,
      [sessionId, fileId],
    )) as FilesRow[];
    const row = rows[0];
    const file = row?.textFiles?.[0];
    return row && file ? withMessage(row.id, file) : null;
  }

  /** One file of one message in this chat (the file viewer, FA4.3); null when not found. */
  async findInMessage(
    sessionId: string,
    messageId: string,
    fileId: string,
  ): Promise<StoredTextFile | null> {
    const rows = (await this.messages.query(
      `SELECT m."id", jsonb_build_array(f) AS "textFiles"
         FROM "agent_messages" m, jsonb_array_elements(m."textFiles") f
        WHERE m."sessionId" = $1 AND m."id" = $2 AND m."role" = 'user' AND f->>'id' = $3
        LIMIT 1`,
      [sessionId, messageId, fileId],
    )) as FilesRow[];
    const row = rows[0];
    const file = row?.textFiles?.[0];
    return row && file ? withMessage(row.id, file) : null;
  }

  /** Every message in the chat that has files, oldest first, without the text (FA6.1). */
  async listForSession(sessionId: string): Promise<{ messageId: string; files: TextFileMeta[] }[]> {
    const rows = (await this.messages.query(
      `SELECT m."id",
              (SELECT jsonb_agg(f - 'text' ORDER BY n) FROM jsonb_array_elements(m."textFiles") WITH ORDINALITY AS e(f, n))
                AS "textFiles"
         FROM "agent_messages" m
        WHERE m."sessionId" = $1 AND m."role" = 'user' AND jsonb_array_length(m."textFiles") > 0
        ORDER BY m."createdAt" ASC, m."id" ASC`,
      [sessionId],
    )) as FilesRow[];
    return rows.map((row) => ({
      messageId: row.id,
      files: (row.textFiles ?? []).map((file) => toMeta(file)),
    }));
  }
}
