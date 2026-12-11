import type { ServerEvent } from '@repo/shared';
import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import type Redis from 'ioredis';
import { ProjectAccess } from '../edition/ports';
import { REDIS_CLIENT, REDIS_SUBSCRIBER } from '../redis/redis.module';

function channelFor(userId: string): string {
  return `user:${userId}`;
}

function streamKeyFor(userId: string): string {
  return `events:${userId}`;
}

const STREAM_MAXLEN = 200;
const STREAM_TTL_SECONDS = 60 * 60;

export type Listener = (event: ServerEvent, streamId: string) => void;

export interface ReplayedEvent {
  id: string;
  event: ServerEvent;
}

/**
 * Publishes typed events to a per-user Redis pub/sub channel and lets subscribers (the `/events` SSE
 * endpoint, B11.6) listen for them. One shared subscriber connection, ref-counted per channel so multiple
 * open tabs for the same user don't fight over subscribe/unsubscribe.
 *
 * Every publish also lands in a capped Redis Stream (`events:{userId}`, `MAXLEN ~200`, 1h TTL) so a
 * reconnecting client can replay whatever it missed via `Last-Event-ID` (B11.6.2) instead of just losing it.
 */
@Injectable()
export class EventBus {
  private readonly logger = new Logger(EventBus.name);
  private readonly listeners = new Map<string, Set<Listener>>();

  constructor(
    @Inject(REDIS_CLIENT) private readonly client: Redis,
    @Inject(REDIS_SUBSCRIBER) private readonly subscriber: Redis,
    // Absent in the sites host, which has no edition ports and publishes only the owner's notifications.
    @Optional() private readonly access?: ProjectAccess,
  ) {
    this.subscriber.on('message', (channel: string, message: string) => {
      const listeners = this.listeners.get(channel);
      if (!listeners) {
        return;
      }
      const { id, event } = JSON.parse(message) as ReplayedEvent;
      for (const listener of listeners) {
        listener(event, id);
      }
    });
  }

  async publish(userId: string, event: ServerEvent): Promise<void> {
    const streamKey = streamKeyFor(userId);
    const id = await this.client.xadd(
      streamKey,
      'MAXLEN',
      '~',
      STREAM_MAXLEN,
      '*',
      'event',
      JSON.stringify(event),
    );
    if (id === null) {
      throw new Error(`XADD unexpectedly returned no id for ${streamKey}`);
    }
    await this.client.expire(streamKey, STREAM_TTL_SECONDS);
    await this.client.publish(
      channelFor(userId),
      JSON.stringify({ id, event } satisfies ReplayedEvent),
    );
  }

  /**
   * TEAMS-PLAN TM1.4: a change to one project, for everyone who sees it: the owner and the people it's shared with,
   * read at each publish (no cache), so a removed member's stream gets nothing more. Each lands in the person's own
   * stream, so a reconnect replays it as before.
   */
  async publishProject(project: { id: string; userId: string }, event: ServerEvent): Promise<void> {
    const members = (await this.access?.members(project.id)) ?? [];
    const audience = new Set([project.userId, ...members]);
    await Promise.all([...audience].map((userId) => this.publish(userId, event)));
  }

  /** Events strictly after `afterId` (exclusive), oldest first — for a reconnecting client's `Last-Event-ID`
   * (B11.6.2). Returns nothing if the stream has already expired or trimmed past that id. */
  async replay(userId: string, afterId: string): Promise<ReplayedEvent[]> {
    const entries = await this.client.xrange(streamKeyFor(userId), `(${afterId}`, '+');
    return entries.map(([id, fields]) => {
      const eventJson = fields[fields.indexOf('event') + 1]!;
      return { id, event: JSON.parse(eventJson) as ServerEvent };
    });
  }

  /**
   * The id of the user's newest event, or `0-0` when there's none yet: the cursor a stream opened without
   * `Last-Event-ID` starts from, so even a tab that has received nothing can replay what it misses later.
   */
  async latestId(userId: string): Promise<string> {
    const [newest] = await this.client.xrevrange(streamKeyFor(userId), '+', '-', 'COUNT', 1);
    return newest?.[0] ?? '0-0';
  }

  /** Returns an unsubscribe function. */
  async subscribe(userId: string, listener: Listener): Promise<() => Promise<void>> {
    const channel = channelFor(userId);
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
          this.logger.warn(
            `Failed to unsubscribe from ${channel}`,
            error instanceof Error ? error.stack : error,
          );
        }
      }
    };
  }
}

/** Whether Redis stream id `a` comes after `b` (`<ms>-<seq>`, compared as numbers). */
export function streamIdAfter(a: string, b: string): boolean {
  const [aMs = 0, aSeq = 0] = a.split('-').map(Number);
  const [bMs = 0, bSeq = 0] = b.split('-').map(Number);
  return aMs !== bMs ? aMs > bMs : aSeq > bSeq;
}
