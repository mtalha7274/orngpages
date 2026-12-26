import type { SectionRef } from '@repo/shared/agent';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router';
import { describe, expect, it, vi } from 'vitest';
import { useNetworkStore } from '@/lib/network-status';
import { useModelTierStore } from '@/features/agent/model-tier';
import { renderWithProviders } from '@/test/render';
import { Composer, type ComposerSubmit } from './Composer';

function renderComposer(overrides: Partial<React.ComponentProps<typeof Composer>> = {}) {
  const onSubmit = vi.fn<(input: ComposerSubmit) => void>();
  const onStop = vi.fn<() => void>();
  const onValueChange = vi.fn<(value: string) => void>();
  const props: React.ComponentProps<typeof Composer> = {
    working: false,
    budgetExceededUntil: null,
    sectionRefs: [],
    onRemoveSectionRef: vi.fn<(ref: SectionRef) => void>(),
    onSubmit,
    onStop,
    value: '',
    onValueChange,
    ...overrides,
  };
  // Under a project's route, like the builder: attached images upload to that project.
  const result = renderWithProviders(
    <Routes>
      <Route path="/projects/:projectId" element={<Composer {...props} />} />
    </Routes>,
    { route: '/projects/project-1' },
  );
  return { ...result, onSubmit, onStop, onValueChange };
}

