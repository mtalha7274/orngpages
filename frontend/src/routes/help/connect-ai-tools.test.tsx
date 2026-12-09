import { MCP_HOSTS } from '@repo/shared/mcp';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { renderWithProviders } from '@/test/render';
import { Component } from './connect-ai-tools';

describe('the connect help page (MCP-FIRST-PLAN MF3.1, MF9.3)', () => {
  it('lists every app from hosts.ts and shows one app’s steps at a time, ChatGPT first', async () => {
    renderWithProviders(<Component />);
    for (const host of MCP_HOSTS) {
      expect(screen.getByRole('tab', { name: host.name })).toBeInTheDocument();
    }
    expect(screen.getByRole('tab', { name: 'ChatGPT' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByText('Every ChatGPT plan, Free included.')).toBeInTheDocument();
    const address = `${window.location.origin}/mcp`;
    expect(screen.getAllByText(address).length).toBeGreaterThan(1);

    await userEvent.click(screen.getByRole('tab', { name: 'Claude Code' }));
    expect(
      screen.getByText(`claude mcp add --transport http orngpages-dev ${address}`),
    ).toBeInTheDocument();
    expect(screen.queryByText('Every ChatGPT plan, Free included.')).toBeNull();
  });

  it('says it plainly: no tool names, no em dashes', () => {
    renderWithProviders(<Component />);
    const text = document.body.textContent ?? '';
    expect(text).not.toMatch(/edit_file|run_check|ask_builder|—/);
  });
});
