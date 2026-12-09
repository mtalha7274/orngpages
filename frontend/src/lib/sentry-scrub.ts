import type { Breadcrumb, ErrorEvent } from '@sentry/react';

const EMAIL_PATTERN = /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g;
const PHONE_PATTERN = /\+?\(?\d[\d\s().-]{7,}\d/g;

/** Masks emails and phone numbers (lead and owner PII) in free text. */
export function redactText(text: string): string {
  return text.replace(EMAIL_PATTERN, '[email]').replace(PHONE_PATTERN, '[phone]');
}

/** Drops query strings, which can carry search terms like a lead's name. */
export function redactUrl(url: string): string {
  const queryStart = url.indexOf('?');
  return queryStart === -1 ? url : `${url.slice(0, queryStart)}?[redacted]`;
}

export function scrubBreadcrumb(breadcrumb: Breadcrumb): Breadcrumb | null {
  // Console output can include whole payloads (lead messages, chat text).
  if (breadcrumb.category === 'console') {
    return null;
  }

  const scrubbed: Breadcrumb = { ...breadcrumb };
  if (scrubbed.message) {
    scrubbed.message = redactText(scrubbed.message);
  }
  if (scrubbed.data) {
    const safeData: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(scrubbed.data)) {
      if (typeof value === 'number' || typeof value === 'boolean') {
        safeData[key] = value;
      } else if (typeof value === 'string' && ['url', 'from', 'to', 'method'].includes(key)) {
        safeData[key] = key === 'method' ? value : redactUrl(value);
      }
    }
    scrubbed.data = safeData;
  }
  return scrubbed;
}

export function scrubEvent(event: ErrorEvent): ErrorEvent {
  if (event.user) {
    event.user = event.user.id === undefined ? undefined : { id: event.user.id };
  }
  if (event.request) {
    delete event.request.data;
    delete event.request.cookies;
    delete event.request.query_string;
    if (event.request.url) {
      event.request.url = redactUrl(event.request.url);
    }
  }
  if (event.message) {
    event.message = redactText(event.message);
  }
  for (const exception of event.exception?.values ?? []) {
    if (exception.value) {
      exception.value = redactText(exception.value);
    }
  }
  if (event.breadcrumbs) {
    event.breadcrumbs = event.breadcrumbs
      .map(scrubBreadcrumb)
      .filter((breadcrumb): breadcrumb is Breadcrumb => breadcrumb !== null);
  }
  return event;
}
