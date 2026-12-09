import type { Section } from '@repo/shared';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  buildFixtureSection,
  DEMO_PAGE_SECTIONS,
  FIXTURE_ASSETS,
  FIXTURE_SETTINGS,
} from '../fixtures';
import { SiteRenderer } from '../SiteRenderer';
import { TEST_THEME } from '../test/render-site';
import {
  activateDeferredStyles,
  closeMenus,
  enhanceContactForm,
  enhanceMaps,
  highlightToday,
  loadTurnstile,
  refreshYear,
} from './enhance';

function mount(
  sections: readonly Section[] = [buildFixtureSection('contact-form', 'simple', 'typical')],
  turnstileSiteKey?: string,
) {
  document.body.innerHTML = renderToStaticMarkup(
    <SiteRenderer
      theme={TEST_THEME}
      siteSettings={FIXTURE_SETTINGS}
      assets={FIXTURE_ASSETS}
      sections={sections}
      mode="static"
      year={2026}
      turnstileSiteKey={turnstileSiteKey}
    />,
  );
}

function fillAndSubmit() {
  const form = document.querySelector('form')!;
  (form.elements.namedItem('name') as HTMLInputElement).value = 'Jane Doe';
  (form.elements.namedItem('email') as HTMLInputElement).value = 'jane@example.com';
  (form.elements.namedItem('message') as HTMLTextAreaElement).value = 'Green pool help!';
  form.dispatchEvent(new Event('submit', { cancelable: true }));
  return form;
}

const status = () => document.querySelector('[data-form-status]')!;
const submitButton = () => document.querySelector<HTMLButtonElement>('button[type="submit"]')!;

afterEach(() => {
  document.body.innerHTML = '';
  document.head.innerHTML = '';
});

describe('contact form enhancement', () => {
  it('stamps the load time and posts the form as JSON, then confirms and resets', async () => {
    mount();
    const fetchMock = vi.fn<typeof fetch>(() =>
      Promise.resolve(new Response(null, { status: 201 })),
    );
    enhanceContactForm(document.querySelector('form')!, fetchMock);

    fillAndSubmit();

    await vi.waitFor(() => expect(status()).toHaveTextContent("Thanks! We'll be in touch soon."));
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url instanceof Request ? url.url : url.toString()).toMatch(/\/_forms\/contact$/);
    expect(JSON.parse(init?.body as string)).toMatchObject({
      formKey: 'quote',
      name: 'Jane Doe',
      email: 'jane@example.com',
      company: '',
      _t: expect.stringMatching(/^\d+$/),
    });
    expect(submitButton()).toBeEnabled();
    expect(submitButton()).toHaveTextContent('Send message');
    expect((document.querySelector('input[name="name"]') as HTMLInputElement).value).toBe('');
  });

  it('shows validation errors and marks the invalid fields', async () => {
    mount();
    const body = {
      error: {
        code: 'VALIDATION_FAILED',
        message: 'Please check your email address.',
        details: { fieldErrors: { email: ['Invalid'] } },
      },
    };
    enhanceContactForm(document.querySelector('form')!, () =>
      Promise.resolve(Response.json(body, { status: 422 })),
    );

    fillAndSubmit();

    await vi.waitFor(() => expect(status()).toHaveTextContent('Please check your email address.'));
    expect(status()).toHaveClass('is-error');
    expect(document.querySelector('input[name="email"]')).toHaveAttribute('aria-invalid', 'true');
  });

  it('explains network failures', async () => {
    mount();
    enhanceContactForm(document.querySelector('form')!, () =>
      Promise.reject(new TypeError('offline')),
    );

    fillAndSubmit();

    await vi.waitFor(() => expect(status()).toHaveTextContent("We couldn't send your message."));
  });

  it('ignores extra submits while one is in flight', async () => {
    mount();
    let respond: ((response: Response) => void) | undefined;
    const fetchMock = vi.fn<typeof fetch>(
      () =>
        new Promise<Response>((resolve) => {
          respond = resolve;
        }),
    );
    enhanceContactForm(document.querySelector('form')!, fetchMock);

    const form = fillAndSubmit();
    expect(submitButton()).toBeDisabled();
    expect(submitButton()).toHaveTextContent('Sending…');
    form.dispatchEvent(new Event('submit', { cancelable: true }));
    expect(fetchMock).toHaveBeenCalledTimes(1);

    respond?.(new Response(null, { status: 201 }));
    await vi.waitFor(() => expect(submitButton()).toBeEnabled());
  });
});

describe('page touches', () => {
  it('closes an open header menu on a tap outside, on one of its links, or on Escape, never an FAQ answer', () => {
    document.body.innerHTML =
      '<header><details open><summary>Menu</summary><nav><a href="#contact">Say hello</a></nav></details></header>' +
      '<p id="outside">Text</p><details id="faq" open><summary>Question</summary>Answer</details>';
    closeMenus(document);
    closeMenus(document);
    const menu = document.querySelector('header details') as HTMLDetailsElement;
    const faq = document.querySelector('#faq') as HTMLDetailsElement;

    document.querySelector('nav')!.click();
    expect(menu.open).toBe(true);

    document.querySelector<HTMLElement>('#outside')!.click();
    expect(menu.open).toBe(false);
    expect(faq.open).toBe(true);

    menu.open = true;
    document.querySelector('a')!.click();
    expect(menu.open).toBe(false);

    menu.open = true;
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    expect(menu.open).toBe(false);
  });

  it('enables deferred font stylesheets once they load', () => {
    document.head.innerHTML =
      '<link rel="stylesheet" href="https://fonts.example/css" media="print" data-deferred-style="">';
    activateDeferredStyles(document);
    const link = document.querySelector('link')!;
    expect(link.media).toBe('print');

    link.dispatchEvent(new Event('load'));

    expect(link.media).toBe('all');
  });

  it("highlights today's hours and refreshes the year", () => {
    mount(DEMO_PAGE_SECTIONS);
    const saturday = new Date('2027-01-02T10:00:00');
    highlightToday(document, saturday);
    refreshYear(document, saturday);

    expect(document.querySelector('tr[data-day="sat"]')).toHaveClass('is-today');
    expect(document.querySelectorAll('tr.is-today')).toHaveLength(1);
    expect(document.querySelector('[data-current-year]')).toHaveTextContent('2027');
  });

  it('loads the map only when asked', () => {
    mount(DEMO_PAGE_SECTIONS);
    enhanceMaps(document);
    expect(document.querySelector('iframe')).toBeNull();

    document.querySelector<HTMLAnchorElement>('[data-map-load]')!.click();

    expect(document.querySelector('iframe')).toHaveAttribute(
      'src',
      expect.stringContaining('output=embed'),
    );
  });

  it('loads Turnstile once, only when a widget is on the page', () => {
    mount();
    loadTurnstile(document);
    expect(document.querySelectorAll('script')).toHaveLength(0);

    mount([buildFixtureSection('contact-form', 'simple', 'typical')], 'site-key');
    loadTurnstile(document);
    loadTurnstile(document);
    expect(document.head.querySelectorAll('script[src*="turnstile"]')).toHaveLength(1);
  });
});
