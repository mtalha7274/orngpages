import { randomBytes } from 'node:crypto';
import {
  APPROVAL_HOURS,
  type AnswerBackendChange,
  type BackendChange,
  type BackendChangeKind,
} from '@repo/shared/backend';
import { ConflictException, Inject, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import type Redis from 'ioredis';
import { type EntityManager, In, LessThan, MoreThan, Not, type Repository } from 'typeorm';
import { BackendChangeEntity, ProjectBackendEntity, ProjectEntity } from '../../database/entities';
import { EventBus } from '../../events/event-bus.service';
import {
  LogLimitError,
  type LogSigner,
  ProjectLogService,
} from '../../project-log/project-log.service';
import { REDIS_CLIENT } from '../../redis/redis.module';
import { describeSupabaseError, type SupabaseApi, SupabaseApiError } from './supabase-api';
import { SupabaseConnectionsService } from './supabase-connections.service';

/** Longer than the longest call to Supabase and its one retry. */
const LOCK_MS = 5 * 60_000;
const LOCK_WAIT_MS = 20_000;
const LOCK_POLL_MS = 400;
/** A change still `running` after this lost its answer or its process; the job finds out what happened. */
const UNFINISHED_AFTER_MS = 5 * 60_000;
/** Then it's called failed: nobody waits longer for an answer. */
const GIVE_UP_AFTER_MS = 60 * 60_000;
/** Files of a change that ran are tried again this long (the site may not build right now). */
const SAVE_FOR_MS = 7 * 24 * 60 * 60_000;
const SETTLE_AT_ONCE = 50;
const LISTED = 30;

/** Why a change can't run, in words for the AI that sent it. Nothing was changed. */
export class ChangeRefused extends Error {}

/** Supabase, or a last look before running, said no. Nothing was changed. */
export class ChangeFailed extends Error {
  constructor(
    message: string,
    /** The owner's yes was about something that isn't so any more: it's asked again, not failed. */
    readonly outdated = false,
  ) {
    super(message);
  }
}

/** A connected backend that answers: what every tool and check starts from. */
export type ReadyBackend = ProjectBackendEntity & { connectionId: string; publishableKey: string };

/** One kind of change: how it's done, how to find out whether it was, and what it leaves in the project's files. */
export interface ChangeRunner {
  /** Does it, all or nothing. Throws `ChangeFailed`, or `SupabaseApiError` (`uncertain`: it may have run). */
  run(change: BackendChangeEntity, backend: ReadyBackend, api: SupabaseApi): Promise<void>;
  /** After a lost answer: whether it ran. */
  ran(change: BackendChangeEntity, backend: ReadyBackend, api: SupabaseApi): Promise<boolean>;
  /** Writes its files. False: not now (tried again by the job). */
  save(change: BackendChangeEntity, backend: ReadyBackend, api: SupabaseApi): Promise<boolean>;
}

export interface NewChange {
  kind: BackendChangeKind;
  name: string;
  summary: string;
  /** Of what exactly runs. */
  sha256: string;
  /** What the owner should know about it. They read it either way. */
  risks: string[];
  /** Something of theirs is at stake: it waits for their yes. */
  asks: boolean;
  sql?: string | null;
  rollback?: string | null;
  payload?: Record<string, unknown>;
  /** The same change again: `once` returns the one that ran, `again` does it again (a deploy). */
  repeat: 'once' | 'again';
}

export const NOT_READY: Record<ProjectBackendEntity['status'], string> = {
  ready: '',
  starting: 'Supabase is still setting this project up. Try again in a minute.',
  paused:
    'Supabase paused this project after a quiet week. The owner can wake it under Integrations.',
  revoked: 'The approval on Supabase ended. The owner reconnects under Integrations.',
  unreachable: 'Supabase isn’t answering right now. Try again in a few minutes.',
  gone: 'This Supabase project is gone. The owner chooses another under Integrations.',
  failed: 'Supabase couldn’t start this project. The owner chooses another under Integrations.',
};

/** The connected backend isn't usable now; `status` says which card the owner sees. */
export class BackendNotReady extends Error {
  constructor(readonly status: ProjectBackendEntity['status'] | null) {
    super(status ? NOT_READY[status] : 'This project isn’t connected to Supabase yet.');
  }
}

export function toBackendChange(row: BackendChangeEntity): BackendChange {
  return {
    id: row.id,
    kind: row.kind,
    name: row.name,
    summary: row.summary,
    status: row.status,
    risks: row.risks,
    asked: row.status === 'waiting' || row.decidedAt !== null,
    sha256: row.sha256,
    sql: row.sql,
    code:
      row.kind === 'function' && row.status === 'waiting'
        ? ((row.payload.files as { path: string; content: string }[] | undefined) ?? null)
        : null,
    clientName: row.clientName,
    createdAt: row.createdAt.toISOString(),
    expiresAt: row.expiresAt?.toISOString() ?? null,
    appliedAt: row.appliedAt?.toISOString() ?? null,
    error: row.error,
  };
}

/**
 * EXTERNAL-BACKEND-PLAN EB4.2, EB4.3: the life of a change to an owner's Supabase, whatever its kind: run at once, or
 * waiting for the owner's yes; one at a time per Supabase project; never twice; and finished by a job when an answer
 * was lost or its files couldn't be saved. A yes counts for exactly what was shown (`sha256`), from the owner, signed
 * in on our own page, for a day.
 */
@Injectable()
export class SupabaseChangesService {
  private readonly logger = new Logger('supabase');
  private readonly runners = new Map<BackendChangeKind, ChangeRunner>();

  constructor(
    private readonly connections: SupabaseConnectionsService,
    private readonly log: ProjectLogService,
    private readonly events: EventBus,
    @Inject(REDIS_CLIENT) private readonly redis: Redis,
    @InjectRepository(BackendChangeEntity)
    private readonly changes: Repository<BackendChangeEntity>,
    @InjectRepository(ProjectBackendEntity)
    private readonly backends: Repository<ProjectBackendEntity>,
    @InjectRepository(ProjectEntity) private readonly projects: Repository<ProjectEntity>,
  ) {}

  register(kind: BackendChangeKind, runner: ChangeRunner): void {
    this.runners.set(kind, runner);
  }

  async ready(projectId: string): Promise<ReadyBackend> {
    const backend = await this.backends.findOne({ where: { projectId } });
    if (backend?.status !== 'ready' || !backend.connectionId || !backend.publishableKey) {
      throw new BackendNotReady(
        backend ? (backend.status === 'ready' ? 'revoked' : backend.status) : null,
      );
    }
    return backend as ReadyBackend;
  }

  // --- A new change ---------------------------------------------------------------------------------------------------

  /** Runs it, or asks the owner first when something of theirs is at stake (EB6.11). The same change sent twice is one change. */
  async submit(
    project: ProjectEntity,
    backend: ReadyBackend,
    input: NewChange,
    writer: LogSigner,
  ): Promise<BackendChangeEntity> {
    const key = `${input.kind}:${input.name}:${input.sha256}`;
    const known = await this.known(project.id, backend.ref, key, input.repeat);
    if (known) return known;
    // Someone the project is shared with doesn't decide for the owner (TEAMS-PLAN): there, all of it is asked.
    const waits = input.asks || (Boolean(writer.actorUserId) && input.risks.length > 0);
    let change: BackendChangeEntity;
    try {
      change = await this.changes.save(
        this.changes.create({
          projectId: project.id,
          ref: backend.ref,
          kind: input.kind,
          name: input.name,
          summary: input.summary,
          status: waits ? 'waiting' : 'running',
          sql: input.sql ?? null,
          rollback: input.rollback ?? null,
          sha256: input.sha256,
          risks: input.risks,
          payload: input.payload ?? {},
          grantId: writer.grantId,
          agentRunId: writer.agentRunId ?? null,
          clientName: writer.clientName,
          actorUserId: writer.actorUserId ?? null,
          expiresAt: waits ? new Date(Date.now() + APPROVAL_HOURS * 3_600_000) : null,
          idempotencyKey: key,
          saved: false,
        }),
      );
    } catch (error) {
      // The same change at the same moment: that one is it.
      const twin = await this.changes.findOne({
        where: { projectId: project.id, idempotencyKey: key },
      });
      if (twin) return twin;
      throw error;
    }
    if (!waits) return this.perform(change, backend);
    try {
      const card = await this.log.addCard(
        project,
        writer,
        {
          card: 'approval',
          changeId: change.id,
          title: change.summary,
          risks: change.risks,
          expiresAt: change.expiresAt!.toISOString(),
          answer: null,
        },
        change.summary,
      );
      await this.changes.update(change.id, { logEntryId: card.id });
      change.logEntryId = card.id;
    } catch (error) {
      await this.changes.delete({ id: change.id });
      if (error instanceof LogLimitError) throw new ChangeRefused(error.message);
      throw error;
    }
    await this.changed(change.projectId);
    return change;
  }

  /** The change this one repeats, when that still stands. One that failed or ran out may be sent again. */
  private async known(
    projectId: string,
    ref: string,
    key: string,
    repeat: NewChange['repeat'],
  ): Promise<BackendChangeEntity | null> {
    const row = await this.changes.findOne({ where: { projectId, idempotencyKey: key } });
    if (!row) return null;
    const stands =
      row.ref === ref &&
      (row.status === 'running' ||
        row.status === 'declined' ||
        (row.status === 'waiting' && row.expiresAt !== null && row.expiresAt > new Date()) ||
        (row.status === 'applied' && repeat === 'once'));
    if (stands) return row;
    await this.changes.update(row.id, { idempotencyKey: null });
    return null;
  }

  // --- The owner's answer ----------------------------------------------------------------------------------------------

  async answer(
    project: ProjectEntity,
    userId: string,
    changeId: string,
    input: AnswerBackendChange,
  ): Promise<BackendChangeEntity> {
    const change = await this.changes.findOne({ where: { id: changeId, projectId: project.id } });
    if (!change) throw new NotFoundException();
    if (change.sha256 !== input.sha256) {
      throw answered('This isn’t the change you were shown. Reload the page.');
    }
    // One answer counts: a second tab, or a click on an old page, changes nothing.
    const taken = await this.changes.update(
      { id: change.id, status: 'waiting', expiresAt: MoreThan(new Date()) },
      {
        status: input.approve ? 'running' : 'declined',
        decidedBy: userId,
        decidedAt: new Date(),
      },
    );
    if (!taken.affected) throw answered('This was answered already, or a day went by.');
    const fresh = await this.changes.findOneByOrFail({ id: change.id });
    if (!input.approve) {
      await this.tell(fresh);
      await this.changed(project.id);
      return fresh;
    }
    let backend: ReadyBackend;
    try {
      backend = await this.ready(project.id);
      if (backend.ref !== fresh.ref) throw new BackendNotReady(null);
    } catch (error) {
      if (!(error instanceof BackendNotReady)) throw error;
      return this.finish(fresh, { status: 'failed', error: error.message });
    }
    return this.perform(fresh, backend);
  }

  // --- Doing it --------------------------------------------------------------------------------------------------------

  private async perform(
    change: BackendChangeEntity,
    backend: ReadyBackend,
  ): Promise<BackendChangeEntity> {
    const runner = this.runner(change);
    const unlock = await this.lock(backend.ref);
    if (!unlock) {
      return this.finish(change, {
        status: 'failed',
        error: 'Another change is running on this Supabase project. Send it again in a minute.',
      });
    }
    try {
      await this.connections.use(backend.connectionId, (api) => runner.run(change, backend, api));
    } catch (error) {
      if (error instanceof SupabaseApiError && error.kind === 'uncertain') {
        this.logger.warn(`supabase.change_uncertain changeId=${change.id} kind=${change.kind}`);
        return change;
      }
      if (error instanceof ChangeFailed) {
        return await this.finish(change, {
          status: error.outdated ? 'expired' : 'failed',
          error: error.message,
        });
      }
      this.logger.warn(
        `supabase.change_failed changeId=${change.id} kind=${change.kind} ${describeSupabaseError(error)}`,
      );
      return await this.finish(change, {
        status: 'failed',
        error:
          error instanceof SupabaseApiError
            ? error.message.slice(0, 1_000)
            : 'It failed on our side. Nothing was changed.',
      });
    } finally {
      await unlock();
    }
    return this.applied(change, backend);
  }

  /** Something a runner needs to know later (what was there before it ran). */
  async note(change: BackendChangeEntity, facts: Record<string, unknown>): Promise<void> {
    change.payload = { ...change.payload, ...facts };
    await this.changes.update(change.id, { payload: change.payload as object });
  }

  private async applied(
    change: BackendChangeEntity,
    backend: ReadyBackend,
  ): Promise<BackendChangeEntity> {
    await this.changes.update(change.id, { status: 'applied', appliedAt: new Date(), error: null });
    Object.assign(change, { status: 'applied', appliedAt: new Date(), error: null });
    this.logger.log(
      `supabase.change_applied changeId=${change.id} kind=${change.kind} asked=${change.decidedAt !== null}`,
    );
    await this.saveFiles(change, backend);
    await this.tell(change);
    await this.changed(change.projectId);
    return change;
  }

  private async saveFiles(change: BackendChangeEntity, backend: ReadyBackend): Promise<void> {
    try {
      const saved = await this.connections.use(backend.connectionId, (api) =>
        this.runner(change).save(change, backend, api),
      );
      if (!saved) return;
      await this.changes.update(change.id, { saved: true });
      change.saved = true;
    } catch (error) {
      // It ran; the job saves its files later.
      this.logger.warn(
        `supabase.change_not_saved changeId=${change.id} ${describeSupabaseError(error)}`,
      );
    }
  }

  private async finish(
    change: BackendChangeEntity,
    patch: { status: 'failed' | 'expired'; error: string },
  ): Promise<BackendChangeEntity> {
    await this.changes.update(change.id, patch);
    Object.assign(change, patch);
    await this.tell(change);
    await this.changed(change.projectId);
    return change;
  }

  private runner(change: BackendChangeEntity): ChangeRunner {
    const runner = this.runners.get(change.kind);
    if (!runner) throw new Error(`supabase.no_runner kind=${change.kind}`);
    return runner;
  }

  /** One change at a time on a Supabase project. Null when the one before doesn't end in time. */
  private async lock(ref: string): Promise<(() => Promise<void>) | null> {
    const key = `supabase:change:${ref}`;
    const mine = randomBytes(16).toString('hex');
    const until = Date.now() + LOCK_WAIT_MS;
    /* eslint-disable no-await-in-loop -- waits its turn */
    while ((await this.redis.set(key, mine, 'PX', LOCK_MS, 'NX')) !== 'OK') {
      if (Date.now() > until) return null;
      await new Promise((resolve) => {
        setTimeout(resolve, LOCK_POLL_MS);
      });
    }
    /* eslint-enable no-await-in-loop */
    return async () => {
      await this.redis.eval(
        `if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('del', KEYS[1]) end return 0`,
        1,
        key,
        mine,
      );
    };
  }

  // --- Telling ---------------------------------------------------------------------------------------------------------

  /** Closes the question in the log; the AI hears the owner's answer, and how it went, in its next result. */
  private async tell(change: BackendChangeEntity): Promise<void> {
    if (!change.logEntryId) return;
    const [card, project] = await Promise.all([
      this.log.openCard(change.projectId, change.logEntryId),
      this.projects.findOne({
        where: { id: change.projectId },
        select: { id: true, userId: true },
      }),
    ]);
    if (!card || !project) return;
    const data = { changeId: change.id, approved: change.status !== 'declined' };
    if (change.status === 'declined') {
      await this.log.answerCard(project, card, 'declined', `No: ${change.summary}`, data);
    } else if (change.decidedAt) {
      const how =
        change.status === 'applied'
          ? 'It’s done.'
          : `It didn’t run: ${change.error ?? 'Supabase didn’t answer.'}`;
      await this.log.answerCard(
        project,
        card,
        'approved',
        `Yes: ${change.summary}\n\n${how}`,
        data,
      );
    } else {
      await this.log.closeCard(project, card, 'expired');
    }
  }

  private async changed(projectId: string): Promise<void> {
    const project = await this.projects.findOne({
      where: { id: projectId },
      select: { id: true, userId: true },
    });
    if (!project) return;
    await this.events.publishProject(
      { id: project.id, userId: project.userId },
      { type: 'project.changed', projectId, parts: ['backend', 'log'] },
    );
  }

  // --- Reading ---------------------------------------------------------------------------------------------------------

  /** The waiting ones first, then the newest. */
  async list(projectId: string): Promise<BackendChangeEntity[]> {
    const [waiting, rest] = await Promise.all([
      this.waiting(projectId),
      this.changes.find({
        where: { projectId, status: Not('waiting' as const) },
        order: { id: 'DESC' },
        take: LISTED,
      }),
    ]);
    return [...waiting, ...rest];
  }

  waiting(projectId: string): Promise<BackendChangeEntity[]> {
    return this.changes.find({
      where: { projectId, status: 'waiting', expiresAt: MoreThan(new Date()) },
      order: { id: 'ASC' },
    });
  }

  find(projectId: string, id: string): Promise<BackendChangeEntity | null> {
    return this.changes.findOne({ where: { id, projectId } });
  }

  /** The newest change of a kind that ran, for one name (a function's last deploy). */
  lastApplied(
    projectId: string,
    ref: string,
    kind: BackendChangeKind,
    names: string[],
  ): Promise<BackendChangeEntity[]> {
    if (names.length === 0) return Promise.resolve([]);
    return this.changes
      .createQueryBuilder('change')
      .distinctOn(['change.name'])
      .where({ projectId, ref, kind, status: 'applied', name: In(names) })
      .orderBy('change.name')
      .addOrderBy('change.appliedAt', 'DESC')
      .getMany();
  }

  // --- The job ---------------------------------------------------------------------------------------------------------

  /** Every few minutes: questions nobody answered, changes whose answer was lost, files not saved yet. */
  async settle(now = new Date()): Promise<void> {
    const overdue = await this.changes.find({
      where: { status: 'waiting', expiresAt: LessThan(now) },
      take: SETTLE_AT_ONCE,
    });
    /* eslint-disable no-await-in-loop -- a handful, one after the other */
    for (const change of overdue) {
      const taken = await this.changes.update(
        { id: change.id, status: 'waiting' },
        { status: 'expired', error: 'Nobody answered within a day.' },
      );
      if (!taken.affected) continue;
      change.status = 'expired';
      await this.tell(change);
      await this.changed(change.projectId);
    }
    const before = new Date(now.getTime() - UNFINISHED_AFTER_MS);
    const unfinished = await this.changes.find({
      where: [
        { status: 'running', updatedAt: LessThan(before) },
        {
          status: 'applied',
          saved: false,
          updatedAt: LessThan(before),
          appliedAt: MoreThan(new Date(now.getTime() - SAVE_FOR_MS)),
        },
      ],
      order: { updatedAt: 'ASC' },
      take: SETTLE_AT_ONCE,
    });
    for (const change of unfinished) {
      try {
        await this.settleOne(change, now);
      } catch (error) {
        this.logger.warn(
          `supabase.settle_failed changeId=${change.id} ${describeSupabaseError(error)}`,
        );
      }
    }
    /* eslint-enable no-await-in-loop */
  }

  private async settleOne(change: BackendChangeEntity, now: Date): Promise<void> {
    const since = change.decidedAt ?? change.createdAt;
    const late = now.getTime() - since.getTime() > GIVE_UP_AFTER_MS;
    let backend: ReadyBackend | null = null;
    try {
      backend = await this.ready(change.projectId);
    } catch (error) {
      if (!(error instanceof BackendNotReady)) throw error;
    }
    if (!backend || backend.ref !== change.ref) {
      if (change.status === 'running' && late) await this.lost(change);
      return;
    }
    if (change.status === 'applied') {
      await this.saveFiles(change, backend);
      // Not now: its turn comes again after the others.
      if (!change.saved) await this.changes.update(change.id, { updatedAt: now });
      else await this.changed(change.projectId);
      return;
    }
    const ready = backend;
    try {
      const ran = await this.connections.use(ready.connectionId, (api) =>
        this.runner(change).ran(change, ready, api),
      );
      if (ran) await this.applied(change, ready);
      else await this.finish(change, { status: 'failed', error: 'Supabase didn’t run it.' });
    } catch (error) {
      if (!late) throw error;
      await this.lost(change);
    }
  }

  private lost(change: BackendChangeEntity): Promise<BackendChangeEntity> {
    return this.finish(change, {
      status: 'failed',
      error:
        'Supabase never answered, so we don’t know whether it ran. Look at the tables before sending it again.',
    });
  }

  // --- Endings ---------------------------------------------------------------------------------------------------------

  /** The project let go of its Supabase, or got another: open questions about it end. */
  async expireOpen(projectId: string): Promise<void> {
    const open = await this.changes.find({ where: { projectId, status: 'waiting' } });
    for (const change of open) {
      // eslint-disable-next-line no-await-in-loop -- five at most
      await this.finish(change, { status: 'expired', error: 'The project was disconnected.' });
    }
  }

  /** The project moved to another account: the previous owner's open questions end (their cards go with the log). */
  static async onTransferInTx(manager: EntityManager, projectId: string): Promise<void> {
    await manager.update(
      BackendChangeEntity,
      { projectId, status: 'waiting' },
      { status: 'expired', error: 'The project moved to another account.' },
    );
  }
}

const answered = (message: string) =>
  new ConflictException({ code: 'BACKEND_CHANGE_ANSWERED', message });
