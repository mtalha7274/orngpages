import { fireEvent, screen, waitFor } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import { ViewToggle } from '@/features/builder/ViewToggle';
import { apiUrl, buildProject } from '@/test/fixtures';
import { server } from '@/test/msw/server';
import { createTestQueryClient, renderWithProviders } from '@/test/render';
import { TerminalPanel } from './TerminalPanel';

const idle = { state: 'idle', at: null, message: null, paths: [], diagnostics: [] };

function setup(status: { running: boolean; status: unknown } = { running: true, status: idle }) {
  const project = buildProject({ terminal: true });
  let opened = 0;
  server.use(
    http.post(apiUrl(`/projects/${project.id}/terminal`), () => {
      opened += 1;
      return HttpResponse.json({
        url: `/api/v1/projects/${project.id}/terminal/open?ticket=t${opened}`,
        folder: `/home/owner/orngpages-projects/${project.id}`,
        status: idle,
      });
    }),
    http.get(apiUrl(`/projects/${project.id}/terminal`), () =>
      HttpResponse.json({ folder: `/home/owner/orngpages-projects/${project.id}`, ...status }),
    ),
    http.delete(
      apiUrl(`/projects/${project.id}/terminal`),
      () => new HttpResponse(null, { status: 204 }),
    ),
  );
  const queryClient = createTestQueryClient();
  renderWithProviders(<TerminalPanel project={project} />, { queryClient });
  return { project, opened: () => opened };
}

describe('TerminalPanel (OS5)', () => {
  it('opens the terminal in a frame from its one-time link, with the folder shown', async () => {
    const { project } = setup();
    const frame = await screen.findByTitle(`Terminal for ${project.name}`);
    expect(frame.getAttribute('src')).toBe(
      `/api/v1/projects/${project.id}/terminal/open?ticket=t1`,
    );
    expect(screen.getByText(`/home/owner/orngpages-projects/${project.id}`)).toBeInTheDocument();
  });

  it('shows a refused save and its problems', async () => {
    setup({
      running: true,
      status: {
        state: 'refused',
        at: '2026-12-10T09:00:00.000Z',
        message: 'Not saved: The site did not build.',
        paths: ['src/sections/Hero.tsx'],
        diagnostics: [
          { file: 'src/sections/Hero.tsx', line: 3, column: 1, message: 'Unexpected token' },
        ],
      },
    });
    expect(await screen.findByText('Not saved: The site did not build.')).toBeInTheDocument();
    expect(screen.getByText(/src\/sections\/Hero.tsx:3: Unexpected token/)).toBeInTheDocument();
  });

  it('says when the terminal stopped by itself, and opens it again', async () => {
    const { opened } = setup({ running: false, status: null });
    expect(await screen.findByText('The terminal is stopped')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Open the terminal' }));
    await waitFor(() => expect(opened()).toBe(2));
  });
});

describe('ViewToggle (OS5)', () => {
  it('offers the Terminal only where the install has it', () => {
    const { rerender } = renderWithProviders(<ViewToggle projectId="p1" view="preview" />);
    expect(screen.queryByRole('link', { name: /Terminal/ })).not.toBeInTheDocument();
    rerender(<ViewToggle projectId="p1" view="preview" showTerminal />);
    expect(screen.getByRole('link', { name: /Terminal/ })).toBeInTheDocument();
  });
});
