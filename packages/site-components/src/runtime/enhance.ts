// Progressive enhancement for published sites. Every feature also works without this script.

const FALLBACK_ERROR = 'Something went wrong. Please try again, or call us instead.';
const NETWORK_ERROR = "We couldn't send your message. Check your connection and try again.";
const TURNSTILE_SRC = 'https://challenges.cloudflare.com/turnstile/v0/api.js';
const DAY_KEYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];

interface ApiErrorBody {
  message?: string;
  details?: { fieldErrors?: Record<string, unknown> };
}

function readApiError(payload: unknown): ApiErrorBody | undefined {
  if (typeof payload !== 'object' || payload === null || !('error' in payload)) {
    return undefined;
  }
  const { error } = payload;
  return typeof error === 'object' && error !== null ? error : undefined;
}

function showStatus(form: HTMLFormElement, message: string, isError: boolean) {
  const status = form.querySelector<HTMLElement>('[data-form-status]');
  if (status) {
    status.textContent = message;
    status.classList.toggle('is-error', isError);
  }
}

/** Time trap: the server drops submissions sent faster than a person could type. */
function stampLoadTime(form: HTMLFormElement) {
  const field = form.querySelector<HTMLInputElement>('input[name="_t"]');
  if (field) {
    field.value = String(Date.now());
  }
}

function markInvalidFields(form: HTMLFormElement, error: ApiErrorBody | undefined) {
  for (const name of Object.keys(error?.details?.fieldErrors ?? {})) {
    if (/^[\w-]+$/.test(name)) {
      form.querySelector(`[name="${name}"]`)?.setAttribute('aria-invalid', 'true');
    }
  }
}

/** CLONE-IMPORT-PLAN LF2.2: a form in steps shows one at a time; Next checks the step's fields first. Without this
 * script it stays one long form. */
export function enhanceSteps(form: HTMLFormElement) {
  const steps = [...form.querySelectorAll<HTMLElement>('[data-form-step]')];
  const nav = form.querySelector<HTMLElement>('[data-form-steps-nav]');
  const back = nav?.querySelector<HTMLElement>('[data-step-back]');
  const next = nav?.querySelector<HTMLElement>('[data-step-next]');
  const submit = form.querySelector<HTMLElement>('button[type="submit"]');
  if (steps.length < 2 || !nav || !back || !next || !submit) {
    return;
  }
  let at = 0;
  const show = (index: number) => {
    at = index;
    steps.forEach((step, i) => {
      step.hidden = i !== index;
    });
    nav.hidden = false;
    back.hidden = index === 0;
    next.hidden = index === steps.length - 1;
    submit.hidden = !next.hidden;
  };
  next.addEventListener('click', () => {
    for (const field of steps[at]!.querySelectorAll<HTMLInputElement>('input,select,textarea')) {
      if (!field.reportValidity()) {
        return;
      }
    }
    show(at + 1);
  });
  back.addEventListener('click', () => show(at - 1));
  form.addEventListener('reset', () => show(0));
  show(0);
}

/** The form's answers as JSON; a checkbox group's ticked options become a list. */
function formBody(form: HTMLFormElement): Record<string, string | string[]> {
  const body: Record<string, string | string[]> = {};
  for (const [key, value] of new FormData(form)) {
    if (typeof value === 'string') {
      const previous = body[key];
      body[key] =
        previous === undefined
          ? value
          : [...(Array.isArray(previous) ? previous : [previous]), value];
    }
  }
  return body;
}

export function enhanceContactForm(form: HTMLFormElement, fetchImpl: typeof fetch = fetch) {
  enhanceSteps(form);
  // LF4.3: a form that posts to the owner's own address is a plain browser form post.
  if (form.hasAttribute('data-native')) {
    return;
  }
  stampLoadTime(form);
  let sending = false;

  async function submit() {
    const button = form.querySelector<HTMLButtonElement>('button[type="submit"]');
    // The button's own content comes back after sending, an icon included (a cloned 'Continue →', CN7.2).
    const content = button ? [...button.childNodes] : [];
    if (button) {
      button.disabled = true;
      button.textContent = 'Sending…';
    }
    for (const field of form.querySelectorAll('[aria-invalid]')) {
      field.removeAttribute('aria-invalid');
    }
    try {
      const response = await fetchImpl(form.action, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify(formBody(form)),
      });
      if (response.ok) {
        form.reset();
        stampLoadTime(form);
        showStatus(form, form.dataset.successMessage ?? 'Thanks!', false);
        return;
      }
      const error = readApiError(await response.json().catch(() => null));
      markInvalidFields(form, error);
      showStatus(form, error?.message ?? FALLBACK_ERROR, true);
    } catch {
      showStatus(form, NETWORK_ERROR, true);
    } finally {
      sending = false;
      if (button) {
        button.disabled = false;
        button.replaceChildren(...content);
      }
    }
  }

  form.addEventListener('submit', (event) => {
    event.preventDefault();
    if (!sending) {
      sending = true;
      void submit();
    }
  });
}

