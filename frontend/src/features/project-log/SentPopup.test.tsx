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

  it('is skipped with no AI connected, with one at work now, and once turned off', () => {
    expect(skipSentPopup({ connected: true, working: false, off: false })).toBe(false);
    expect(skipSentPopup({ connected: false, working: false, off: false })).toBe(true);
    expect(skipSentPopup({ connected: true, working: true, off: false })).toBe(true);
    expect(skipSentPopup({ connected: true, working: false, off: true })).toBe(true);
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
    expect(
      screen.getByRole('dialog', { name: 'Tell Claude to read your message' }),
    ).toBeInTheDocument();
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
    expect(
      screen.getByRole('dialog', { name: 'Tell your AI to read your message' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('checkbox', { name: "Don't show this again" })).toBeChecked();
    setSentPopupOff('u1', false);
    expect(sentPopupOff('u1')).toBe(false);
  });
});
