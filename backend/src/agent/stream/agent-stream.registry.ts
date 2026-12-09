import { type BeforeApplicationShutdown, Injectable } from '@nestjs/common';

/** Open run streams per user at most (§10): oldest closed first; the client reconnects via `Last-Event-ID`. */
const MAX_STREAMS_PER_USER = 5;

/**
 * Tracks open run-stream SSE connections per user (A7.2), like `EventsStreamRegistry` does for `/events`.
 * Per process. Also ends every open stream on shutdown, so a deploy doesn't hang on connections that would
 * otherwise stay open until their run finishes.
 */
@Injectable()
export class AgentStreamRegistry implements BeforeApplicationShutdown {
  private readonly streams = new Map<string, (() => void)[]>();

  beforeApplicationShutdown(): void {
    const closers = [...this.streams.values()].flat();
    this.streams.clear();
    for (const close of closers) {
      close();
    }
  }

  register(userId: string, close: () => void): () => void {
    const list = this.streams.get(userId) ?? [];
    list.push(close);
    while (list.length > MAX_STREAMS_PER_USER) {
      list.shift()?.();
    }
    this.streams.set(userId, list);
    return () => {
      const current = this.streams.get(userId);
      const index = current?.indexOf(close) ?? -1;
      if (current && index !== -1) {
        current.splice(index, 1);
        if (current.length === 0) {
          this.streams.delete(userId);
        }
      }
    };
  }
}