/** Click-to-load maps: nothing is requested from Google until the visitor asks. */
export function enhanceMaps(root: ParentNode = document) {
  for (const link of root.querySelectorAll<HTMLAnchorElement>('[data-map-load]')) {
    link.addEventListener('click', (event) => {
      const container = link.closest<HTMLElement>('[data-map-src]');
      const src = container?.dataset.mapSrc;
      if (!container || !src) {
        return;
      }
      event.preventDefault();
      const frame = document.createElement('iframe');
      frame.src = src;
      frame.title = 'Map';
      frame.loading = 'lazy';
      container.replaceChildren(frame);
    });
  }
}

export function highlightToday(root: ParentNode = document, now = new Date()) {
  for (const row of root.querySelectorAll(`tr[data-day="${DAY_KEYS[now.getDay()]}"]`)) {
    row.classList.add('is-today');
  }
}

export function refreshYear(root: ParentNode = document, now = new Date()) {
  for (const element of root.querySelectorAll('[data-current-year]')) {
    element.textContent = String(now.getFullYear());
  }
}

export function loadTurnstile(doc: Document = document) {
  if (!doc.querySelector('.cf-turnstile') || doc.querySelector(`script[src="${TURNSTILE_SRC}"]`)) {
    return;
  }
  const script = doc.createElement('script');
  script.src = TURNSTILE_SRC;
  script.async = true;
  script.defer = true;
  doc.head.append(script);
}

/** Stylesheets rendered with media="print" download without blocking the first paint; enable them once loaded. */
export function activateDeferredStyles(doc: Document = document) {
  for (const link of doc.querySelectorAll<HTMLLinkElement>('link[data-deferred-style]')) {
    const activate = () => {
      link.media = 'all';
    };
    if (link.sheet) {
      activate();
    } else {
      link.addEventListener('load', activate, { once: true });
    }
  }
}

/** EXPERIENCE-PLAN U5.2/U8.3: a page view or a tap on a call button. No cookies, nothing stored on the visitor's
 * device: the page, where the visit came from (the referrer's host only) and its campaign tags (ANALYTICS-SEO-PLAN
 * AS2.1). */
