import type { UIMessageChunk } from 'ai';
import { Inject, Injectable, Logger } from '@nestjs/common';
import type Redis from 'ioredis';
import { AppConfigService } from '../../config/app-config.service';
import { REDIS_CLIENT, REDIS_SUBSCRIBER } from '../../redis/redis.module';

const STREAM_MAXLEN = 5_000;
/** Even an abandoned (never-finished) log goes away eventually. */
const LIVE_TTL_SECONDS = 6 * 60 * 60;
const END_FIELD = 'end';

export interface LogEntry {
  id: string;
  /** `null` marks the end of the run's stream. */
  chunk: UIMessageChunk | null;
}

type Listener = (entry: LogEntry) => void;

function streamKey(runId: string): string {
  return `agent:run:${runId}`;
}

function channelFor(runId: string): string {
  return `agent:run-live:${runId}`;
}

/** `Promise.withResolvers()` (not in this project's TS lib yet). */
function deferred<T>(): { promise: Promise<T>; resolve: (value: T) => void } {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

/** Redis-stream ids compare as `ms-seq`. */
function isAfter(id: string, afterId: string): boolean {
  const [aMs = 0, aSeq = 0] = id.split('-').map(Number);
  const [bMs = 0, bSeq = 0] = afterId.split('-').map(Number);
  return aMs > bMs || (aMs === bMs && aSeq > bSeq);
}

/**
 * A5.3: every run's UI message stream, one Redis Stream per run (`agent:run:{id}`). The worker appends; any
 * number of api-process readers replay from any point (`Last-Event-ID`) and then follow live via pub/sub.
 * This is what makes a run outlive its HTTP connection: reloads, second tabs and flaky phones all just
 * re-read the log.
 */
@Injectable()
export class RunEventLog {
  private readonly logger = new Logger(RunEventLog.name);
  private readonly listeners = new Map<string, Set<Listener>>();

  constructor(
    @Inject(REDIS_CLIENT) private readonly client: Redis,
    @Inject(REDIS_SUBSCRIBER) private readonly subscriber: Redis,
    private readonly config: AppConfigService,
  ) {
    this.subscriber.on('message', (channel: string, message: string) => {
      const listeners = this.listeners.get(channel);
      if (!listeners) {
        return;
      }
      const entry = JSON.parse(message) as LogEntry;
      for (const listener of listeners) {
        listener(entry);
      }
    });
  }

  async append(runId: string, chunk: UIMessageChunk): Promise<string> {
    return this.write(runId, 'chunk', JSON.stringify(chunk), { chunk });
  }

  /** Marks the stream finished and starts its replay TTL. Readers stop after this entry. */
  async end(runId: string): Promise<void> {
    await this.write(runId, END_FIELD, '1', { chunk: null });
    await this.client.expire(streamKey(runId), this.config.get('ai').AGENT_RUN_STREAM_TTL_SECONDS);
  }

  async exists(runId: string): Promise<boolean> {
    return (await this.client.exists(streamKey(runId))) === 1;
  }

  /** Entries strictly after `afterId` (or from the start), oldest first. */
  async replay(runId: string, afterId: string | null): Promise<LogEntry[]> {
    const entries = await this.client.xrange(streamKey(runId), afterId ? `(${afterId}` : '-', '+');
    return entries.map(([id, fields]) => this.toEntry(id, fields));
  }

  /**
   * Replays from `afterId`, then follows live until the end marker. Calls `onEntry` in order, exactly once
   * per entry, and resolves once the stream has ended or `signal` aborts. Subscribes *before* replaying and
   * de-duplicates by id, so nothing appended between the two is lost.
   */
  async follow(
    runId: string,
    afterId: string | null,
    onEntry: (entry: LogEntry) => void,
    signal: AbortSignal,
  ): Promise<void> {
    let lastId = afterId;
    let ended = false;
    const { promise: done, resolve: resolveDone } = deferred<void>();
    const buffered: LogEntry[] = [];
    let replaying = true;

    const deliver = (entry: LogEntry) => {
      if (ended || (lastId && !isAfter(entry.id, lastId))) {
        return;
      }
      lastId = entry.id;
      onEntry(entry);
      if (entry.chunk === null) {
        ended = true;
        resolveDone(undefined);
      }
    };

    const unsubscribe = await this.subscribe(runId, (entry) => {
      if (replaying) {
        buffered.push(entry);
      } else {
        deliver(entry);
      }
    });
    const onAbort = () => resolveDone(undefined);
    signal.addEventListener('abort', onAbort, { once: true });

    try {
      for (const entry of await this.replay(runId, afterId)) {
        deliver(entry);
      }
      replaying = false;
      for (const entry of buffered.splice(0)) {
        deliver(entry);
      }
      if (!ended && !signal.aborted) {
        await done;
      }
    } finally {
      signal.removeEventListener('abort', onAbort);
      await unsubscribe();
    }
  }

  private async write(
    runId: string,
    field: string,
    value: string,
    entry: Omit<LogEntry, 'id'>,
  ): Promise<string> {
    const key = streamKey(runId);
    const id = await this.client.xadd(key, 'MAXLEN', '~', STREAM_MAXLEN, '*', field, value);
    if (id === null) {
      throw new Error(`XADD returned no id for ${key}`);
    }
    if (field !== END_FIELD) {
      await this.client.expire(key, LIVE_TTL_SECONDS);
    }
    await this.client.publish(
      channelFor(runId),
      JSON.stringify({ id, ...entry } satisfies LogEntry),
    );
    return id;
  }

  private toEntry(id: string, fields: string[]): LogEntry {
    const name = fields[0];
    if (name === END_FIELD) {
      return { id, chunk: null };
    }
    return { id, chunk: JSON.parse(fields[1] ?? 'null') as UIMessageChunk };
  }

  private async subscribe(runId: string, listener: Listener): Promise<() => Promise<void>> {
    const channel = channelFor(runId);
    let listeners = this.listeners.get(channel);
    if (!listeners) {
      listeners = new Set();
      this.listeners.set(channel, listeners);
      await this.subscriber.subscribe(channel);
    }
    listeners.add(listener);
    return async () => {
      listeners.delete(listener);
      if (listeners.size === 0) {
        this.listeners.delete(channel);
        try {
          await this.subscriber.unsubscribe(channel);
        } catch (error) {
          this.logger.warn(`Failed to unsubscribe from ${channel}`, error);
        }
      }
    };
  }
}
