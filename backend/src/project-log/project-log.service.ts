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
  type LogRef,
  type OwnerHint,
  type OwnerMessageData,
} from '@repo/shared/mcp';
import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';
import type Redis from 'ioredis';
import {
  type DataSource,
  type EntityManager,
  In,
  LessThan,
  MoreThan,
  type Repository,
} from 'typeorm';
import {
  McpBuilderSessionEntity,
  McpGrantProjectEntity,
  ProjectLogAttachmentEntity,
  ProjectLogEntryEntity,
} from '../database/entities';
import { ProjectAccess } from '../edition/ports';
import { EventBus } from '../events/event-bus.service';
import { REDIS_CLIENT } from '../redis/redis.module';
import { LogAttachmentsService } from './log-attachments.service';
import { activityText, canMerge, type LogLine, withStep, workingLabel } from './log-format';

/** Who a log entry or a change is from: a connection's app, or our own chat, which has no connection (EB9.1). */
export interface LogSigner {
  grantId: string | null;
  clientName: string;
  /** TEAMS-PLAN TM1.2: the person whose AI it is, when the project was shared with them (not the owner). */
  actorUserId?: string | null;
  /** EB9.1: our own chat's run. */
  agentRunId?: string | null;
}

/** The connection writing or reading: its grant and the app's name at the time. */
export interface LogWriter extends LogSigner {
  grantId: string;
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
/** MF4.15: the connection replied in the last 5 minutes: calls now are the tail of the work it reported. */
const REPLIED = (projectId: string, grantId: string) =>
  `project-log:${projectId}:replied:${grantId}`;

/** MF4.15: the reminder when an app checks the site with changes it hasn't told the owner about. */
export const FINISH_REMINDER =
  'If you are done, post a short reply (post_message) saying what you changed: the owner reads the log, not your chat.';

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
  /** YA2.1: what the message points at (elements picked in the preview, files, checks). */
  refs?: LogRef[];
  /** YA2.1: its files; `read_attachment` opens one. */
  attachments?: Record<string, unknown>[];
};

export function ownerMessage(entry: ProjectLogEntryEntity): OwnerMessage {
  const refs = entry.kind === 'MESSAGE' ? (entry.data as OwnerMessageData).refs : undefined;
  return {
    id: entry.id,
    kind: entry.kind === 'ANSWER' ? 'answer' : 'message',
    text: entry.text,
    at: entry.createdAt.toISOString(),
    ...(entry.kind === 'ANSWER' ? { data: entry.data } : {}),
    ...(refs && refs.length > 0 ? { refs } : {}),
  };
}

/**
 * YA1.7 (YA0.7): the owner messages a reader's AI takes: a member's AI only that member's, the owner's AI the owner's
 * (and older ones with no writer). Card answers go to whichever app reads first, as before. SQL on the alias `e`.
 */
function forReaderSql(
  reader: LogWriter,
  projectParam: string,
): { sql: string; params: Record<string, string> } {
  if (reader.actorUserId) {
    return {
      sql: `(e.kind <> 'MESSAGE' OR e."actorUserId" = :readerUserId)`,
      params: { readerUserId: reader.actorUserId },
    };
  }
  return {
    sql: `(e.kind <> 'MESSAGE' OR e."actorUserId" IS NULL
           OR e."actorUserId" = (SELECT p."userId" FROM projects p WHERE p.id = :${projectParam}))`,
    params: {},
  };
}

/** YA1.6: a message withdrawn before an app read it, or one that can't be. */
export class LogWithdrawError extends Error {
  constructor(readonly code: 'NOT_FOUND' | 'ALREADY_READ') {
    super(code === 'ALREADY_READ' ? 'Your AI already read this message.' : 'No such message.');
  }
}

