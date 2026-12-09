import { type BeforeApplicationShutdown, Injectable } from '@nestjs/common';

export interface StreamHandle {
  close: () => void;
}

const MAX_STREAMS_PER_USER = 5;

/** Tracks open `/events` SSE connections per user so B11.6.3's cap ("max 5 concurrent streams, oldest
 * closed first") can be enforced. Per-process only — with more than one api instance, the real cap is
 * `MAX_STREAMS_PER_USER * instance count`, same limitation `HostResolverService`'s in-process cache has. */
@Injectable()
export class EventsStreamRegistry implements BeforeApplicationShutdown {
  private readonly streams = new Map<string, StreamHandle[]>();

  /** Open SSE streams never finish on their own, so the HTTP server's graceful close would wait on them
   * forever (a restart or deploy hangs). End them first; clients reconnect to the new process on their own. */
  beforeApplicationShutdown(): void {
    const handles = [...this.streams.values()].flat();
    this.streams.clear();
    for (const handle of handles) {
      handle.close();
    }
  }

  register(userId: string, handle: StreamHandle): () => void {
    const list = this.streams.get(userId) ?? [];
    list.push(handle);
    while (list.length > MAX_STREAMS_PER_USER) {
      list.shift()?.close();
    }
    this.streams.set(userId, list);

    return () => {
      const current = this.streams.get(userId);
      if (!current) {
        return;
      }
      const index = current.indexOf(handle);
      if (index !== -1) {
        current.splice(index, 1);
      }
      if (current.length === 0) {
        this.streams.delete(userId);
      }
    };
  }
}
