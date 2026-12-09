import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createLiveHub, type LiveSource } from './live';

class FakeSource implements LiveSource {
  readyState = 0;
  closed = false;
  private listeners = new Map<string, ((event: MessageEvent<string>) => void)[]>();
  constructor(readonly url: string) {}
  addEventListener(type: string, listener: (event: MessageEvent<string>) => void) {
    this.listeners.set(type, [...(this.listeners.get(type) ?? []), listener]);
  }
  close() {
    this.closed = true;
    this.readyState = 2;
  }
  emit(type: string, data: unknown = {}) {
    for (const listener of this.listeners.get(type) ?? [])
      listener(new MessageEvent(type, { data: JSON.stringify(data) }));
  }
  refuse() {
    this.readyState = 2;
    this.emit('error');
  }
}

function hub() {
  const sources: FakeSource[] = [];
  const live = createLiveHub({
    url: (collections) => `/_api/v1/live?c=${collections.join(',')}`,
    open: (url) => {
      const source = new FakeSource(url);
      sources.push(source);
      return source;
    },
  });
  const open = () => sources.filter((source) => !source.closed);
  return { live, sources, open };
}

describe('one live stream per page', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('carries every watched collection on one stream and sends each change to its own watchers', () => {
    const { live, sources, open } = hub();
    const seen: string[] = [];
    for (const name of ['expenses', 'members', 'settlements', 'groups'])
      live.watch(name, () => seen.push(name));
    // A second hook on the same collection shares it too.
    live.watch('expenses', () => seen.push('expenses again'));
    vi.advanceTimersByTime(100);
    expect(sources).toHaveLength(1);
    expect(sources[0]!.url).toBe('/_api/v1/live?c=expenses,groups,members,settlements');

    sources[0]!.emit('change', { collection: 'members' });
    expect(seen).toEqual(['members']);
    sources[0]!.emit('change', { collection: 'expenses' });
    expect(seen).toEqual(['members', 'expenses', 'expenses again']);
    expect(open()).toHaveLength(1);
  });

  it('re-reads everything on a fresh stream, not on one that resumed', () => {
    const { live, sources } = hub();
    let reads = 0;
    live.watch('expenses', () => reads++);
    live.watch('members', () => reads++);
    vi.advanceTimersByTime(100);
    sources[0]!.emit('ready', { resumed: false });
    expect(reads).toBe(2);
    sources[0]!.emit('ready', { resumed: true });
    expect(reads).toBe(2);
  });

  it('reopens once, after a short wait, when a screen changes what it watches', () => {
    const { live, sources, open } = hub();
    const stopExpenses = live.watch('expenses', () => undefined);
    vi.advanceTimersByTime(100);
    // A new screen: its hooks mount together and the old screen's go.
    live.watch('members', () => undefined);
    live.watch('balances', () => undefined);
    stopExpenses();
    vi.advanceTimersByTime(100);
    expect(sources).toHaveLength(2);
    expect(sources[0]!.closed).toBe(true);
    expect(open().map((source) => source.url)).toEqual(['/_api/v1/live?c=balances,members']);
  });

  it('keeps the stream when a hook only re-subscribes (a new query on the same collection)', () => {
    const { live, sources } = hub();
    const stop = live.watch('expenses', () => undefined);
    vi.advanceTimersByTime(100);
    stop();
    live.watch('expenses', () => undefined);
    vi.advanceTimersByTime(100);
    expect(sources).toHaveLength(1);
    expect(sources[0]!.closed).toBe(false);
  });

  it('closes the stream when nothing is watched', () => {
    const { live, sources } = hub();
    const stop = live.watch('expenses', () => undefined);
    vi.advanceTimersByTime(100);
    stop();
    vi.advanceTimersByTime(100);
    expect(sources[0]!.closed).toBe(true);
    expect(live.watching).toBe('');
  });

  it('retries a refused stream later and later, and starts over once one is ready', () => {
    const { live, sources } = hub();
    live.watch('expenses', () => undefined);
    vi.advanceTimersByTime(100);
    sources[0]!.refuse();
    vi.advanceTimersByTime(999);
    expect(sources).toHaveLength(1);
    vi.advanceTimersByTime(1);
    expect(sources).toHaveLength(2);
    sources[1]!.refuse();
    vi.advanceTimersByTime(1999);
    expect(sources).toHaveLength(2);
    vi.advanceTimersByTime(1);
    expect(sources).toHaveLength(3);
    sources[2]!.emit('ready', { resumed: false });
    sources[2]!.refuse();
    vi.advanceTimersByTime(1000);
    expect(sources).toHaveLength(4);
  });

  it('leaves a dropped stream to the browser, which reconnects it itself', () => {
    const { live, sources } = hub();
    live.watch('expenses', () => undefined);
    vi.advanceTimersByTime(100);
    sources[0]!.readyState = 0; // CONNECTING: the browser is already retrying.
    sources[0]!.emit('error');
    vi.advanceTimersByTime(60_000);
    expect(sources).toHaveLength(1);
  });

  it('opens the stream again when the session changes', () => {
    const { live, sources, open } = hub();
    live.watch('expenses', () => undefined);
    vi.advanceTimersByTime(100);
    live.reopen();
    vi.advanceTimersByTime(100);
    expect(sources).toHaveLength(2);
    expect(open()).toHaveLength(1);
  });
});
