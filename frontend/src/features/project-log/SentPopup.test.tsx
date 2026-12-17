import { fireEvent, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { testSession } from '@/test/fixtures';
import { renderWithProviders } from '@/test/render';
import {
  instructionText,
  SentPopup,
  sentPopupOff,
  setSentPopupOff,
  skipSentPopup,
} from './SentPopup';

beforeEach(() => localStorage.clear());

describe('the popup after sending (YOUR-AI-PLAN YA4)', () => {
  it('gives the line to paste, naming the project', () => {
    expect(instructionText('Pool Pros')).toBe(
      'Check my OrngPages messages for "Pool Pros" and do what I asked.',
    );
  });

  it('is skipped with no AI connected and once turned off; with the AI at work it still shows', () => {
    expect(skipSentPopup({ connected: true, off: false })).toBe(false);
    expect(skipSentPopup({ connected: false, off: false })).toBe(true);
    expect(skipSentPopup({ connected: true, off: true })).toBe(true);
  });

  it('names the app, offers Copy, and remembers "Don\'t show this again" for this account', () => {
    const onOpenChange = vi.fn<(open: boolean) => void>();
    renderWithProviders(
      <SentPopup
        open
        onOpenChange={onOpenChange}
        userId="u1"
        projectName="Pool Pros"
        app="Claude"
      />,
      { session: testSession },
    );
    expect(screen.getByRole('dialog', { name: 'Message sent' })).toBeInTheDocument();
    expect(screen.getByText('Wait for it')).toBeInTheDocument();
    expect(
      screen.getByText('Claude reads it the next time it works on your site.'),
    ).toBeInTheDocument();
    expect(screen.getByText('Paste this into Claude:')).toBeInTheDocument();
    expect(screen.getByText(instructionText('Pool Pros'))).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Copy' })).toHaveFocus();
    fireEvent.click(screen.getByRole('checkbox', { name: "Don't show this again" }));
    expect(sentPopupOff('u1')).toBe(true);
    expect(sentPopupOff('u2')).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it('says "your AI" with several apps, and turns back on from the menu', () => {
    setSentPopupOff('u1', true);
    renderWithProviders(
      <SentPopup open onOpenChange={() => undefined} userId="u1" projectName="X" app={null} />,
      { session: testSession },
    );
    expect(screen.getByRole('dialog', { name: 'Message sent' })).toBeInTheDocument();
    expect(screen.getByRole('checkbox', { name: "Don't show this again" })).toBeChecked();
    setSentPopupOff('u1', false);
    expect(sentPopupOff('u1')).toBe(false);
  });

  it('with the AI at work, says it picks the message up in its next step, and focuses Done', () => {
    renderWithProviders(
      <SentPopup
        open
        onOpenChange={() => undefined}
        userId="u3"
        projectName="X"
        app="Codex"
        working
      />,
      { session: testSession },
    );
    expect(screen.getByText('Codex is working on your site now.')).toBeInTheDocument();
    expect(screen.getByText('Codex reads it in its next step.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Done' })).toHaveFocus();
  });
});
