export interface ScriptedSseEvent {
  event: string;
  data: unknown;
  id?: string;
  /** Delay before this event is emitted, relative to the previous event, in milliseconds. */
  delayMs?: number;
}

const encoder = new TextEncoder();

export function formatSseEvent({ event, data, id }: ScriptedSseEvent): string {
  const lines = [id ? `id: ${id}` : null, `event: ${event}`, `data: ${JSON.stringify(data)}`];
  return `${lines.filter((line) => line !== null).join('\n')}\n\n`;
}

/**
 * Builds a streaming `text/event-stream` Response that emits the scripted events in order.
 * Used by MSW handlers in unit tests and by Playwright route mocks.
 */
export function createSseResponse(events: ScriptedSseEvent[], status = 200): Response {
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      let emitAt = 0;
      // Timers with increasing (or equal) deadlines fire in scheduling order, preserving event order.
      const emitted = events.map((scripted) => {
        emitAt += scripted.delayMs ?? 0;
        return new Promise<void>((resolve) => {
          setTimeout(() => {
            controller.enqueue(encoder.encode(formatSseEvent(scripted)));
            resolve();
          }, emitAt);
        });
      });
      return Promise.all(emitted).then(() => controller.close());
    },
  });

  return new Response(stream, {
    status,
    headers: { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' },
  });
}