function beacon(kind: string, body: Record<string, string | number>) {
  try {
    const data = JSON.stringify(body);
    if (
      !navigator.sendBeacon?.(`/_forms/${kind}`, new Blob([data], { type: 'application/json' }))
    ) {
      void fetch(`/_forms/${kind}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: data,
        keepalive: true,
      }).catch(() => undefined);
    }
  } catch {
    // Counting is best-effort; the page never depends on it.
  }
}

/** The app runtime's page-change event (`kit/app-router.ts`, `APP_NAVIGATED_EVENT`). */
const APP_NAVIGATED_EVENT = 'orngpages:navigated';
const NO_COUNT_KEY = 'orngpages-no-count';

/** AS2.8: the owner's own visits ("View live site" adds `#no-count`, remembered on that device only). */
function ownerDevice(win: Window): boolean {
  try {
    if (win.location.hash === '#no-count') {
      win.localStorage.setItem(NO_COUNT_KEY, '1');
      win.history.replaceState(null, '', `${win.location.pathname}${win.location.search}`);
    }
    return win.localStorage.getItem(NO_COUNT_KEY) === '1';
  } catch {
    return false;
  }
}

/** AS2.5: an app route as its pattern (`/profile/:id`), so ids in addresses are never sent. */
export function routePattern(path: string, doc: Document = document): string {
  try {
    const config = doc.getElementById('orngpages-app-config')?.textContent;
    const pages = config
      ? (JSON.parse(config) as { manifest?: { pages?: { path: string }[] } }).manifest?.pages
      : undefined;
    const actual = path.split('/');
    for (const page of pages ?? []) {
      if (!page.path.includes(':')) {
        continue;
      }
      const expected = page.path.split('/');
      if (
        expected.length === actual.length &&
        expected.every((part, index) => part.startsWith(':') || part === actual[index])
      ) {
        return page.path;
      }
    }
  } catch {
    // Not an app page.
  }
  return path;
}

/** The first visit's details: the referrer's host (not its address) and campaign tags; ad click ids only as yes/no. */
export function visitDetails(win: Window = window): Record<string, string | number> {
  const details: Record<string, string | number> = {};
  try {
    const referrer = win.document.referrer ? new URL(win.document.referrer).hostname : '';
    if (referrer && referrer !== win.location.hostname) {
      details.ref = referrer;
    }
  } catch {
    // An unreadable referrer counts as none.
  }
  const params = new URLSearchParams(win.location.search);
  for (const [param, key] of [
    ['utm_source', 'us'],
    ['utm_medium', 'um'],
    ['utm_campaign', 'uc'],
  ] as const) {
    const value = params.get(param);
    if (value) {
      details[key] = value.slice(0, 200);
    }
  }
  if (params.has('gclid') || params.has('fbclid') || params.has('msclkid')) {
    details.ad = 1;
  }
  return details;
}

/**
 * AS2.1: counts the page once it's actually shown (not while the browser prerenders it), again when it comes back from
 * the back/forward cache, and on each app page change.
 */
export function countVisit(win: Window = window) {
  if (ownerDevice(win)) {
    return;
  }
  const doc = win.document;
  const notFound = doc.querySelector('meta[name="orngpages-status"][content="404"]') ? 1 : 0;
  let last = '';
  const send = (path: string, first: boolean) => {
    last = path;
    beacon('visit', {
      path: routePattern(path, doc),
      ...(first ? visitDetails(win) : {}),
      ...(notFound ? { nf: 1 } : {}),
    });
  };
  const start = () => send(win.location.pathname, true);
  const prerendering = (doc as Document & { prerendering?: boolean }).prerendering;
  if (prerendering) {
    doc.addEventListener('prerenderingchange', start, { once: true });
  } else if (doc.visibilityState === 'hidden') {
    // Opened in a background tab: counted when it's first looked at.
    const onVisible = () => {
      if (doc.visibilityState === 'visible') {
        doc.removeEventListener('visibilitychange', onVisible);
        start();
      }
    };
    doc.addEventListener('visibilitychange', onVisible);
  } else {
    start();
  }
  win.addEventListener('pageshow', (event) => {
    if (event.persisted) {
      send(win.location.pathname, false);
    }
  });
  win.addEventListener(APP_NAVIGATED_EVENT, (event) => {
    const path = (event as CustomEvent<{ path?: string }>).detail?.path;
    // The app announces its first page too, which was already counted.
    if (typeof path === 'string' && path !== last) {
      send(path, false);
    }
  });
}

/** U8.3: many customers never fill a form; a tap on a phone number is a lead too. */
export function trackTaps(doc: Document = document) {
  doc.addEventListener(
    'click',
    (event) => {
      const link = (event.target as Element | null)?.closest?.('a[href]');
      if ((link?.getAttribute('href') ?? '').startsWith('tel:')) {
        beacon('tap', { kind: 'call', path: location.pathname });
      }
    },
    true,
  );
}

/** A `<details>` that works as a dropdown menu: in the header, the kit's navbar menu, or marked `data-menu`. An FAQ's
 * `<details>` stays as the visitor left it. */
const MENU_SELECTOR = 'header details, details.navbar-menu, details[data-menu]';
const menuDocs = new WeakSet<Document>();

/** A menu opened with no script only closes on its own button. A tap outside it, a tap on one of its links (a link to
 * the same page leaves it open otherwise) or Escape closes it too. Once per document: the preview runs this on every
 * render. */
export function closeMenus(doc: Document = document) {
  if (menuDocs.has(doc)) {
    return;
  }
  menuDocs.add(doc);
  const close = (keep: Element | null) => {
    for (const menu of doc.querySelectorAll<HTMLDetailsElement>(MENU_SELECTOR)) {
      if (menu.open && menu !== keep) {
        menu.open = false;
      }
    }
  };
  doc.addEventListener('click', (event) => {
    const target = event.target as Element | null;
    const menu = target?.closest?.(MENU_SELECTOR) ?? null;
    close(menu && !target?.closest?.('a[href]') ? menu : null);
  });
  doc.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      close(null);
    }
  });
}

/** U8.2: "Closed today" / holiday hours. The owner sets it from the dashboard, so it's fetched live (no
 * republish), and the server stops returning it once it has expired. */
export async function showClosedNotice(doc: Document = document, fetchImpl: typeof fetch = fetch) {
  try {
    const response = await fetchImpl('/_forms/notice', { headers: { Accept: 'application/json' } });
    if (response.status !== 200) {
      return;
    }
    const notice = (await response.json()) as { message?: unknown };
    if (typeof notice.message !== 'string' || !notice.message) {
      return;
    }
    const banner = doc.createElement('div');
    banner.setAttribute('role', 'status');
    banner.dataset.closedNotice = '';
    banner.textContent = notice.message;
    Object.assign(banner.style, {
      background: '#111827',
      color: '#ffffff',
      textAlign: 'center',
      padding: '10px 16px',
      fontSize: '15px',
      fontWeight: '600',
      lineHeight: '1.4',
    });
    doc.body.prepend(banner);
  } catch {
    // No banner is the safe default.
  }
}

export function enhancePage(doc: Document = document) {
  activateDeferredStyles(doc);
  for (const form of doc.querySelectorAll<HTMLFormElement>('form[data-contact-form]')) {
    enhanceContactForm(form);
  }
  enhanceMaps(doc);
  highlightToday(doc);
  refreshYear(doc);
  loadTurnstile(doc);
  trackTaps(doc);
  closeMenus(doc);
  countVisit();
  void showClosedNotice(doc);
}
