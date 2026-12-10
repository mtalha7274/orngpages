import { EventEmitter } from 'node:events';
import type { ServerEvent } from '@repo/shared';
import type { Request, Response } from 'express';
import { describe, expect, it } from 'vitest';
import type { EventBus, Listener, ReplayedEvent } from './event-bus.service';
import { streamIdAfter } from './event-bus.service';
import { EventsController } from './events.controller';
import type { EventsStreamRegistry } from './events-stream.service';

const created = (projectId: string) =>
  ({
    type: 'mcp.project.created',
    projectId,
    name: projectId,
    clientName: 'Codex',
  }) as unknown as ServerEvent;

/** A stand-in for the Redis-backed bus: a stream of events, and live listeners. */
class FakeBus {
  stream: ReplayedEvent[] = [];
  listeners = new Set<Listener>();
  /** Runs while the controller reads the backlog: an event published in that gap. */
  duringReplay: (() => void) | null = null;

  publish(id: string, event: ServerEvent) {
    this.stream.push({ id, event });
    for (const listener of this.listeners) listener(event, id);
  }
  async latestId() {
    return this.stream.at(-1)?.id ?? '0-0';
  }
  async replay(_userId: string, afterId: string) {
    const backlog = this.stream.filter((entry) => streamIdAfter(entry.id, afterId));
    this.duringReplay?.();
    return backlog;
  }
  async subscribe(_userId: string, listener: Listener) {
    this.listeners.add(listener);
    return async () => void this.listeners.delete(listener);
  }
}

async function open(bus: FakeBus, lastEventId?: string) {
  const writes: string[] = [];
  const res = {
    status: () => res,
    setHeader: () => res,
    flushHeaders: () => undefined,
    write: (chunk: string) => writes.push(chunk),
    end: () => undefined,
  } as unknown as Response;
  const req = Object.assign(new EventEmitter(), { destroyed: false }) as unknown as Request;
  const registry = { register: () => () => undefined } as unknown as EventsStreamRegistry;
  const controller = new EventsController(bus as unknown as EventBus, registry);
  await controller.stream({ id: 'user-1' } as never, req, res, lastEventId);
  const ids = () => writes.flatMap((w) => [...w.matchAll(/^id: (.+)$/gm)].map((m) => m[1]));
  return { writes, ids, close: () => req.emit('close') };
}

describe('GET /events', () => {
  it('gives a tab with no events yet a cursor, so a reconnect replays what it missed', async () => {
    const bus = new FakeBus();
    bus.publish('100-0', created('old'));
    const first = await open(bus);
    expect(first.ids()).toEqual(['100-0']); // The cursor only: nothing old is replayed.
    first.close();

    // The stream was down when the AI app made a project; the tab reconnects from its cursor.
    bus.publish('200-0', created('new'));
    const second = await open(bus, '100-0');
    expect(second.ids()).toEqual(['200-0']);
    expect(second.writes.join('')).toContain('event: mcp.project.created');
  });

  it('starts from 0-0 for an account with no events at all', async () => {
    const bus = new FakeBus();
    const stream = await open(bus);
    expect(stream.ids()).toEqual(['0-0']);
  });

  it('sends an event published while the backlog is read exactly once, in order', async () => {
    const bus = new FakeBus();
    bus.publish('100-0', created('a'));
    bus.publish('200-0', created('b'));
    bus.duringReplay = () => {
      bus.duringReplay = null;
      bus.publish('300-0', created('c'));
    };
    const stream = await open(bus, '100-0');
    expect(stream.ids()).toEqual(['200-0', '300-0']);
    bus.publish('400-0', created('d'));
    expect(stream.ids()).toEqual(['200-0', '300-0', '400-0']);
  });

  it('ignores a Last-Event-ID that is not a stream id', async () => {
    const bus = new FakeBus();
    bus.publish('100-0', created('a'));
    const stream = await open(bus, 'nonsense');
    expect(stream.ids()).toEqual(['100-0']);
    bus.publish('200-0', created('b'));
    expect(stream.ids()).toEqual(['100-0', '200-0']);
  });

  it('compares stream ids as numbers', () => {
    expect(streamIdAfter('1000-0', '999-5')).toBe(true);
    expect(streamIdAfter('5-2', '5-10')).toBe(false);
    expect(streamIdAfter('5-0', '5-0')).toBe(false);
  });
});
