import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { useAuthStore } from '@/features/auth/auth-store';
import { buildProject, seedPage, testSession } from '@/test/fixtures';
import { getMockDb } from '@/test/msw/db';
import { renderApp } from '@/test/render-app';

function seedProject(overrides: Parameters<typeof buildProject>[0] = {}) {
  const project = buildProject(overrides);
  getMockDb().projects.push(project);
  seedPage(project);
  return project;
}

/** Scoped to the top bar: a chip can also render its own "Undo" (F7.3.4), so an unscoped query is ambiguous. */
function topBarUndoButton() {
  return within(screen.getByRole('banner')).getByRole('button', { name: 'Undo' });
}

async function sendMessage(text: string) {
  // fireEvent rather than userEvent.type: jsdom reports scrollHeight 0 for every element, and the composer's
  // auto-grow effect (correctly, for real browsers) reads it, which trips userEvent's own visibility heuristics.
  // Found asynchronously: the composer appears once the project's chats have loaded (A8.1.5).
  const composer = await screen.findByPlaceholderText('Describe a change…');
  fireEvent.change(composer, { target: { value: text } });
  fireEvent.keyDown(composer, { key: 'Enter' });
}

/** The mock backend animates its scripted reply over ~3s; give async queries room for that. */
const REPLY_TIMEOUT = { timeout: 15000 };

describe('builder chat (mock backend)', () => {
  it('makes an edit, shows the step row, and Undo reverts it', async () => {
    useAuthStore.getState().setSession(testSession);
    seedProject();
    renderApp('/projects/project-1');

    await screen.findByText('Crystal Clear Pools', undefined, REPLY_TIMEOUT);
    // Nothing to undo yet.
    expect(topBarUndoButton()).toBeDisabled();

    await sendMessage('Make the headline bigger');

    await screen.findByText(/Done! I've updated your site/, undefined, REPLY_TIMEOUT);
    await waitFor(() => expect(topBarUndoButton()).toBeEnabled(), REPLY_TIMEOUT);
    // The step row says what changed in plain words, with its own Undo (A8.3.3).
    const row = screen.getByText('Updated your site').parentElement!;

    fireEvent.click(within(row).getByRole('button', { name: 'Undo' }));
    await within(row).findByRole('button', { name: 'Redo' }, REPLY_TIMEOUT);
  }, 20_000);

  it('asks a clarifying question for vague feedback, without changing the page', async () => {
    useAuthStore.getState().setSession(testSession);
    seedProject();
    renderApp('/projects/project-1');
    await screen.findByText('Crystal Clear Pools', undefined, REPLY_TIMEOUT);

    await sendMessage("I don't like this, change it");

    // PLAN-MODE-PLAN PM3: the question takes the message field's place once the turn has settled.
    await screen.findByRole('button', { name: 'The colors' }, REPLY_TIMEOUT);
    expect(screen.getByText('What should be different?')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'The layout' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Skip' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Send' })).not.toBeInTheDocument();
    // A clarifying question never touches the page, so there is still nothing to undo.
    expect(topBarUndoButton()).toBeDisabled();
  }, 20_000);

  it('answers a clarifying question by tapping an option', async () => {
    useAuthStore.getState().setSession(testSession);
    seedProject();
    renderApp('/projects/project-1');
    await screen.findByText('Crystal Clear Pools', undefined, REPLY_TIMEOUT);

    await sendMessage("I don't like this, change it");
    // The dock only shows once the turn has settled (one turn at a time, F7.1.9).
    await screen.findByRole('button', { name: 'The colors' }, REPLY_TIMEOUT);

    fireEvent.click(screen.getByRole('button', { name: 'The colors' }));

    // The answer is sent as the next message, and the dock gives the message field back.
    await waitFor(
      () => expect(screen.queryByRole('button', { name: 'Skip' })).not.toBeInTheDocument(),
      REPLY_TIMEOUT,
    );
    await screen.findByText('The colors', undefined, REPLY_TIMEOUT);
    // Let the turn this answer started settle before the test tears the app down, so its request can't land
    // (via the mock's synchronous persistence) against a later test's freshly reset mock database.
    await screen.findByRole('button', { name: 'Send' }, REPLY_TIMEOUT);
  }, 20_000);
});