/** TEAMS-PLAN TM6.2 (§7): what the timeline calls someone who deleted their account. */
export const FORMER_MEMBER = 'Former member';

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
    /** YA1.2: message attachments (absent only where a test builds the service by hand). */
    @Optional() private readonly attachments?: LogAttachmentsService,
  ) {}

  /** Adds one entry. An app's entries count toward the project's daily limit. */
  async append(
    project: LogProject,
    input: {
      author: LogAuthor;
      kind: LogKind;
      text: string;
      data?: Record<string, unknown>;
      writer?: LogSigner | null;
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
   * the domain; TM7 (S9): or published (the owner's card has Undo). The owner sees it in the timeline with who did it (`actorUserId`), the old and the new value. The
   * owner's own changes write nothing: one owner, as self-hosted, sees no change. Never fails the change itself.
   */
  async memberChange(
    project: LogProject,
    actorUserId: string,
    change: 'form-endpoint' | 'form-origins' | 'secret' | 'domain' | 'publish',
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

  /**
   * The owner's (or a member's) message to their AI, waiting until their app gets it (YA1.5): its text, what it points
   * at (`refs`) and its files, which go with it in one transaction.
   */
  async postOwnerMessage(
    project: LogProject,
    text: string,
    actorUserId: string | null = null,
    extra: { refs?: LogRef[]; attachmentIds?: string[] } = {},
  ): Promise<ProjectLogEntryEntity> {
    const refs = extra.refs ?? [];
    const attachmentIds = extra.attachmentIds ?? [];
    if (attachmentIds.length === 0) {
      return this.append(project, {
        author: 'OWNER',
        kind: 'MESSAGE',
        text,
        actorUserId,
        ...(refs.length > 0 ? { data: { refs } } : {}),
      });
    }
    if (!this.attachments || !actorUserId) throw new Error('log_attachments.unavailable');
    const files = await this.attachments.checkSendable(project.id, actorUserId, attachmentIds);
    const data: OwnerMessageData = {
      ...(refs.length > 0 ? { refs } : {}),
      attachmentIds: files.map((file) => file.id),
    };
    const entry = await this.dataSource.transaction(async (manager) => {
      const saved = await manager.save(
        manager.create(ProjectLogEntryEntity, {
          projectId: project.id,
          author: 'OWNER',
          kind: 'MESSAGE',
          text: text.slice(0, LOG_TEXT_MAX),
          data: data as Record<string, unknown>,
          grantId: null,
          clientName: null,
          actorUserId,
        }),
      );
      await this.attachments!.attach(manager, saved.id, actorUserId, data.attachmentIds ?? []);
      return saved;
    });
    await this.afterWrite(project, entry, entry.text.length);
    return entry;
  }

  /**
   * YA1.6: an unread message withdrawn by the person who wrote it (or the owner). One update decides a race with an
   * app reading it at the same moment: whichever comes first wins. Its files go; the text stays, marked withdrawn.
   */
  async withdraw(
    project: LogProject,
    entryId: string,
    userId: string,
  ): Promise<ProjectLogEntryEntity> {
    const withdrawnAt = new Date().toISOString();
    const updated = await this.entries
      .createQueryBuilder()
      .update(ProjectLogEntryEntity)
      .set({
        readAt: () => 'now()',
        data: () => `data || jsonb_build_object('withdrawnAt', :withdrawnAt::text)`,
      })
      .setParameter('withdrawnAt', withdrawnAt)
      .where('id = :entryId', { entryId })
      .andWhere('"projectId" = :projectId', { projectId: project.id })
      .andWhere(`author = 'OWNER'`)
      .andWhere(`kind = 'MESSAGE'`)
      .andWhere('"readAt" IS NULL')
      .andWhere(
        '("actorUserId" = :userId OR :userId::text = :ownerId::text OR "actorUserId" IS NULL)',
        {
          userId,
          ownerId: project.userId,
        },
      )
      .returning('id')
      .execute();
    if ((updated.raw as unknown[]).length === 0) {
      const existing = await this.entries.findOne({
        where: { id: entryId, projectId: project.id, author: 'OWNER', kind: 'MESSAGE' },
      });
      throw new LogWithdrawError(existing?.readAt ? 'ALREADY_READ' : 'NOT_FOUND');
    }
    if (this.attachments) {
      await this.attachments.remove(await this.attachments.ofEntry(entryId));
    }
    const left = await this.redis.hincrby(HASH(project.id), 'unread', -1);
    if (left < 0) await this.redis.del(HASH(project.id));
    await this.publish(project.id, project.userId);
    return this.entries.findOneOrFail({ where: { id: entryId } });
  }

  /** A sent owner message on this project (for its files' routes). */
  async ownerEntry(projectId: string, entryId: string): Promise<ProjectLogEntryEntity | null> {
    return this.entries.findOne({ where: { id: entryId, projectId, author: 'OWNER' } });
  }

  /** YA1.8: the owner's screens refresh the log (an attachment saved to the site, or removed). */
  async changed(project: LogProject): Promise<void> {
    await this.publish(project.id, project.userId);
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

  /**
   * MF4.10: the connection read the owner's message: a new request is new work, not the tail of the last reply
   * (MF4.15). OpenAI's app review (2026-12-10): apps no longer post the owner's words from their own chat.
   */
  async asked(projectId: string, grantId: string): Promise<void> {
    await this.redis.del(REPLIED(projectId, grantId));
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
   * MF4 5.4: what every tool result on this project carries, from one Redis round trip. OpenAI's app review
   * (2026-12-10, guideline 6.4): only how many messages and answers the owner left unread, never their text, which
   * read_messages and get_handoff return. Nothing here marks anything read.
   */
  async hint(
    projectId: string,
    reader: LogWriter,
    { now = Date.now(), finishing = false }: { now?: number; finishing?: boolean } = {},
  ): Promise<OwnerHint | null> {
    const { grantId } = reader;
    const results = await this.redis
      .multi()
      .hmget(HASH(projectId), 'unread', 'chars')
      .get(UNREPORTED(projectId, grantId))
      .exec();
    const [counts, unreportedSince] = (results ?? []).map(([, value]) => value) as [
      (string | null)[] | undefined,
      string | null,
    ];
    let unread = Number(counts?.[0]);
    let chars = Number(counts?.[1]);
    if (counts?.[0] == null || counts?.[1] == null || unread < 0) {
      ({ unread, chars } = await this.recount(projectId));
    }
    // YA1.7: the project's count holds everyone's messages; only this reader's own ones count for its AI.
    if (unread > 0) unread = await this.unreadFor(projectId, reader);
    const hint: OwnerHint = {};
    if (unread > 0) {
      hint.owner = {
        unread,
        next: 'The owner wrote to you: read_messages or get_handoff on this project has their messages and answers.',
      };
    }
    const reminders: string[] = [];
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

  /** YA1.7: how many owner messages and answers this reader's AI has waiting. */
  async unreadFor(projectId: string, reader: LogWriter): Promise<number> {
    const scope = forReaderSql(reader, 'projectId');
    return this.entries
      .createQueryBuilder('e')
      .where('e.projectId = :projectId', { projectId })
      .andWhere(`e.author = 'OWNER'`)
      .andWhere('e.readAt IS NULL')
      .andWhere(scope.sql, scope.params)
      .getCount();
  }

  /**
   * MF4 5.3: the owner's unread messages and answers, now marked read by this connection (oldest first). YA1.7: a
   * member's AI takes only that member's messages, the owner's AI the owner's. YA1.3: their files' 30 days start.
   */
  async takeUnread(projectId: string, reader: LogWriter): Promise<ProjectLogEntryEntity[]> {
    const scope = forReaderSql(reader, 'projectId');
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
      .andWhere(
        `id IN (SELECT e.id FROM project_log_entries e WHERE e."projectId" = :projectId AND ${scope.sql})`,
        scope.params,
      )
      .returning('id')
      .execute();
    const ids = (updated.raw as { id: string }[]).map((row) => row.id);
    await this.attachments?.messagesRead(ids);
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
    writer: LogSigner,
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
    answer: 'saved' | 'skipped' | 'approved' | 'declined',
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

  /** A card that ended without an answer (EB4.3: nobody said yes or no in time). */
  async closeCard(
    project: LogProject,
    card: ProjectLogEntryEntity,
    answer: 'expired',
  ): Promise<void> {
    await this.entries.update(card.id, { data: { ...card.data, answer } });
    await this.publish(project.id, project.userId);
  }

  /** TEAMS-PLAN TM3: the names of the people other than the owner behind these entries (never their emails). TM6.2:
   * someone whose account is gone is "Former member" (no name kept). */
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
    const names = new Map<string, string | null>(ids.map((id) => [id, FORMER_MEMBER]));
    for (const row of rows) names.set(row.id, row.name ?? 'A member');
    return names;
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
    const members = (await this.access?.members(projectId)) ?? [];
    return {
      entries: page.map((entry) => toLogEntryDto(entry, names)),
      before: rows.length > limit ? (page[0]?.id ?? null) : null,
      connections: await this.connections(projectId, [
        userId,
        ...(await this.membersWithAi(projectId, members)),
      ]),
      working: await this.workingNow(projectId),
      undone: await this.undone(projectId, page),
      liveDeploymentId: await this.liveDeploymentId(projectId),
      team: members.length > 0,
      attachments: await this.pageAttachments(page),
    };
  }

  /** YA1.2: the files of a page's owner messages. */
  private async pageAttachments(
    page: readonly ProjectLogEntryEntity[],
  ): Promise<NonNullable<LogPageDto['attachments']>> {
    if (!this.attachments) return [];
    const ids = page.flatMap((entry) =>
      entry.author === 'OWNER' && ((entry.data as OwnerMessageData).attachmentIds?.length ?? 0) > 0
        ? [entry.id]
        : [],
    );
    return this.attachments.forEntries(ids);
  }

  /** TEAMS-PLAN TM7: what's live now, for a member's publish card's Undo. */
  private async liveDeploymentId(projectId: string): Promise<string | null> {
    const rows: { activeDeploymentId: string | null; status: string }[] =
      await this.dataSource.query(
        `SELECT "activeDeploymentId", status FROM projects WHERE id = $1`,
        [projectId],
      );
    const row = rows[0];
    return row?.status === 'PUBLISHED' ? row.activeDeploymentId : null;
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
  private async membersWithAi(projectId: string, members: string[]): Promise<string[]> {
    if (!this.access) return [];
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
    // YA1.8: messages went above (their files' rows with them); drafts waiting in a composer go too.
    await manager.delete(ProjectLogAttachmentEntity, { projectId });
  }

  /**
   * Drops a project's counters (after a move); they're rebuilt from the table on the next read. YA1.8: and its message
   * attachments' files (images saved to the site stay: they're the site's).
   */
  async forget(projectId: string): Promise<void> {
    await this.redis.del(HASH(projectId), WORKING(projectId));
    await this.attachments?.forgetProject(projectId);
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
