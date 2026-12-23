import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { App, router } from '@/app';

/** What the API answers, by path under `/api/v1/admin` (no query). */
export type Answers = Record<string, unknown>;

/** How one path misbehaves: an error from the API, no connection, or Cloudflare Access' redirect to its sign-in. */
export type Trouble = 'error' | 'offline' | 'access-ended';

export interface PageCase {
  path: string;
  /** Buttons to press, in order, for what a page loads only when asked. */
  press?: string[];
}

/** The words a failing path answers with: a page must show them. */
export const failure = (path: string) => `No luck with ${path}`;

/** The API, faked: `trouble` makes chosen paths fail. Returns the paths asked for so far. */
export function serve(answers: Answers, trouble: Record<string, Trouble> = {}) {
  const asked = new Set<string>();
  const unknown = new Set<string>();
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string) => {
      const path = new URL(input, 'http://admin.test').pathname.replace(/^\/api\/v1\/admin/, '');
      asked.add(path);
      const what = trouble[path];
      if (what === 'offline') throw new TypeError('Failed to fetch');
      if (what === 'access-ended') return { type: 'opaqueredirect', ok: false, status: 0 };
      if (what === 'error') return Response.json({ message: failure(path) }, { status: 500 });
      if (!(path in answers)) {
        unknown.add(path);
        return Response.json({ message: `No answer for ${path}` }, { status: 404 });
      }
      return Response.json(answers[path]);
    }),
  );
  return { asked, unknown };
}

/** The whole admin, open at `path`, as `main.tsx` renders it but without retries. */
export async function openAdmin({ path, press = [] }: PageCase) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } },
  });
  await act(() => router.navigate(path));
  render(
    <QueryClientProvider client={queryClient}>
      <App />
    </QueryClientProvider>,
  );
  const settled = () =>
    waitFor(() => {
      expect(queryClient.isFetching()).toBe(0);
      expect(document.querySelector('main, form, [role=alert]')).not.toBeNull();
    });
  await settled();
  for (const name of press) {
    // One after the other, as a person would.
    // eslint-disable-next-line no-await-in-loop
    fireEvent.click(await screen.findByRole('button', { name, hidden: true }));
    // eslint-disable-next-line no-await-in-loop
    await settled();
  }
  return queryClient;
}

const text = () => document.body.textContent ?? '';

/**
 * For every page: it opens with data and without, and when any one of its requests fails, the page says so. A page
 * that shows a failure as "nothing here" fails its test, also for a request added later.
 */
export function describePages(pages: PageCase[], full: Answers, empty: Answers) {
  describe.each(pages)('$path', (page) => {
    it.each([
      ['with data', full],
      ['with nothing yet', { ...full, ...empty }],
    ])('opens %s', async (_name, answers) => {
      const { unknown } = serve(answers);
      await openAdmin(page);
      expect([...unknown]).toEqual([]);
      expect(text()).not.toMatch(/Unexpected Application Error|No answer for|\bNaN\b|undefined/);
      expect(document.querySelector('main')?.textContent).not.toBe('');
    });

    it('says so when a request fails', async () => {
      const first = serve(full);
      await openAdmin(page);
      const paths = [...first.asked].filter((path) => path !== '/me' && path !== '/meta');
      expect(paths.length).toBeGreaterThan(0);
      const silent: string[] = [];
      for (const path of paths) {
        document.body.replaceChildren();
        serve(full, { [path]: 'error' });
        // A page's main request failing leaves nothing to press.
        // eslint-disable-next-line no-await-in-loop
        await openAdmin(page).catch(() => undefined);
        if (!text().includes(failure(path))) silent.push(path);
      }
      expect(silent, 'failures this page hides').toEqual([]);
    });
  });
}
