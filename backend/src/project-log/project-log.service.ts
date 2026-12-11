import {
  type ActivityData,
  type ActivityStep,
  type HandoffNote,
  handoffNoteMarkdown,
  type LogAuthor,
  type LogCard,
  type LogEntryDto,
  type LogKind,
  type LogPicture,
  LOG_PICTURES_KEPT,
  type LogPageDto,
  LOG_COMPACTION_CHARS,
  LOG_DAILY_MAX,
  LOG_OPEN_CARDS_MAX,
  LOG_TEXT_MAX,
  LOG_AFTER_REPLY_MS,
  LOG_UNREPORTED_MS,
  LOG_WORKING_MS,
  type LogWorking,
  workingState,
  type OwnerHint,
} from '@repo/shared/mcp';
import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';
import type Redis from 'ioredis';
import {
  type DataSource,
  type EntityManager,
  In,
  IsNull,
  LessThan,
  MoreThan,
  type Repository,
} from 'typeorm';
import {
  McpBuilderSessionEntity,
  McpGrantProjectEntity,
  ProjectLogEntryEntity,
} from '../database/entities';
import { ProjectAccess } from '../edition/ports';
import { EventBus } from '../events/event-bus.service';
import { REDIS_CLIENT } from '../redis/redis.module';
import { activityText, canMerge, type LogLine, withStep, workingLabel } from './log-format';

/** The connection writing or reading: its grant and the app's name at the time. */
export interface LogWriter {
  grantId: string;
  clientName: string;
  /** TEAMS-PLAN TM1.2: the person whose AI it is, when the project was shared with them (not the owner). */
  actorUserId?: string | null;
}

/** The project an entry belongs to, and whose screens hear about it. */
export interface LogProject {
  id: string;
  userId: string;
}

/** MF4 5.7: a project's daily entry limit, or the open-cards limit, was reached. */
export class LogLimitError extends Error {
  constructor(
    message: string,
    readonly retryAfterSeconds?: number,
  ) {
    super(message);
  }
}

/** MF11.7: where a project's card pictures are stored (with its uploads, so deleting the project removes them). */
export const changePicturesPrefix = (projectId: string) => `assets/${projectId}/_site/changes/`;
export const changePictureKey = (projectId: string, versionId: string) =>
  `${changePicturesPrefix(projectId)}${versionId}.webp`;

/** Shown as the author of a moved project's note (MF0.11). */
export const PREVIOUS_OWNER = 'Previous owner';

const HASH = (projectId: string) => `project-log:${projectId}`;
/** A project's log counters in Redis (dropped after a move, rebuilt on the next read). */
export const projectLogCounterKey = HASH;
const READS = (projectId: string, grantId: string) => `project-log:${projectId}:reads:${grantId}`;
const UNREPORTED = (projectId: string, grantId: string) =>
  `project-log:${projectId}:unreported:${grantId}`;
const DAY = (projectId: string, day: string) => `project-log:${projectId}:day:${day}`;
/** MF4.9: per connection, what it's doing on the project now (`LogWorking` as JSON). */
const WORKING = (projectId: string) => `project-log:${projectId}:working`;
/** MF4.9: the owner's screens hear of a change in what an app is doing at most this often. */
const WORKING_SENT = (projectId: string) => `project-log:${projectId}:working-sent`;
const WORKING_EVENT_MS = 10_000;
/** MF4.10: the connection is on a request the log already shows (its own "request", or the owner's message it read). */
const ASKED = (projectId: string, grantId: string) => `project-log:${projectId}:asked:${grantId}`;
const ASKED_TTL_SECONDS = 6 * 3_600;
/**
 * MC14.4: the newest owner message a read-only call has passed to this connection without marking it read (read-only
 * tools change nothing the owner sees). Each message reaches a connection once; its next write marks them read.
 */
const SHOWN = (projectId: string, grantId: string) => `project-log:${projectId}:shown:${grantId}`;
const SHOWN_TTL_SECONDS = 7 * 86_400;
/** MF4.15: the connection replied in the last 5 minutes: calls now are the tail of the work it reported. */
const REPLIED = (projectId: string, grantId: string) =>
  `project-log:${projectId}:replied:${grantId}`;

/** MF4.15: the reminder when an app checks the site with changes it hasn't told the owner about. */
export const FINISH_REMINDER =
  'If you are done, post a short reply (post_message) saying what you changed: the owner reads the log, not your chat.';

