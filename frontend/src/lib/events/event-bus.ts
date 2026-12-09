import type { ServerEvent } from '@repo/shared';

type Handler = (event: ServerEvent) => void;

const handlers = new Map<ServerEvent['type'], Set<Handler>>();

/** Tiny pub/sub `EventsProvider` publishes into as it parses the SSE stream (F10.1.2). */
export function onServerEvent(type: ServerEvent['type'], handler: Handler): () => void {
  const set = handlers.get(type) ?? new Set();
  set.add(handler);
  handlers.set(type, set);
  return () => set.delete(handler);
}

export function emitServerEvent(event: ServerEvent) {
  for (const handler of handlers.get(event.type) ?? []) {
    handler(event);
  }
}
