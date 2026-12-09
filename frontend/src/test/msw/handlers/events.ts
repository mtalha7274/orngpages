import { http, HttpResponse } from 'msw';
import { formatSseEvent } from '@/test/sse-script';
import { mockId } from '../db';

type Controller = ReadableStreamDefaultController<Uint8Array>;
const encoder = new TextEncoder();
/** Every open `/api/v1/events` connection, so a later request (a new lead) can push into all of them (F10.1). */
const connections = new Set<Controller>();

function push(event: string, data: unknown) {
  const chunk = encoder.encode(formatSseEvent({ event, data, id: mockId('evt') }));
  for (const controller of connections) {
    try {
      controller.enqueue(chunk);
    } catch {
      connections.delete(controller);
    }
  }
}

/** Pushes a `domain.updated` event, as the real backend does on every status/diagnostics change (B12.4.7). */
export function emitDomainUpdated(projectId: string) {
  push('domain.updated', { type: 'domain.updated', projectId });
}

/** Pushes a `subscription.updated` event, as the real backend does on every billing webhook (B13.3.5). */
export function emitSubscriptionUpdated() {
  push('subscription.updated', { type: 'subscription.updated' });
}

export const eventsHandlers = [
  http.get('*/api/v1/events', () => {
    let thisController: Controller | undefined;
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        thisController = controller;
        connections.add(controller);
        controller.enqueue(encoder.encode(': connected\n\n'));
      },
      cancel() {
        if (thisController) {
          connections.delete(thisController);
        }
      },
    });
    return new HttpResponse(stream, {
      status: 200,
      headers: { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' },
    });
  }),
];