/** MF4.10: the reminder when an app changes the site for a request the owner can't see in the log. */
export const REQUEST_REMINDER =
  'Show the owner what they asked you: post_message kind "request" with their words from your chat, as they wrote them.';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function parseWorking(raw: string | null | undefined): LogWorking | null {
  if (!raw) return null;
  try {
    return JSON.parse(raw) as LogWorking;
  } catch {
    return null;
  }
}

/** The steps that change the site: a connection doing these is asked to tell the owner (MF4 5.5). */
const CHANGING_TOOLS = new Set([
  'write_file',
  'edit_file',
  'apply_changes',
  'delete_file',
  'undo',
  'publish_project',
]);

function toLine(entry: ProjectLogEntryEntity): LogLine {
  return {
    id: entry.id,
    author: entry.author,
    kind: entry.kind,
    clientName: entry.clientName,
    text: entry.text,
    data: entry.data ?? {},
    readAt: entry.readAt,
    readByClientName: entry.readByClientName,
    createdAt: entry.createdAt,
  };
}

/**
 * An owner message or card answer as the app gets it: `id`, `kind` ("message" or "answer"), `text`, `at`, and an
 * answer's values as `data`. A type, not an interface, so it fits a listed `Record<string, unknown>`.
 */
export type OwnerMessage = {
  id: string;
  kind: 'message' | 'answer';
  text: string;
  at: string;
  data?: Record<string, unknown>;
};

export function ownerMessage(entry: ProjectLogEntryEntity): OwnerMessage {
  return {
    id: entry.id,
    kind: entry.kind === 'ANSWER' ? 'answer' : 'message',
    text: entry.text,
    at: entry.createdAt.toISOString(),
    ...(entry.kind === 'ANSWER' ? { data: entry.data } : {}),
  };
}

export function toLogEntryDto(
  entry: ProjectLogEntryEntity,
  names?: ReadonlyMap<string, string | null>,
): LogEntryDto {
  const actorName = entry.actorUserId ? names?.get(entry.actorUserId) : undefined;
  return {
    ...(actorName !== undefined ? { actorName } : {}),
    id: entry.id,
    author: entry.author,
    kind: entry.kind,
    clientName: entry.clientName,
    text: entry.text,
    data: entry.data ?? {},
    readAt: entry.readAt?.toISOString() ?? null,
    readBy: entry.readByClientName,
    createdAt: entry.createdAt.toISOString(),
  };
}

/**
 * MCP-FIRST-PLAN MF4: a project's shared log with the owner's connected AI. One place writes entries, keeps the
 * counters every tool result reads (unread owner messages, characters since the latest note) in one Redis hash per
 * project, and tells the owner's open screens (`project.changed` with `log`). The counters are rebuilt from the table
 * when Redis lost them.
 */
@Injectable()
export class ProjectLogService {
  private readonly logger = new Logger(ProjectLogService.name);

  constructor(
    @InjectRepository(ProjectLogEntryEntity)
    private readonly entries: Repository<ProjectLogEntryEntity>,
    @InjectDataSource() private readonly dataSource: DataSource,
    @Inject(REDIS_CLIENT) private readonly redis: Redis,
    private readonly events: EventBus,
    /** TEAMS-PLAN TM1.2: the project's members, whose own AI connections it lists; absent in the sites root. */
    @Optional() private readonly access?: ProjectAccess,
  ) {}

  /** Adds one entry. An app's entries count toward the project's daily limit. */
  async append(
    project: LogProject,
    input: {
      author: LogAuthor;
      kind: LogKind;
      text: string;
      data?: Record<string, unknown>;
      writer?: LogWriter | null;
      clientName?: string | null;
      /** TEAMS-PLAN TM1.3: the person who wrote an OWNER entry, when someone other than the owner did. */
      actorUserId?: string | null;
    },
  ): Promise<ProjectLogEntryEntity> {
    if (input.author === 'APP') await this.countToday(project.id);
    const entry = await this.entries.save(
      this.entries.create({
        projectId: project.id,
        author: input.author,
        kind: input.kind,
        text: input.text.slice(0, LOG_TEXT_MAX),
        data: input.data ?? {},
        grantId: input.writer?.grantId ?? null,
        clientName: input.writer?.clientName ?? input.clientName ?? null,
        actorUserId: input.actorUserId ?? input.writer?.actorUserId ?? null,
      }),
    );
    await this.afterWrite(project, entry, entry.text.length);
    return entry;
  }

