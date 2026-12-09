import {
  type AgentMessageMetadata,
  type AgentUIMessage,
  type MessagesPage,
  OPTION_ID_SEPARATOR,
  OTHER_OPTION_ID,
} from '@repo/shared/agent';
import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, LessThan, Repository } from 'typeorm';
import type { QueryDeepPartialEntity } from 'typeorm/query-builder/QueryPartialEntity';
import { AgentMessageEntity, ChangeSetEntity, CodeVersionEntity } from '../../database/entities';

export interface SaveMessageInput {
  message: AgentUIMessage;
  sessionId: string;
  projectId: string;
  runId: string | null;
}

const MAX_PAGE = 100;

export function toUIMessage(row: AgentMessageEntity): AgentUIMessage {
  return {
    id: row.id,
    role: row.role,
    parts: row.parts as AgentUIMessage['parts'],
    metadata: {
      createdAt: row.createdAt.toISOString(),
      runId: row.runId,
      status: 'complete',
      sectionRefs: [],
      attachmentAssetIds: [],
      textFiles: [],
      optionId: null,
      ...(row.metadata as Partial<AgentMessageMetadata>),
    },
  };
}

/**
 * `UIMessage` ⇄ `agent_messages` (AGENT-PLAN §4). Assistant rows are upserted at every step, so the id is the
 * primary key and `save` is an upsert, never a blind insert.
 */
@Injectable()
export class MessageStore {
  constructor(
    @InjectRepository(AgentMessageEntity) private readonly messages: Repository<AgentMessageEntity>,
    @InjectRepository(ChangeSetEntity) private readonly changeSets: Repository<ChangeSetEntity>,
    @InjectRepository(CodeVersionEntity)
    private readonly codeVersions: Repository<CodeVersionEntity>,
  ) {}

  async save(input: SaveMessageInput): Promise<void> {
    const { message } = input;
    const { createdAt, ...metadata } = message.metadata ?? ({} as Partial<AgentMessageMetadata>);
    await this.messages.upsert(
      {
        id: message.id,
        sessionId: input.sessionId,
        projectId: input.projectId,
        runId: input.runId,
        role: message.role,
        parts: message.parts as unknown[],
        metadata: metadata as Record<string, unknown>,
        ...(createdAt ? { createdAt: new Date(createdAt) } : {}),
      } as QueryDeepPartialEntity<AgentMessageEntity>,
      { conflictPaths: ['id'] },
    );
  }

  async find(id: string): Promise<AgentMessageEntity | null> {
    return this.messages.findOne({ where: { id } });
  }

  async patchMetadata(id: string, patch: Partial<AgentMessageMetadata>): Promise<void> {
    const row = await this.messages.findOne({ where: { id } });
    if (!row) {
      return;
    }
    await this.messages.update(id, {
      metadata: { ...row.metadata, ...patch },
    } as QueryDeepPartialEntity<AgentMessageEntity>);
  }

  async replaceParts(id: string, parts: unknown[]): Promise<void> {
    await this.messages.update(id, { parts } as QueryDeepPartialEntity<AgentMessageEntity>);
  }

  /** The owner answered a presented prompt (one or more ids joined with `OPTION_ID_SEPARATOR`, or
   * `OTHER_OPTION_ID` for a written answer): the newest prompt it answers renders as answered from now on. The
   * planner's questions (PLAN-MODE-PLAN PM3) are answered together, so every open one in that reply is marked, each
   * with its own picks (a written or skipped answer counts as `OTHER_OPTION_ID`). */
  async markOptionAnswered(sessionId: string, optionId: string): Promise<void> {
    const ids = optionId.split(OPTION_ID_SEPARATOR).filter(Boolean);
    const rows = await this.messages.find({
      where: { sessionId, role: 'assistant' },
      order: { createdAt: 'DESC' },
      take: 5,
    });
    type OptionsPart = {
      type: string;
      data?: {
        options?: { id: string }[];
        answeredOptionId?: string | null;
        answeredOptionIds?: string[];
        planner?: boolean;
      };
    };
    const answers = (part: OptionsPart) =>
      part.type === 'data-options' &&
      (ids.includes(OTHER_OPTION_ID)
        ? !part.data?.answeredOptionId
        : Boolean(part.data?.options?.some((option) => ids.includes(option.id))));
    for (const row of rows) {
      const parts = row.parts as OptionsPart[];
      const index = parts.findIndex(answers);
      if (index !== -1) {
        const together = parts[index]!.data?.planner === true;
        // oxlint-disable-next-line oxc/no-map-spread -- Keep stored message parts immutable.
        const next = parts.map((part, at) => {
          const open = part.type === 'data-options' && !part.data?.answeredOptionId;
          if (at !== index && !(together && open && part.data?.planner)) {
            return part;
          }
          const own = ids.filter((id) => part.data?.options?.some((option) => option.id === id));
          const picked = !together ? ids : own.length > 0 ? own : [OTHER_OPTION_ID];
          return {
            ...part,
            data: { ...part.data, answeredOptionId: picked[0] ?? null, answeredOptionIds: picked },
          };
        });
        // eslint-disable-next-line no-await-in-loop -- stops at the first (newest) match
        await this.replaceParts(row.id, next);
        return;
      }
    }
  }

