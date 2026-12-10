import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { buildProject } from '@/test/fixtures';
import { KeptTerminal } from './KeptTerminal';

let mounts = 0;
vi.mock('./TerminalPanel', async () => {
  const { useEffect } = await import('react');
  return {
    TerminalPanel: () => {
      useEffect(() => {
        mounts += 1;
      }, []);
      return <div data-testid="terminal">terminal</div>;
    },
  };
});

describe('KeptTerminal (OS5)', () => {
  it('mounts on first show and stays mounted, hidden, while another view shows', async () => {
    const project = buildProject();
    const { rerender, container } = render(<KeptTerminal project={project} visible={false} />);
    expect(container).toBeEmptyDOMElement();

    rerender(<KeptTerminal project={project} visible />);
    expect(await screen.findByTestId('terminal')).toBeVisible();
    expect(mounts).toBe(1);

    // Switched to the preview: hidden, not unmounted, so its connection (and what runs in it) carries on.
    rerender(<KeptTerminal project={project} visible={false} />);
    expect(screen.getByTestId('terminal').parentElement).toHaveClass('hidden');
    rerender(<KeptTerminal project={project} visible />);
    expect(screen.getByTestId('terminal').parentElement).not.toHaveClass('hidden');
    expect(mounts).toBe(1);
  });
});
