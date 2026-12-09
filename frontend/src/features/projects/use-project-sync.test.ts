import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderHook } from '@testing-library/react';
import { createElement, type ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { emitServerEvent } from '@/lib/events/event-bus';
import { keysFor, useProjectSync } from './use-project-sync';

const keys = (event: Parameters<typeof keysFor>[0]) =>
  keysFor(event).map((key) => [key.queryKey, key.exact ?? false]);

describe('live updates from a connected AI (MCP-FIRST-PLAN MF5)', () => {
  it('refreshes the sites list when projects change', () => {
    expect(keys({ type: 'projects.changed' })).toEqual([
      [['projects'], true],
      [['project-overview'], false],
    ]);
  });

  it.each([
    [
      'meta',
      [
        [['projects', 'p1'], true],
        [['projects'], true],
        [['project-overview'], false],
      ],
    ],
    [
      'code',
      [
        [['projects', 'p1', 'code'], false],
        [['projects', 'p1'], true],
        [['projects'], true],
        [['project-overview'], false],
      ],
    ],
    [
      'publish',
      [
        [['projects', 'p1'], true],
        [['projects'], true],
        [['project-overview'], false],
        [['projects', 'p1', 'publish-readiness'], false],
      ],
    ],
    [
      'builder',
      [
        [['projects', 'p1', 'sessions'], false],
        [['projects', 'p1', 'runs', 'active'], false],
      ],
    ],
    [
      'domain',
      [
        [['projects', 'p1', 'domain'], false],
        [['projects', 'p1'], true],
      ],
    ],
    [
      'records',
      [
        [['projects', 'p1', 'app'], false],
        [['projects', 'p1', 'data-home'], false],
      ],
    ],
    [
      'capabilities',
      [
        [['projects', 'p1', 'capabilities'], false],
        [['projects', 'p1'], true],
        [['projects', 'p1', 'app'], false],
      ],
    ],
    ['store', [[['projects', 'p1', 'app', 'store'], false]]],
    [
      'settings',
      [
        [['projects', 'p1', 'settings'], false],
        [['projects', 'p1', 'site-icon'], false],
        [['projects', 'p1'], true],
        [['projects', 'p1', 'data-home'], false],
      ],
    ],
  ] as const)('refreshes what the %s part shows', (part, expected) => {
    expect(keys({ type: 'project.changed', projectId: 'p1', parts: [part] })).toEqual(expected);
  });

  it('refreshes each query once when several parts change', () => {
    const all = keys({
      type: 'project.changed',
      projectId: 'p1',
      parts: ['meta', 'code', 'publish'],
    });
    expect(all.length).toBe(new Set(all.map((key) => JSON.stringify(key))).size);
    expect(all).toContainEqual([['projects', 'p1', 'code'], false]);
  });

  it('refreshes the banner and Connected apps', () => {
    expect(keys({ type: 'mcp.lease.updated', projectId: 'p1' })).toEqual([
      [['projects', 'p1', 'mcp-activity'], false],
    ]);
    expect(keys({ type: 'mcp.connection.updated', grantId: 'g1' })).toEqual([
      [['mcp-connections'], false],
    ]);
  });

  it('invalidates those queries when the event arrives', () => {
    const client = new QueryClient();
    const spy = vi.spyOn(client, 'invalidateQueries').mockResolvedValue();
    const wrapper = ({ children }: { children: ReactNode }) =>
      createElement(QueryClientProvider, { client }, children);
    const { unmount } = renderHook(() => useProjectSync(), { wrapper });
    emitServerEvent({ type: 'projects.changed' });
    expect(spy).toHaveBeenCalledWith({ queryKey: ['projects'], exact: true });
    expect(spy).toHaveBeenCalledWith({ queryKey: ['project-overview'] });
    spy.mockClear();
    emitServerEvent({ type: 'project.changed', projectId: 'p1', parts: ['code'] });
    expect(spy).toHaveBeenCalledWith({ queryKey: ['projects', 'p1', 'code'] });
    unmount();
    spy.mockClear();
    emitServerEvent({ type: 'projects.changed' });
    expect(spy).not.toHaveBeenCalled();
  });
});
