import { act, render, renderHook } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppAccess, AppRequestError, appRequest, useAction, useMutation } from './app-client';
import { KitContext, type KitContextValue } from './context';

/** WRITE CHECK (2026-11-11): a refused save carries the server's words; the builder's preview shows them. */

const REFUSAL = 'Suggested by must be the id of one of the members';

function answer(status: number, body: unknown, statusText = '') {
  const text = typeof body === 'string' ? body : JSON.stringify(body);
  return vi.fn<() => Promise<Response>>(async () => new Response(text, { status, statusText }));
}

const kitValue = (mode: KitContextValue['mode']) =>
  ({
    mode,
    path: '/books',
    manifest: { version: 1, pages: [] },
    year: 2026,
    formEndpoint: '/_api/v1/forms',
  }) as unknown as KitContextValue;
const PREVIEW = kitValue('preview');
const LIVE = kitValue('static');

function PreviewKit({ children }: { children: ReactNode }) {
  return <KitContext.Provider value={PREVIEW}>{children}</KitContext.Provider>;
}
function LiveKit({ children }: { children: ReactNode }) {
  return <KitContext.Provider value={LIVE}>{children}</KitContext.Provider>;
}
const wrapper = (mode: KitContextValue['mode']) => (mode === 'preview' ? PreviewKit : LiveKit);

const toast = () => document.getElementById('orngpages-save-toast');

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'requestAnimationFrame'] });
});

afterEach(() => {
  vi.runOnlyPendingTimers();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  toast()?.remove();
});

describe('appRequest', () => {
  it("throws the server's message, status and code on a refusal", async () => {
    vi.stubGlobal('fetch', answer(400, { error: { code: 'BAD_REQUEST', message: REFUSAL } }));
    const error = await appRequest('collections/books', {}).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(AppRequestError);
    expect(error).toMatchObject({ message: REFUSAL, status: 400, code: 'BAD_REQUEST' });
  });

  it('says the status when the answer is not JSON, never a guess', async () => {
    vi.stubGlobal('fetch', answer(502, '<html>Bad gateway</html>', 'Bad Gateway'));
    await expect(appRequest('collections/books', {})).rejects.toThrow(
      'The server answered 502 (Bad Gateway).',
    );
  });
});

describe('useMutation and useAction errors', () => {
  it("expose the server's message, and the preview shows it in a small note", async () => {
    vi.stubGlobal('fetch', answer(400, { error: { code: 'BAD_REQUEST', message: REFUSAL } }));
    const { result } = renderHook(() => useMutation('books'), { wrapper: wrapper('preview') });
    let thrown: unknown;
    await act(async () => {
      thrown = await result.current.create({ title: 'Dune' }).catch((caught: unknown) => caught);
    });
    expect((thrown as Error).message).toBe(REFUSAL);
    expect(result.current.error).toBe(REFUSAL);
    expect(toast()).toHaveTextContent(`Couldn't save: ${REFUSAL}.`);
    expect(toast()).toHaveAttribute('data-orngpages-preview-only');
    act(() => {
      vi.advanceTimersByTime(6300);
    });
    expect(toast()).toBeNull();
  });

  it('never shows the note on a live site', async () => {
    vi.stubGlobal(
      'fetch',
      answer(403, { error: { code: 'FORBIDDEN', message: 'Action not available' } }),
    );
    const { result } = renderHook(() => useAction('vote'), { wrapper: wrapper('static') });
    await act(async () => {
      await result.current.run({ bookId: 'x' }).catch(() => undefined);
    });
    expect(result.current.error).toBe('Action not available');
    expect(toast()).toBeNull();
  });

  it('shows an action refused in the preview too', async () => {
    vi.stubGlobal(
      'fetch',
      answer(403, { error: { code: 'FORBIDDEN', message: 'Action not available' } }),
    );
    const { result } = renderHook(() => useAction('vote'), { wrapper: wrapper('preview') });
    await act(async () => {
      await result.current.run({ bookId: 'x' }).catch(() => undefined);
    });
    expect(toast()).toHaveTextContent("Couldn't save: Action not available.");
  });
});

describe('AppAccess', () => {
  it('asks who is signed in only on a page that needs it (EB1.5)', async () => {
    const fetch = answer(200, { user: null });
    vi.stubGlobal('fetch', fetch);
    const view = render(
      <LiveKit>
        <AppAccess access="public">
          <p>Open to all</p>
        </AppAccess>
      </LiveKit>,
    );
    await act(async () => {});
    expect(view.getByText('Open to all')).toBeInTheDocument();
    expect(fetch).not.toHaveBeenCalled();
    view.unmount();

    render(
      <LiveKit>
        <AppAccess access="signed-in">
          <p>Members only</p>
        </AppAccess>
      </LiveKit>,
    );
    await act(async () => {});
    expect(fetch).toHaveBeenCalledWith(
      expect.stringContaining('/_api/v1/auth/me'),
      expect.anything(),
    );
  });
});
