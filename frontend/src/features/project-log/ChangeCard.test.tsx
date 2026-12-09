import type { LogEntryDto } from '@repo/shared/mcp';
import { fireEvent, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { renderWithProviders } from '@/test/render';
import { ChangeCard } from './ChangeCard';

const AT = '2026-12-08T10:00:00.000Z';
const entry = {
  id: 'e1',
  author: 'APP',
  kind: 'ACTIVITY',
  text: '',
  clientName: 'Codex',
  createdAt: AT,
  data: {
    lastAt: AT,
    steps: [
      { tool: 'create_project', label: 'Created the project', at: AT },
      { tool: 'run_check', label: 'Checked', at: AT },
    ],
  },
} as unknown as LogEntryDto;

const noop = () => Promise.resolve();

function renderCard(working: boolean) {
  renderWithProviders(
    <ChangeCard
      projectId="p1"
      entries={[entry]}
      latest
      working={working}
      undone={new Set()}
      onUndoCard={noop}
      onRedoCard={noop}
      onUndoOne={noop}
      onRedoOne={noop}
      undoing={false}
    />,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Details' }));
}

const shines = (text: string) => screen.getByText(text).closest('.bg-clip-text') !== null;

describe('the change card while its app works (2026-12-08)', () => {
  it('shines the newest detail line along with the main text', () => {
    renderCard(true);
    expect(shines('Checked the site for errors')).toBe(true);
    expect(shines('Created the project')).toBe(false);
  });

  it('shines nothing once the work is done', () => {
    renderCard(false);
    expect(shines('Checked the site for errors')).toBe(false);
  });
});