describe('Composer', () => {
  it('sends on Enter and clears the draft', async () => {
    const { onSubmit, onValueChange } = renderComposer({ value: 'Make it punchier' });
    const textarea = screen.getByPlaceholderText('Describe a change…');

    fireEvent.keyDown(textarea, { key: 'Enter' });

    expect(onSubmit).toHaveBeenCalledWith({
      text: 'Make it punchier',
      attachments: [],
      sectionRefs: [],
      files: [],
      textFiles: [],
    });
    expect(onValueChange).toHaveBeenCalledWith('');
  });

  it('makes one preview of a picked image, and frees it with the image', () => {
    const create = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:preview');
    const revoke = vi.spyOn(URL, 'revokeObjectURL').mockReturnValue();
    const { container } = renderComposer();
    const pick = (name: string) =>
      fireEvent.change(container.querySelector<HTMLInputElement>('input[type="file"]')!, {
        target: { files: [new File(['x'], name, { type: 'image/png' })] },
      });
    pick('pool.png');
    // Draws the field again.
    pick('garden.png');
    expect(create).toHaveBeenCalledTimes(2);
    expect(revoke).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Remove pool.png' }));
    expect(create).toHaveBeenCalledTimes(2);
    expect(revoke).toHaveBeenCalledTimes(1);
    create.mockRestore();
    revoke.mockRestore();
  });

  it('adds a newline on Shift+Enter instead of sending', () => {
    const { onSubmit } = renderComposer({ value: 'line one' });
    const textarea = screen.getByPlaceholderText('Describe a change…');

    fireEvent.keyDown(textarea, { key: 'Enter', shiftKey: true });

    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('does not send while an IME composition is in progress', () => {
    const { onSubmit } = renderComposer({ value: 'こんにちは' });
    const textarea = screen.getByPlaceholderText('Describe a change…');

    fireEvent.keyDown(textarea, { key: 'Enter', isComposing: true });

    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('does not send an empty or whitespace-only draft', () => {
    const { onSubmit } = renderComposer({ value: '   ' });
    fireEvent.keyDown(screen.getByPlaceholderText('Describe a change…'), {
      key: 'Enter',
    });
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('shows Stop next to Send while the AI works, and still sends (steering, A8.4.1)', () => {
    const { onSubmit } = renderComposer({ working: true, value: 'also add my phone number' });
    expect(screen.getByRole('button', { name: 'Stop' })).toBeInTheDocument();
    fireEvent.keyDown(screen.getByPlaceholderText('Add while AI works…'), {
      key: 'Enter',
    });
    expect(onSubmit).toHaveBeenCalledOnce();
  });

  it('calls onStop when Stop is clicked', async () => {
    const { onStop } = renderComposer({ working: true });
    await userEvent.click(screen.getByRole('button', { name: 'Stop' }));
    expect(onStop).toHaveBeenCalledOnce();
  });

  it('disables the composer and explains why while offline', () => {
    useNetworkStore.setState({ browserOnline: false });
    renderComposer();
    expect(screen.getByText(/You're offline/)).toBeInTheDocument();
    expect(screen.getByPlaceholderText('Describe a change…')).toBeDisabled();
    useNetworkStore.setState({ browserOnline: true });
  });

  it('shows a character counter only once the draft is long', () => {
    const short = renderComposer({ value: 'hi' });
    expect(short.queryByText(/\/4000/)).not.toBeInTheDocument();
    short.unmount();

    renderComposer({ value: 'a'.repeat(3600) });
    expect(screen.getByText('3600/4000')).toBeInTheDocument();
  });

  it('ignores files beyond the 4-attachment limit', async () => {
    const { container } = renderComposer();
    const input = container.querySelector('[data-testid="image-input"]') as HTMLInputElement;
    const files = Array.from(
      { length: 5 },
      (_, index) => new File(['x'], `photo-${index}.png`, { type: 'image/png' }),
    );

    fireEvent.change(input, { target: { files } });

    // Only 4 thumbnails are accepted; the 5th is silently dropped (F7.5.3).
    expect(document.querySelectorAll('img[alt=""]')).toHaveLength(4);
    // The uploads settle before the test ends: on a slow machine they otherwise finish after teardown.
    await waitFor(() => expect(screen.queryAllByRole('progressbar')).toHaveLength(0), {
      timeout: 10_000,
    });
  });

  it('rejects a file of the wrong type with a message instead of adding it', () => {
    const { container } = renderComposer();
    const input = container.querySelector('[data-testid="image-input"]') as HTMLInputElement;
    const file = new File(['x'], 'notes.pdf', { type: 'application/pdf' });

    fireEvent.change(input, { target: { files: [file] } });

    expect(document.querySelectorAll('img[alt=""]')).toHaveLength(0);
  });

  it('locked: the field is disabled and a lock with the reason takes the place of Send', () => {
    const { onSubmit } = renderComposer({
      value: 'Hi',
      textOnly: true,
      locked: 'Connect your AI agent first',
    });
    const textarea = screen.getByPlaceholderText('Describe a change…');
    expect(textarea).toHaveAttribute('readonly');
    expect(textarea).not.toBeDisabled();
    expect(screen.queryByRole('button', { name: 'Send' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Add images or files' })).not.toBeInTheDocument();
    // Not the daily-limit note: being locked has its own reason, on the lock.
    expect(screen.queryByText(/ready again/)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Connect your AI agent first' })).toHaveAttribute(
      'aria-disabled',
      'true',
    );
    fireEvent.keyDown(textarea, { key: 'Enter' });
    expect(onSubmit).not.toHaveBeenCalled();
  });
});

/** AI-SETTINGS-PLAN AM2: Fast by default; Capable stays picked for the next messages. */
describe('the model picker', () => {
  it('starts on Fast and keeps Capable once picked', async () => {
    localStorage.removeItem('orngpages.modelTier');
    useModelTierStore.setState({ tier: 'fast' });
    const user = userEvent.setup();
    renderComposer();
    await user.click(screen.getByRole('button', { name: 'Model: Fast' }));
    expect(await screen.findByRole('menuitemradio', { name: /Fast \(default\)/ })).toBeChecked();
    await user.click(screen.getByRole('menuitemradio', { name: /Capable/ }));
    expect(useModelTierStore.getState().tier).toBe('capable');
    expect(localStorage.getItem('orngpages.modelTier')).toBe('capable');
    expect(await screen.findByRole('button', { name: 'Model: Capable' })).toBeInTheDocument();
    useModelTierStore.getState().setTier('fast');
  });
});
