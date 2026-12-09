import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { ConfirmDialog } from './ConfirmDialog';

function renderConfirm(onConfirm: () => Promise<void>) {
  const onOpenChange = vi.fn<(open: boolean) => void>();
  render(
    <ConfirmDialog
      open
      onOpenChange={onOpenChange}
      title="Take your site offline?"
      confirmLabel="Take offline"
      destructive
      onConfirm={onConfirm}
    />,
  );
  return { onOpenChange, user: userEvent.setup() };
}

describe('ConfirmDialog', () => {
  it('closes once an async confirmation succeeds', async () => {
    const onConfirm = vi.fn<() => Promise<void>>(() => Promise.resolve());
    const { onOpenChange, user } = renderConfirm(onConfirm);

    await user.click(screen.getByRole('button', { name: 'Take offline' }));

    expect(onConfirm).toHaveBeenCalledOnce();
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
  });

  it('stays open so the owner can retry when confirmation fails', async () => {
    const { onOpenChange, user } = renderConfirm(() => Promise.reject(new Error('offline')));

    await user.click(screen.getByRole('button', { name: 'Take offline' }));

    await waitFor(() => expect(screen.getByRole('button', { name: 'Take offline' })).toBeEnabled());
    expect(onOpenChange).not.toHaveBeenCalled();
  });
});
