import { describe, expect, it } from 'vitest';
import { createSseResponse, formatSseEvent } from './sse-script';

describe('formatSseEvent', () => {
  it('serializes id, event name and JSON data', () => {
    expect(formatSseEvent({ id: '7', event: 'turn.started', data: { turnId: 't1' } })).toBe(
      'id: 7\nevent: turn.started\ndata: {"turnId":"t1"}\n\n',
    );
  });

  it('omits the id line when no id is given', () => {
    expect(formatSseEvent({ event: 'ping', data: {} })).toBe('event: ping\ndata: {}\n\n');
  });
});

describe('createSseResponse', () => {
  it('streams every scripted event in order', async () => {
    const response = createSseResponse([
      { event: 'assistant.delta', data: { text: 'Hi' } },
      { event: 'turn.completed', data: { status: 'COMPLETED' }, delayMs: 5 },
    ]);

    expect(response.headers.get('Content-Type')).toBe('text/event-stream');
    await expect(response.text()).resolves.toBe(
      'event: assistant.delta\ndata: {"text":"Hi"}\n\nevent: turn.completed\ndata: {"status":"COMPLETED"}\n\n',
    );
  });
});
