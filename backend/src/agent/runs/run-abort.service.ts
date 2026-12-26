import { Inject, Injectable } from '@nestjs/common';
import type Redis from 'ioredis';
import { REDIS_CLIENT, REDIS_SUBSCRIBER } from '../../redis/redis.module';

/** A Stop is remembered for the run, so one pressed before its worker listens still counts. Longer than any run lives. */
const STOP_TTL_SECONDS = 6 * 60 * 60;

function stopKey(runId: string): string {
  return `run-stop:${runId}`;
}

function channelFor(runId: string): string {
  return `run-abort:${runId}`;
}

/**
 * A5.8: lets `POST /runs/:runId/abort` cancel a run even when it's running on a *different* instance —
 * Redis pub/sub is the only thing the two processes share. The instance actually running the run holds the
 * real `AbortController`; every instance can publish an abort request for any run id.
 */
@Injectable()
export class RunAbortService {
  private readonly controllers = new Map<string, AbortController>();
  private shuttingDown = false;

  constructor(
    @Inject(REDIS_CLIENT) private readonly client: Redis,
    @Inject(REDIS_SUBSCRIBER) private readonly subscriber: Redis,
  ) {
    this.subscriber.on('message', (channel: string) => {
      if (!channel.startsWith('run-abort:')) {
        return;
      }
      const runId = channel.slice('run-abort:'.length);
      this.controllers.get(runId)?.abort();
    });
  }

  /** Call once, at the start of a run this instance is running. */
  async register(runId: string): Promise<AbortController> {
    const controller = new AbortController();
    this.controllers.set(runId, controller);
    await this.subscriber.subscribe(channelFor(runId));
    // After subscribing, so a Stop in between is heard one way or the other.
    if (await this.client.exists(stopKey(runId))) {
      controller.abort();
    }
    return controller;
  }

  /** Call once the run finishes (success, failure, or abort) — never leave a subscription open. */
  async unregister(runId: string): Promise<void> {
    this.controllers.delete(runId);
    await this.subscriber.unsubscribe(channelFor(runId));
  }

  async requestAbort(runId: string): Promise<void> {
    await this.client.set(stopKey(runId), '1', 'EX', STOP_TTL_SECONDS);
    await this.client.publish(channelFor(runId), '1');
  }

  /** Deploy safety (A5.8): the worker is shutting down, so stop every run it holds. Runs stopped this way end
   * as `INTERRUPTED` (see `isShuttingDown`) rather than as an owner's Stop. */
  abortAll(): void {
    this.shuttingDown = true;
    for (const controller of this.controllers.values()) {
      controller.abort();
    }
  }

  isShuttingDown(): boolean {
    return this.shuttingDown;
  }
}
