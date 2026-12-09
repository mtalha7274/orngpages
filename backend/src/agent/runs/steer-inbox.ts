import { Inject, Injectable } from '@nestjs/common';
import type Redis from 'ioredis';
import { REDIS_CLIENT } from '../../redis/redis.module';

export interface SteerItem {
  messageId: string;
  text: string;
}

const TTL_SECONDS = 60 * 60;

/** Pushes only while the run is still open for steering, atomically — so a message can never land in an
 * inbox the run has already closed and drained for the last time. */
const PUSH_IF_OPEN = `
if redis.call('EXISTS', KEYS[1]) == 1 then
  redis.call('RPUSH', KEYS[2], ARGV[1])
  redis.call('EXPIRE', KEYS[2], ARGV[2])
  return 1
end
return 0
`;

/**
 * AGENT-PLAN §7.4: messages the owner sends *into the chat that's currently running* are folded into that run
 * at its next step instead of waiting behind it. A run opens its inbox when it starts and closes it when it
 * finishes; `push` fails once closed and the caller starts a new run instead.
 */
@Injectable()
export class SteerInbox {
  constructor(@Inject(REDIS_CLIENT) private readonly redis: Redis) {}

  async open(runId: string): Promise<void> {
    await this.redis.set(openKey(runId), '1', 'EX', TTL_SECONDS);
  }

  /** Closes the inbox and returns whatever arrived since the last drain (status questions the run didn't get to
   * answer included: they become the next run like any message). */
  async close(runId: string): Promise<SteerItem[]> {
    await this.redis.del(openKey(runId));
    const [asks, items] = await Promise.all([
      this.drainList(askKey(runId)),
      this.drainList(listKey(runId)),
    ]);
    return [...asks, ...items];
  }

  async push(runId: string, item: SteerItem): Promise<boolean> {
    return this.pushTo(listKey(runId), runId, item);
  }

  /** BUILDER-ENHANCEMENTS J11: a question about the run ("why is it taking so long"), answered by the run from its own
   * state within seconds (`drainAsks`), never folded into the build. Same open check as `push`. */
  async pushAsk(runId: string, item: SteerItem): Promise<boolean> {
    return this.pushTo(askKey(runId), runId, item);
  }

  async drain(runId: string): Promise<SteerItem[]> {
    return this.drainList(listKey(runId));
  }

  async drainAsks(runId: string): Promise<SteerItem[]> {
    return this.drainList(askKey(runId));
  }

  private async pushTo(key: string, runId: string, item: SteerItem): Promise<boolean> {
    const result = await this.redis.eval(
      PUSH_IF_OPEN,
      2,
      openKey(runId),
      key,
      JSON.stringify(item),
      String(TTL_SECONDS),
    );
    return result === 1;
  }

  private async drainList(key: string): Promise<SteerItem[]> {
    const [[, items]] = (await this.redis.multi().lrange(key, 0, -1).del(key).exec()) as [
      [Error | null, string[]],
      [Error | null, number],
    ];
    return items.map((item) => JSON.parse(item) as SteerItem);
  }
}

function openKey(runId: string): string {
  return `agent:steer-open:${runId}`;
}

function listKey(runId: string): string {
  return `agent:steer:${runId}`;
}

function askKey(runId: string): string {
  return `agent:steer-ask:${runId}`;
}
