import { fireEvent, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { testSession } from '@/test/fixtures';
import { renderWithProviders } from '@/test/render';
import { instructionText, SendNowPopup } from './SendNowPopup';

describe('"Send now" on a queued message (YOUR-AI-PLAN YA4)', () => {
  it('gives the line to paste, naming the project', () => {
    expect(instructionText('Pool Pros')).toBe(
      'Check my OrngPages messages for "Pool Pros" and do what I asked.',
    );
  });

  it('says the message is queued, and how to send it now: copy, then paste into the app', () => {
    const onOpenChange = vi.fn<(open: boolean) => void>();
    renderWithProviders(
      <SendNowPopup open onOpenChange={onOpenChange} projectName="Pool Pros" app="Codex" />,
      { session: testSession },
    );
    const dialog = screen.getByRole('dialog', { name: 'Send it to Codex now' });
    expect(dialog).toHaveTextContent('Your message is queued: Codex reads it the next time');
    expect(screen.getByText('Copy this line')).toBeInTheDocument();
    expect(screen.getByText(instructionText('Pool Pros'))).toBeInTheDocument();
    expect(screen.getByText('Paste it into Codex and send it.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Copy the line' })).toHaveFocus();
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it('with the app at work, says it reads it in its next step; "your AI" with several apps', () => {
    const { unmount } = renderWithProviders(
      <SendNowPopup open onOpenChange={() => undefined} projectName="X" app="Codex" working />,
      { session: testSession },
    );
    expect(screen.getByRole('dialog')).toHaveTextContent(
      'Codex is working on your site and reads your message in its next step.',
    );
    unmount();
    renderWithProviders(
      <SendNowPopup open onOpenChange={() => undefined} projectName="X" app={null} />,
      { session: testSession },
    );
    expect(screen.getByRole('dialog', { name: 'Send it to your AI now' })).toBeInTheDocument();
  });
});
