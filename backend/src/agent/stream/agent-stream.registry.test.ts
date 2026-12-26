import { describe, expect, it, vi } from 'vitest';
import {
  AgentStreamRegistry,
  MAX_STREAMS_PER_PROJECT,
  MAX_STREAMS_PER_VIEWER,
} from './agent-stream.registry';

const open = (registry: AgentStreamRegistry, viewer: string, project = 'site') => {
  const close = vi.fn<() => void>();
  return { close, deregister: registry.register(viewer, project, close) };
};
const times = <T>(count: number, make: (index: number) => T) =>
  Array.from({ length: count }, (_, i) => make(i));

describe('AgentStreamRegistry', () => {
  it("closes a person's own oldest stream past their limit, never someone else's", () => {
    const registry = new AgentStreamRegistry();
    const owner = open(registry, 'owner');
    const member = times(MAX_STREAMS_PER_VIEWER + 1, () => open(registry, 'member'));
    expect(owner.close).not.toHaveBeenCalled();
    expect(member.map((stream) => stream.close.mock.calls.length)).toEqual([
      1,
      ...times(MAX_STREAMS_PER_VIEWER, () => 0),
    ]);
  });

  it('refuses a new person once the project is full, without closing anyone', () => {
    const registry = new AgentStreamRegistry();
    const streams = times(MAX_STREAMS_PER_PROJECT, (i) =>
      open(registry, `person-${Math.floor(i / MAX_STREAMS_PER_VIEWER)}`),
    );
    expect(registry.hasRoom('newcomer', 'site')).toBe(false);
    expect(registry.hasRoom('newcomer', 'other-site')).toBe(true);
    // Someone at their own limit replaces their own oldest, so a reload still works.
    expect(registry.hasRoom('person-0', 'site')).toBe(true);
    streams[7]!.deregister();
    expect(registry.hasRoom('newcomer', 'site')).toBe(true);
    expect(streams.every((stream) => stream.close.mock.calls.length === 0)).toBe(true);
  });

  it('closes every stream on shutdown', () => {
    const registry = new AgentStreamRegistry();
    const streams = [open(registry, 'a'), open(registry, 'b')];
    registry.beforeApplicationShutdown();
    expect(streams.every((stream) => stream.close.mock.calls.length === 1)).toBe(true);
  });
});
