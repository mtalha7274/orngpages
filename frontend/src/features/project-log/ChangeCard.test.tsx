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

const note = {
  id: 'e2',
  author: 'APP',
  kind: 'PROGRESS',
  text: 'The data model is saved.\n\nNow the bidding screens.',
  clientName: 'Codex',
  createdAt: AT,
  data: {},
} as unknown as LogEntryDto;

function renderCard(working: boolean, entries: LogEntryDto[] = [entry], details = true) {
  renderWithProviders(
    <ChangeCard
      projectId="p1"
      entries={entries}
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
  if (details) fireEvent.click(screen.getByRole('button', { name: 'See more' }));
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

describe("the change card's latest note while its app works (2026-12-15)", () => {
  // An inline shimmer around Markdown's paragraphs left their text transparent: a blank gap the note's height.
  it('shines the note as a block around its paragraphs, so its text shows', () => {
    renderCard(true, [entry, note], false);
    const paragraph = screen.getByText('The data model is saved.');
    const shimmer = paragraph.closest('.bg-clip-text');
    expect(shimmer?.tagName).toBe('DIV');
    expect(shimmer?.textContent).toContain('Now the bidding screens.');
  });
});
