import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router';
import { describe, expect, it } from 'vitest';
import { emitServerEvent } from '@/lib/events/event-bus';
import { opensCreatedProject, useOpenCreatedProject } from './use-open-created-project';

function Where() {
  useOpenCreatedProject();
  return <p data-testid="where">{useLocation().pathname}</p>;
}

function renderAt(path: string) {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="*" element={<Where />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

const created = {
  type: 'mcp.project.created',
  projectId: 'p-new',
  name: 'Book Club',
  clientName: 'Claude Code',
} as const;

describe('a project the AI made opens by itself (MCP-FIRST-PLAN MF3.8)', () => {
  it('only where the owner builds or picks a project', () => {
    expect(opensCreatedProject('/projects')).toBe(true);
    expect(opensCreatedProject('/projects/p1')).toBe(true);
    expect(opensCreatedProject('/projects/p1/settings')).toBe(true);
    expect(opensCreatedProject('/billing')).toBe(false);
    expect(opensCreatedProject('/onboarding/new')).toBe(false);
    expect(opensCreatedProject('/onboarding/connect')).toBe(true);
  });

  it('moves an open builder to the new project', () => {
    renderAt('/projects/p-old');
    act(() => emitServerEvent(created));
    expect(screen.getByTestId('where')).toHaveTextContent('/projects/p-new');
  });

  it('stays put elsewhere', () => {
    renderAt('/account');
    act(() => emitServerEvent(created));
    expect(screen.getByTestId('where')).toHaveTextContent('/account');
  });
});
