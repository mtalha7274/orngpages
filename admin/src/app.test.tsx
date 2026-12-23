import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { EDITION } from '@edition';
import { CORE_PAGES, coreAnswers, coreEmpty } from '@/test/answers';
import { describePages, failure, openAdmin, serve } from '@/test/harness';

describePages(CORE_PAGES, coreAnswers, coreEmpty);

it('tests every page in the menu', () => {
  const menu = Object.values(EDITION.nav).flatMap((nav) => nav.main.concat(nav.more));
  const tested = new Set(CORE_PAGES.map((page) => page.path));
  expect(menu.map((item) => item.to).filter((path) => !tested.has(path))).toEqual([]);
});

describe('the sign-in', () => {
  it('says the sign-in in front of the admin expired, and keeps the page', async () => {
    serve(coreAnswers);
    const queryClient = await openAdmin({ path: '/runs' });
    expect(screen.queryByRole('alert')).toBeNull();

    serve(coreAnswers, { '/me': 'access-ended' });
    await act(() => queryClient.refetchQueries({ queryKey: ['me'] }));
    expect(screen.getByRole('alert').textContent).toContain('Your sign-in expired.');
    expect(screen.getByRole('button', { name: 'Reload' })).toBeTruthy();
    expect(screen.getByText('owner@example.com')).toBeTruthy();
  });

  it('says so when it had expired before the page opened', async () => {
    serve(coreAnswers, { '/me': 'access-ended' });
    await openAdmin({ path: '/runs' });
    expect(screen.getByRole('alert').textContent).toContain('Your sign-in expired.');
  });

  it('is checked again when a tab left open is looked at', async () => {
    serve(coreAnswers);
    const queryClient = await openAdmin({ path: '/runs' });
    serve(coreAnswers, { '/me': 'access-ended' });
    await act(async () => {
      await queryClient.invalidateQueries({ queryKey: ['me'], refetchType: 'none' });
      window.dispatchEvent(new Event('visibilitychange'));
    });
    expect(await screen.findByText('Your sign-in expired.')).toBeTruthy();
  });

  it('does not call a lost connection an expired sign-in', async () => {
    serve(coreAnswers, { '/runs': 'offline' });
    await openAdmin({ path: '/runs' });
    expect(screen.getByText(/Couldn’t reach the server/)).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('stays signed in when signing out failed', async () => {
    serve({ ...coreAnswers, '/logout': {} }, { '/logout': 'error' });
    await openAdmin({ path: '/runs' });
    fireEvent.click(screen.getAllByRole('button', { name: 'Sign out' })[0]!);
    expect(await screen.findByText(failure('/logout'))).toBeTruthy();
    expect(screen.queryByLabelText(/password/i)).toBeNull();
  });
});

it('says so when an export fails', async () => {
  serve(coreAnswers);
  await openAdmin({ path: '/runs' });
  serve(coreAnswers, { '/runs': 'error' });
  fireEvent.click(screen.getByRole('button', { name: 'Export CSV' }));
  expect(await screen.findByText(failure('/runs'))).toBeTruthy();
  await waitFor(() => expect(screen.getByRole('button', { name: 'Export CSV' })).toBeTruthy());
  expect(screen.getByText('owner@example.com')).toBeTruthy();
});
