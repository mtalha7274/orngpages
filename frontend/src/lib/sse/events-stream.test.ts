import { beforeEach, describe, expect, it, vi } from 'vitest';

const opened: { headers: Record<string, string>; options: object }[] = [];
vi.mock('@microsoft/fetch-event-source', () => ({
  fetchEventSource: (_url: string, options: { headers: Record<string, string> }) => {
    opened.push({ headers: options.headers, options });
    return Promise.resolve();
  },
}));
const refresh = vi.fn<() => Promise<boolean>>(() => Promise.resolve(true));
vi.mock('@/lib/api/http', () => ({ refreshAccessToken: () => refresh() }));

const { openEventsStream, resetEventsCursor } = await import('./events-stream');

const open = () =>
  openEventsStream({
    signal: new AbortController().signal,
    onEvent: () => undefined,
    onOpen: () => undefined,
    onDisconnect: () => undefined,
  });
const last = () => opened.at(-1)!;

describe('the events stream across reconnects (2026-12-08)', () => {
  beforeEach(() => {
    opened.length = 0;
    refresh.mockClear();
    resetEventsCursor();
  });

  it('a new stream asks for what it missed since the last event', () => {
    open();
    expect(last().headers['Last-Event-ID']).toBeUndefined();
    const onmessage = (last().options as { onmessage: unknown }).onmessage as (message: {
      id: string;
      event: string;
      data: string;
    }) => void;
    onmessage({ id: '1765191789000-0', event: 'project.changed', data: '{}' });
    open();
    expect(last().headers['Last-Event-ID']).toBe('1765191789000-0');
    resetEventsCursor();
    open();
    expect(last().headers['Last-Event-ID']).toBeUndefined();
  });

  it('refreshes an expired sign-in instead of retrying with it', async () => {
    open();
    const onopen = (last().options as { onopen: unknown }).onopen as (
      response: Response,
    ) => Promise<void>;
    await expect(onopen(new Response(null, { status: 401 }))).rejects.toThrow('401');
    expect(refresh).toHaveBeenCalledOnce();
    await expect(onopen(new Response(null, { status: 502 }))).rejects.toThrow('502');
    expect(refresh).toHaveBeenCalledOnce();
  });
});
