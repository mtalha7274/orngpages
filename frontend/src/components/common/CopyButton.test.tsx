import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { CopyButton } from './CopyButton';

describe('CopyButton', () => {
  it('copies the value and confirms', async () => {
    Object.defineProperty(window, 'isSecureContext', { value: true, configurable: true });
    const user = userEvent.setup(); // installs a clipboard stub on navigator.clipboard
    render(<CopyButton value="www CNAME sites.lvh.me" label="Copy record" />);

    await user.click(screen.getByRole('button', { name: 'Copy record' }));

    expect(await screen.findByRole('button', { name: 'Copied' })).toBeInTheDocument();
    await expect(navigator.clipboard.readText()).resolves.toBe('www CNAME sites.lvh.me');
  });

  it('icon only: the copy icon turns into a tick, then back', async () => {
    Object.defineProperty(window, 'isSecureContext', { value: true, configurable: true });
    const user = userEvent.setup();
    render(<CopyButton value="https://example.com/mcp" label="Copy address" iconOnly />);
    const [copyIcon, tick] = Array.from(
      screen.getByRole('button', { name: 'Copy address' }).querySelectorAll('svg'),
    );
    expect(tick).toHaveClass('opacity-0');

    await user.click(screen.getByRole('button', { name: 'Copy address' }));

    expect(await screen.findByRole('button', { name: 'Copied' })).toBeInTheDocument();
    expect(copyIcon).toHaveClass('opacity-0');
    expect(tick).toHaveClass('opacity-100');
    await expect(navigator.clipboard.readText()).resolves.toBe('https://example.com/mcp');
  });
});