  /** APP-INTENT-PLAN AD10/AD16: a details form or secret card was saved or skipped; it's read-only from now on. */
  async markFormAnswered(
    sessionId: string,
    formId: string,
    answer: 'saved' | 'skipped',
  ): Promise<void> {
    const rows = await this.messages.find({
      where: { sessionId, role: 'assistant' },
      order: { createdAt: 'DESC' },
      take: 10,
    });
    for (const row of rows) {
      const parts = row.parts as { type: string; id?: string; data?: Record<string, unknown> }[];
      const index = parts.findIndex(
        (part) =>
          (part.type === 'data-details' || part.type === 'data-secret') && part.id === formId,
      );
      if (index !== -1) {
        const next = [...parts];
        next[index] = { ...parts[index]!, data: { ...parts[index]!.data, answer } };
        // eslint-disable-next-line no-await-in-loop -- stops at the first (newest) match
        await this.replaceParts(row.id, next);
        return;
      }
    }
  }

  /** Everything in a chat, oldest first: what the context builder works from. */
  async listForSession(sessionId: string): Promise<AgentUIMessage[]> {
    const rows = await this.messages.find({
      where: { sessionId },
      order: { createdAt: 'ASC', id: 'ASC' },
    });
    return rows.map(toUIMessage);
  }

  /**
   * One page of a chat for the dashboard (A7.1), newest page first, items oldest-first. The assistant message
   * of a still-live run is left out: the run's own stream carries it in full, and including a half-persisted
   * copy here would render its parts twice once the stream replays.
   */
  async page(
    sessionId: string,
    before: string | null,
    limit: number,
    liveRunIds: string[],
  ): Promise<MessagesPage> {
    const take = Math.min(Math.max(limit, 1), MAX_PAGE);
    const cursor = before
      ? await this.messages.findOne({ where: { id: before, sessionId } })
      : null;
    const rows = await this.messages.find({
      where: {
        sessionId,
        ...(cursor ? { createdAt: LessThan(cursor.createdAt) } : {}),
      },
      order: { createdAt: 'DESC', id: 'DESC' },
      take: take + 1,
    });
    const hasMore = rows.length > take;
    const pageRows = rows
      .slice(0, take)
      .filter((row) => !(row.role === 'assistant' && row.runId && liveRunIds.includes(row.runId)))
      .toReversed();
    const items = orderSteeredBeforeReplies(pageRows.map(toUIMessage));
    await this.markUndoneSteps(items);
    return { items, nextCursor: hasMore ? (rows[take - 1]?.id ?? null) : null };
  }

  /** `data-step.undone` is derived from the change set's `revertedAt`, so an Undo from anywhere (the step row,
   * the top bar, "change it back") shows up on every step that made that change. */
  private async markUndoneSteps(items: AgentUIMessage[]): Promise<void> {
    const ids = new Set<string>();
    for (const message of items) {
      for (const part of message.parts) {
        if (part.type === 'data-step' && part.data.changeSetId) {
          ids.add(part.data.changeSetId);
        }
      }
    }
    if (ids.size === 0) {
      return;
    }
    // Step ids are code version ids (CODE-SITE-PLAN C5); older chats point at section-era change sets.
    const where = { id: In([...ids]) };
    const select = { id: true, revertedAt: true } as const;
    const reverted = [
      ...(await this.codeVersions.find({ where, select })),
      ...(await this.changeSets.find({ where, select })),
    ];
    const undone = new Set(reverted.filter((row) => row.revertedAt).map((row) => row.id));
    for (const message of items) {
      for (const part of message.parts) {
        if (part.type === 'data-step' && part.data.changeSetId) {
          part.data.undone = undone.has(part.data.changeSetId);
        }
      }
    }
  }
}

/**
 * A message added mid-run is shown inside the reply that took it in (its `data-steer` part, at the step where the AI
 * read it), so its own row would show it twice: it's left out. One not taken in yet (the run is still going) stays,
 * and the chat shows it above the message box until it is.
 */
export function orderSteeredBeforeReplies(items: AgentUIMessage[]): AgentUIMessage[] {
  const folded = new Set(
    items.flatMap((message) =>
      message.role === 'assistant'
        ? message.parts.flatMap((part) => (part.type === 'data-steer' ? [part.data.messageId] : []))
        : [],
    ),
  );
  if (folded.size === 0) return items;
  return items.filter((message) => !(message.role === 'user' && folded.has(message.id)));
}