  /**
   * TEAMS-PLAN TM1.6 (§9 S3, S4): someone the project is shared with changed where customers' data goes, a secret or
   * the domain. The owner sees it in the timeline with who did it (`actorUserId`), the old and the new value. The
   * owner's own changes write nothing: one owner, as self-hosted, sees no change. Never fails the change itself.
   */
  async memberChange(
    project: LogProject,
    actorUserId: string,
    change: 'form-endpoint' | 'form-origins' | 'secret' | 'domain',
    text: string,
    data: Record<string, unknown> = {},
  ): Promise<void> {
    if (actorUserId === project.userId) return;
    await this.append(project, {
      author: 'SYSTEM',
      kind: 'MESSAGE',
      text,
      data: { memberChange: change, ...data },
      actorUserId,
    }).catch((error: unknown) => {
      this.logger.warn(`log.member_change_failed projectId=${project.id} ${String(error)}`);
    });
  }

  /** The owner's message to their AI (the description a project starts from), waiting until an app gets it. */
  postOwnerMessage(
    project: LogProject,
    text: string,
    actorUserId: string | null = null,
  ): Promise<ProjectLogEntryEntity> {
    return this.append(project, { author: 'OWNER', kind: 'MESSAGE', text, actorUserId });
  }

  /**
   * MF4 5.5: what a tool did. Joins the connection's latest entry when it's activity from the last 2 minutes;
   * folds in the files it read since. Never fails the call: a lost activity line is logged and skipped.
   */
  async recordActivity(project: LogProject, writer: LogWriter, step: ActivityStep): Promise<void> {
    try {
      const reads = Number((await this.redis.getdel(READS(project.id, writer.grantId))) ?? 0) || 0;
      const at = new Date(step.at);
      // The entry is read and written with its row locked: calls in parallel, and the card's picture (setPicture),
      // change it too. Unlocked, a call writing back what it read earlier put back a picture whose file the picture
      // worker had just deleted: the card showed a broken image (2026-12-08).
      const merged = await this.dataSource.transaction(async (manager) => {
        const latest = await manager.findOne(ProjectLogEntryEntity, {
          where: { projectId: project.id },
          order: { id: 'DESC' },
          lock: { mode: 'pessimistic_write' },
        });
        if (!latest || !canMerge(latest, writer.grantId, at)) return null;
        const data = withStep(latest.data as unknown as ActivityData, step, reads);
        const text = activityText(data);
        // jsonb: TypeORM's deep-partial type doesn't fit a plain record.
        await manager.update(ProjectLogEntryEntity, latest.id, { data: data as never, text });
        return { latest, text };
      });
      if (merged) {
        await this.afterWrite(
          project,
          merged.latest,
          merged.text.length - merged.latest.text.length,
        );
      } else {
        const data = withStep(null, step, reads);
        await this.append(project, {
          author: 'APP',
          kind: 'ACTIVITY',
          text: activityText(data),
          data: data as unknown as Record<string, unknown>,
          writer,
        });
      }
      if (CHANGING_TOOLS.has(step.tool)) {
        await this.redis.set(
          UNREPORTED(project.id, writer.grantId),
          String(at.getTime()),
          'EX',
          86_400,
          'NX',
        );
      }
    } catch (error) {
      this.logger.warn(
        `project_log.activity_failed project=${project.id} ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  /** Files a connection read, folded into its next activity line ("Read 12 files"). */
  async countReads(projectId: string, grantId: string, files: number): Promise<void> {
    if (files <= 0) return;
    const key = READS(projectId, grantId);
    await this.redis.multi().incrby(key, files).expire(key, 3_600).exec();
  }

  /** The connection told the owner what it did: no reminder until it changes something again. */
  async reported(projectId: string, grantId: string): Promise<void> {
    await this.redis.del(UNREPORTED(projectId, grantId));
  }

  /** MF4.10: the connection put the owner's request in the log (or read their message): it's on a request they see. */
  async asked(projectId: string, grantId: string): Promise<void> {
    await this.redis
      .multi()
      .set(ASKED(projectId, grantId), '1', 'EX', ASKED_TTL_SECONDS)
      // A new request is new work, not the tail of the last reply (MF4.15).
      .del(REPLIED(projectId, grantId))
      .exec();
  }

  /**
   * MF4.9: the connection made a call on the project: the owner sees it working, and on what. A stretch of work starts
   * with the first call after a pause (or a reply). The owner's screens hear of it at once when it starts, then at most
   * every 10 seconds; not at all when `announce` is false (the call's own activity line tells them). Never fails the
   * call.
   */
  async working(
    project: LogProject,
    writer: LogWriter,
    tool: string,
    { announce = true, now = new Date() }: { announce?: boolean; now?: Date } = {},
  ): Promise<void> {
    try {
      const key = WORKING(project.id);
      const [stored, replied] = await Promise.all([
        this.redis.hget(key, writer.grantId),
        this.redis.exists(REPLIED(project.id, writer.grantId)),
      ]);
      const previous = parseWorking(stored);
      const fresh = previous && now.getTime() - Date.parse(previous.lastAt) <= LOG_WORKING_MS;
      const next: LogWorking = {
        clientName: writer.clientName,
        since: fresh ? previous.since : now.toISOString(),
        lastAt: now.toISOString(),
        doing: workingLabel(tool),
        // MF4.15: a last check or fix after its reply ends a minute after the call, not "last active" for 30.
        until: new Date(
          now.getTime() + (replied ? LOG_AFTER_REPLY_MS : LOG_WORKING_MS),
        ).toISOString(),
      };
      await this.redis
        .multi()
        .hset(key, writer.grantId, JSON.stringify(next))
        .expire(key, 3_600)
        .exec();
      const sent = await this.redis.set(
        WORKING_SENT(project.id),
        '1',
        'PX',
        WORKING_EVENT_MS,
        'NX',
      );
      if (announce && (!fresh || (sent === 'OK' && next.doing !== previous.doing))) {
        await this.publish(project.id, project.userId);
      }
    } catch (error) {
      this.logger.warn(
        `project_log.working_failed project=${project.id} ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  /** MF4.9: the connection replied: it's done for now, and its next request starts afresh (MF4.10). */
  async doneWorking(projectId: string, grantId: string): Promise<void> {
    await this.redis
      .multi()
      .hdel(WORKING(projectId), grantId)
      .del(ASKED(projectId, grantId))
      .set(REPLIED(projectId, grantId), '1', 'PX', LOG_WORKING_MS)
      .exec();
  }

  /**
   * MF4.9, MF4.14: every app at work on the project now (or quiet since, within `LOG_RECENT_MS`), the most recent
   * first. Two connections of the same app show as two.
   */
  async workingNow(projectId: string, now = Date.now()): Promise<LogWorking[]> {
    return Object.values(await this.redis.hgetall(WORKING(projectId)))
      .map(parseWorking)
      .filter((entry): entry is LogWorking => entry !== null)
      .filter((entry) => workingState(entry, now) !== 'done')
      .toSorted((a, b) => Date.parse(b.lastAt) - Date.parse(a.lastAt));
  }

  /**
   * MF4 5.4: what every tool result on this project carries, from one Redis round trip. MF4.14: the owner's unread
   * messages and answers come in it, each once per connection. MC14.4: a write marks them read by this connection; a
   * read-only call (`markRead: false`) only passes them on, so it changes nothing the owner sees.
   */
  async hint(
    projectId: string,
    reader: LogWriter,
    {
      now = Date.now(),
      finishing = false,
      markRead = true,
    }: { now?: number; finishing?: boolean; markRead?: boolean } = {},
  ): Promise<OwnerHint | null> {
    const { grantId } = reader;
    const results = await this.redis
      .multi()
      .hmget(HASH(projectId), 'unread', 'chars')
      .get(UNREPORTED(projectId, grantId))
      .get(ASKED(projectId, grantId))
      .exec();
    const [counts, unreportedSince, asked] = (results ?? []).map(([, value]) => value) as [
      (string | null)[] | undefined,
      string | null,
      string | null,
    ];
    let unread = Number(counts?.[0]);
    let chars = Number(counts?.[1]);
    if (counts?.[0] == null || counts?.[1] == null || unread < 0) {
      ({ unread, chars } = await this.recount(projectId));
    }
    const hint: OwnerHint = {};
    const messages = unread > 0 ? await this.newUnread(projectId, reader, markRead) : [];
    if (messages.length > 0) {
      hint.owner = {
        messages: messages.map(ownerMessage),
        next: 'From the owner: do what they ask, and use their answers.',
      };
    }
    const reminders: string[] = [];
    // It changed the site for a request the log doesn't show (asked in its own chat, not recorded).
    if (unreportedSince && !asked && messages.length === 0) reminders.push(REQUEST_REMINDER);
    if (chars > LOG_COMPACTION_CHARS) {
      hint.compactionDue = true;
      reminders.push(
        'The log is long: write a handoff note (write_handoff_note) so the next AI can carry on.',
      );
    }
    if (unreportedSince && finishing) {
      // MF4.15: a check is what apps do last; the log shows "done" only once it replies.
      reminders.push(FINISH_REMINDER);
    } else if (unreportedSince && now - Number(unreportedSince) > LOG_UNREPORTED_MS) {
      reminders.push('Tell the owner what you changed (post_message).');
    }
    if (reminders.length > 0) hint.reminder = reminders.join(' ');
    return Object.keys(hint).length > 0 ? hint : null;
  }

  /** Unread owner messages and answers per project, for `list_projects`. */
  async unreadCounts(projectIds: readonly string[]): Promise<Map<string, number>> {
    if (projectIds.length === 0) return new Map();
    const rows = await this.entries
      .createQueryBuilder('entry')
      .select('entry.projectId', 'projectId')
      .addSelect('count(*)::int', 'n')
      .where('entry.projectId IN (:...ids)', { ids: projectIds })
      .andWhere(`entry.author = 'OWNER'`)
      .andWhere('entry.readAt IS NULL')
      .groupBy('entry.projectId')
      .getRawMany<{ projectId: string; n: number }>();
    return new Map(rows.map((row) => [row.projectId, row.n]));
  }

  /** MF4 5.3: the owner's unread messages and answers, now marked read by this connection (oldest first). */
  /** The unread owner messages this connection hasn't been shown yet; marked read by it when `markRead`. */
  private async newUnread(
    projectId: string,
    reader: LogWriter,
    markRead: boolean,
  ): Promise<ProjectLogEntryEntity[]> {
    const key = SHOWN(projectId, reader.grantId);
    const shown = await this.redis.get(key);
    const unread = markRead
      ? await this.takeUnread(projectId, reader)
      : await this.entries.find({
          where: { projectId, author: 'OWNER', readAt: IsNull() },
          order: { id: 'ASC' },
        });
    const fresh = shown ? unread.filter((entry) => entry.id > shown) : unread;
    if (markRead) {
      if (shown) await this.redis.del(key);
    } else if (fresh.length > 0) {
      await this.redis.set(key, fresh.at(-1)!.id, 'EX', SHOWN_TTL_SECONDS);
      await this.asked(projectId, reader.grantId);
    }
    return fresh;
  }

  async takeUnread(projectId: string, reader: LogWriter): Promise<ProjectLogEntryEntity[]> {
    const updated = await this.entries
      .createQueryBuilder()
      .update(ProjectLogEntryEntity)
      .set({
        readAt: () => 'now()',
        readByGrantId: reader.grantId,
        readByClientName: reader.clientName,
      })
      .where('"projectId" = :projectId', { projectId })
      .andWhere(`author = 'OWNER'`)
      .andWhere('"readAt" IS NULL')
      .returning('id')
      .execute();
    const ids = (updated.raw as { id: string }[]).map((row) => row.id);
    const rows =
      ids.length > 0
        ? await this.entries.find({ where: { id: In(ids) }, order: { id: 'ASC' } })
        : [];
    if (rows.length > 0) {
      await this.asked(projectId, reader.grantId);
      const left = await this.redis.hincrby(HASH(projectId), 'unread', -rows.length);
      if (left < 0) await this.redis.del(HASH(projectId));
      await this.publish(projectId, null);
    }
    return rows;
  }

  async latestNote(projectId: string): Promise<ProjectLogEntryEntity | null> {
    return this.entries.findOne({ where: { projectId, kind: 'NOTE' }, order: { id: 'DESC' } });
  }

  /** The entries after one (the latest note), oldest first; every entry when `afterId` is null. */
  async after(projectId: string, afterId: string | null): Promise<LogLine[]> {
    const rows = await this.entries.find({
      where: { projectId, ...(afterId ? { id: MoreThan(afterId) } : {}) },
      order: { id: 'ASC' },
    });
    return rows.map(toLine);
  }

  /** MF4 5.3: the handoff note, which becomes the start of the next `get_handoff`. */
  async writeNote(
    project: LogProject,
    writer: LogWriter,
    note: HandoffNote,
  ): Promise<ProjectLogEntryEntity> {
    const entry = await this.append(project, {
      author: 'APP',
      kind: 'NOTE',
      text: handoffNoteMarkdown(note),
      data: { note },
      writer,
    });
    await this.redis.hset(HASH(project.id), 'chars', 0);
    await this.reported(project.id, writer.grantId);
    return entry;
  }

  /** MF4 5.3: a page of the whole log, oldest first, from after `cursor`. Nothing is ever dropped. */
  async exportPage(
    projectId: string,
    cursor: string | null,
    limit: number,
  ): Promise<{ entries: LogLine[]; nextCursor: string | null }> {
    const rows = await this.entries.find({
      where: { projectId, ...(cursor ? { id: MoreThan(cursor) } : {}) },
      order: { id: 'ASC' },
      take: limit + 1,
    });
    const page = rows.slice(0, limit);
    return {
      entries: page.map(toLine),
      nextCursor: rows.length > limit ? (page.at(-1)?.id ?? null) : null,
    };
  }

  /** Everything, oldest first: the owner's "Download log" and the data export. */
  async all(projectId: string): Promise<LogLine[]> {
    return this.after(projectId, null);
  }

  /** MF4 5.3: a question or secret request for the owner, at most 5 open at once. */
  async addCard(
    project: LogProject,
    writer: LogWriter,
    card: LogCard,
    text: string,
  ): Promise<ProjectLogEntryEntity> {
    const open = await this.entries
      .createQueryBuilder('entry')
      .where('entry.projectId = :projectId', { projectId: project.id })
      .andWhere(`entry.kind = 'CARD'`)
      .andWhere(`entry.data->>'answer' IS NULL`)
      .getCount();
    if (open >= LOG_OPEN_CARDS_MAX) {
      throw new LogLimitError(
        `The owner already has ${open} questions waiting. Wait for answers (they come in ownerHint) before asking more.`,
      );
    }
    return this.append(project, {
      author: 'APP',
      kind: 'CARD',
      text,
      data: card,
      writer,
    });
  }

  /** A card on this project that is still open, or null. */
  async openCard(projectId: string, entryId: string): Promise<ProjectLogEntryEntity | null> {
    const entry = await this.entries.findOne({ where: { id: entryId, projectId, kind: 'CARD' } });
    if (!entry || (entry.data as { answer?: unknown }).answer != null) return null;
    return entry;
  }

  /** The owner answered (or skipped) a card: the card closes and the answer waits for the app. */
  async answerCard(
    project: LogProject,
    card: ProjectLogEntryEntity,
    answer: 'saved' | 'skipped',
    text: string,
    data: Record<string, unknown>,
    actorUserId: string | null = null,
  ): Promise<ProjectLogEntryEntity> {
    await this.entries.update(card.id, { data: { ...card.data, answer } });
    return this.append(project, {
      author: 'OWNER',
      kind: 'ANSWER',
      text,
      data: { cardId: card.id, ...data },
      actorUserId,
    });
  }

  /** TEAMS-PLAN TM3: the names of the people other than the owner behind these entries (never their emails). */
  private async memberNames(
    entries: readonly ProjectLogEntryEntity[],
    ownerId: string,
  ): Promise<Map<string, string | null>> {
    const ids = [
      ...new Set(
        entries.flatMap((entry) =>
          entry.actorUserId && entry.actorUserId !== ownerId ? [entry.actorUserId] : [],
        ),
      ),
    ];
    if (ids.length === 0) return new Map();
    const rows: { id: string; name: string | null }[] = await this.dataSource.query(
      `SELECT id, name FROM users WHERE id = ANY($1)`,
      [ids],
    );
    return new Map(rows.map((row) => [row.id, row.name ?? 'A member']));
  }

  /** The dashboard's page: the newest `limit` entries before `before`, oldest first (MF4 edge cases: 200). */
  async page(
    projectId: string,
    userId: string,
    before: string | null,
    limit: number,
  ): Promise<LogPageDto> {
    const rows = await this.entries.find({
      where: { projectId, ...(before ? { id: LessThan(before) } : {}) },
      order: { id: 'DESC' },
      take: limit + 1,
    });
    const page = rows.slice(0, limit).toReversed();
    const names = await this.memberNames(page, userId);
    return {
      entries: page.map((entry) => toLogEntryDto(entry, names)),
      before: rows.length > limit ? (page[0]?.id ?? null) : null,
      connections: await this.connections(projectId, [
        userId,
        ...(await this.membersWithAi(projectId)),
      ]),
      working: await this.workingNow(projectId),
      undone: await this.undone(projectId, page),
    };
  }

  /** MF11.8: which saved changes on these entries' steps were undone since (a card's "Undone", the download's). */
  async undone(
    projectId: string,
    entries: readonly { kind: LogKind; data: Record<string, unknown> }[],
  ): Promise<string[]> {
    const ids = [
      ...new Set(
        entries.flatMap((entry) =>
          entry.kind === 'ACTIVITY'
            ? ((entry.data as { steps?: ActivityStep[] }).steps ?? []).flatMap((step) =>
                step.versionId && UUID.test(step.versionId) ? [step.versionId] : [],
              )
            : [],
        ),
      ),
    ];
    if (ids.length === 0) return [];
    const rows: { id: string }[] = await this.dataSource.query(
      `SELECT id FROM code_versions WHERE "projectId" = $1 AND id = ANY($2::uuid[]) AND "revertedAt" IS NOT NULL`,
      [projectId, ids],
    );
    return rows.map((row) => row.id);
  }

  /**
   * TEAMS-PLAN TM1.2: the members whose own AI reaches the project (a Developer's: `code`), so the owner sees their
   * connections too.
   */
  private async membersWithAi(projectId: string): Promise<string[]> {
    if (!this.access) return [];
    const members = await this.access.members(projectId);
    const grants = await Promise.all(members.map((id) => this.access!.grant(id, projectId)));
    return grants.flatMap((grant) => (grant?.rights.has('code') ? [grant.userId] : []));
  }

  /**
   * The apps connected to the project now: not revoked, and given all projects or this one, by the owner or a member
   * whose AI reaches it (`userIds`).
   */
  async connections(projectId: string, userIds: string[]): Promise<LogPageDto['connections']> {
    const rows: { grantId: string; clientName: string; lastUsedAt: Date | null }[] =
      await this.dataSource.query(
        `SELECT g.id AS "grantId", c.name AS "clientName", g."lastUsedAt" AS "lastUsedAt"
           FROM mcp_grants g
           JOIN mcp_clients c ON c.id = g."clientId"
          WHERE g."userId" = ANY($1) AND g."revokedAt" IS NULL
            AND (g."allProjects" OR EXISTS (
              SELECT 1 FROM mcp_grant_projects p WHERE p."grantId" = g.id AND p."projectId" = $2))
          ORDER BY g."lastUsedAt" DESC NULLS LAST, g."createdAt" DESC`,
        [userIds, projectId],
      );
    return rows.map((row) => ({
      grantId: row.grantId,
      clientName: row.clientName,
      lastUsedAt: row.lastUsedAt ? new Date(row.lastUsedAt).toISOString() : null,
    }));
  }

  /**
   * MF0.11 (MF4.7): a moved project keeps only its latest handoff note, re-dated and from "Previous owner". The old
   * owner's connections lose the project (the grant's project rows, and the builder chats they drove). In the move's
   * transaction; call `forget` after it commits.
   */
  static async onTransferInTx(manager: EntityManager, projectId: string): Promise<void> {
    const note = await manager.findOne(ProjectLogEntryEntity, {
      where: { projectId, kind: 'NOTE' },
      order: { id: 'DESC' },
    });
    await manager
      .createQueryBuilder()
      .delete()
      .from(ProjectLogEntryEntity)
      .where('"projectId" = :projectId', { projectId })
      .andWhere(note ? 'id <> :keep' : 'TRUE', note ? { keep: note.id } : {})
      .execute();
    if (note) {
      await manager.update(ProjectLogEntryEntity, note.id, {
        author: 'SYSTEM',
        clientName: PREVIOUS_OWNER,
        grantId: null,
        readAt: null,
        readByGrantId: null,
        readByClientName: null,
        createdAt: new Date(),
      });
    }
    await manager.delete(McpGrantProjectEntity, { projectId });
    await manager.delete(McpBuilderSessionEntity, { projectId });
  }

  /** Drops a project's counters (after a move); they're rebuilt from the table on the next read. */
  async forget(projectId: string): Promise<void> {
    await this.redis.del(HASH(projectId), WORKING(projectId));
  }

  /** MF11.7: the connection's newest activity entry: the end of its latest stretch of work. */
  async latestActivity(projectId: string, grantId: string): Promise<ProjectLogEntryEntity | null> {
    return this.entries.findOne({
      where: { projectId, grantId, kind: 'ACTIVITY' },
      order: { id: 'DESC' },
    });
  }

  /**
   * MF11.7: a card's picture on its entry (the owner's screens refresh). Answers the pictures no longer shown, so the
   * caller deletes their files: the one it replaced, and those past the newest `LOG_PICTURES_KEPT` of the project.
   */
  async setPicture(
    project: LogProject,
    entryId: string,
    picture: LogPicture,
  ): Promise<LogPicture[]> {
    // Rows locked, as in recordActivity: a step written at the same time keeps this picture, never an older one.
    const done = await this.dataSource.transaction(async (manager) => {
      const entry = await manager.findOne(ProjectLogEntryEntity, {
        where: { id: entryId, projectId: project.id },
        lock: { mode: 'pessimistic_write' },
      });
      if (!entry) return null;
      const replaced = (entry.data as { picture?: LogPicture }).picture;
      await manager.update(ProjectLogEntryEntity, entryId, { data: { ...entry.data, picture } });
      const older = await manager
        .createQueryBuilder(ProjectLogEntryEntity, 'entry')
        .where('entry.projectId = :projectId', { projectId: project.id })
        .andWhere(`entry.data ? 'picture'`)
        .orderBy('entry.id', 'DESC')
        .offset(LOG_PICTURES_KEPT)
        .setLock('pessimistic_write')
        .getMany();
      for (const old of older) {
        const { picture: _gone, ...rest } = old.data as { picture?: LogPicture };
        // oxlint-disable-next-line no-await-in-loop -- a few at most, each its own row
        await manager.update(ProjectLogEntryEntity, old.id, { data: rest });
      }
      return { replaced, older };
    });
    if (!done) return [picture];
    const { replaced, older } = done;
    await this.publish(project.id, project.userId);
    return [
      ...(replaced && replaced.versionId !== picture.versionId ? [replaced] : []),
      ...older.map((old) => (old.data as { picture: LogPicture }).picture),
    ];
  }

  /** Counts from the table, when Redis has none: unread owner entries, characters since the latest note. */
  private async recount(projectId: string): Promise<{ unread: number; chars: number }> {
    const [row] = await this.dataSource.query<{ unread: number; chars: number }[]>(
      `WITH note AS (
         SELECT id FROM project_log_entries WHERE "projectId" = $1 AND kind = 'NOTE' ORDER BY id DESC LIMIT 1
       )
       SELECT
         (SELECT count(*)::int FROM project_log_entries
           WHERE "projectId" = $1 AND author = 'OWNER' AND "readAt" IS NULL) AS unread,
         (SELECT coalesce(sum(length(text)), 0)::int FROM project_log_entries
           WHERE "projectId" = $1 AND kind <> 'NOTE'
             AND (NOT EXISTS (SELECT 1 FROM note) OR id > (SELECT id FROM note))) AS chars`,
      [projectId],
    );
    const counts = { unread: row?.unread ?? 0, chars: row?.chars ?? 0 };
    await this.redis
      .multi()
      .hset(HASH(projectId), 'unread', counts.unread, 'chars', counts.chars)
      .expire(HASH(projectId), 7 * 86_400)
      .exec();
    return counts;
  }

  private async afterWrite(
    project: LogProject,
    entry: ProjectLogEntryEntity,
    addedChars: number,
  ): Promise<void> {
    const key = HASH(project.id);
    // Only kept up when both counters exist; otherwise the next read rebuilds them from the table.
    if ((await this.redis.hlen(key)) >= 2) {
      const multi = this.redis.multi();
      if (entry.author === 'OWNER' && !entry.readAt) multi.hincrby(key, 'unread', 1);
      if (entry.kind !== 'NOTE') multi.hincrby(key, 'chars', addedChars);
      await multi.expire(key, 7 * 86_400).exec();
    }
    await this.publish(project.id, project.userId);
  }

  /** MF5: the owner's open screens refresh the log. */
  private async publish(projectId: string, userId: string | null): Promise<void> {
    try {
      const owner =
        userId ??
        (
          await this.dataSource.query<{ userId: string }[]>(
            `SELECT "userId" FROM projects WHERE id = $1`,
            [projectId],
          )
        )[0]?.userId;
      if (owner)
        await this.events.publishProject(
          { id: projectId, userId: owner },
          { type: 'project.changed', projectId, parts: ['log'] },
        );
    } catch (error) {
      this.logger.warn(
        `project_log.event_failed project=${projectId} ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  /** MF4 5.7: at most 2,000 entries a day from apps on one project. */
  private async countToday(projectId: string): Promise<void> {
    const now = new Date();
    const key = DAY(projectId, now.toISOString().slice(0, 10));
    const [[, count]] = (await this.redis
      .multi()
      .incr(key)
      .expire(key, 2 * 86_400)
      .exec()) as [[Error | null, number]];
    if (count > LOG_DAILY_MAX) {
      const midnight = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1);
      throw new LogLimitError(
        `This project's log took ${LOG_DAILY_MAX} entries from apps today. It takes more after midnight UTC.`,
        Math.ceil((midnight - now.getTime()) / 1000),
      );
    }
  }
}
