import { type BeforeApplicationShutdown, Injectable } from '@nestjs/common';

/** Open run streams per person at most (§10): their own oldest closed first; the client reconnects via
 * `Last-Event-ID`. */
export const MAX_STREAMS_PER_VIEWER = 5;
/** And per project, over everyone watching it: past it a new stream is refused (429), nobody's is closed. */
export const MAX_STREAMS_PER_PROJECT = 50;

interface OpenStream {
  projectId: string;
  close: () => void;
}

/**
 * Tracks open run-stream SSE connections per person watching (A7.2), like `EventsStreamRegistry` does for `/events`:
 * counted per owner, two people on one project closed each other's streams. Per process. Also ends every open stream on shutdown, so a deploy doesn't hang on connections that would
 * otherwise stay open until their run finishes.
 */
@Injectable()
export class AgentStreamRegistry implements BeforeApplicationShutdown {
  private readonly streams = new Map<string, OpenStream[]>();

  beforeApplicationShutdown(): void {
    const open = [...this.streams.values()].flat();
    this.streams.clear();
    for (const stream of open) {
      stream.close();
    }
  }

  /** Whether one more stream fits the project. A person at their own limit always fits: their oldest makes room. */
  hasRoom(viewerId: string, projectId: string): boolean {
    if ((this.streams.get(viewerId)?.length ?? 0) >= MAX_STREAMS_PER_VIEWER) {
      return true;
    }
    let open = 0;
    for (const list of this.streams.values()) {
      open += list.filter((stream) => stream.projectId === projectId).length;
    }
    return open < MAX_STREAMS_PER_PROJECT;
  }

  register(viewerId: string, projectId: string, close: () => void): () => void {
    const stream: OpenStream = { projectId, close };
    const list = this.streams.get(viewerId) ?? [];
    list.push(stream);
    this.streams.set(viewerId, list);
    while (list.length > MAX_STREAMS_PER_VIEWER) {
      list.shift()?.close();
    }
    return () => {
      const current = this.streams.get(viewerId);
      const index = current?.indexOf(stream) ?? -1;
      if (current && index !== -1) {
        current.splice(index, 1);
        if (current.length === 0) {
          this.streams.delete(viewerId);
        }
      }
    };
  }
}
