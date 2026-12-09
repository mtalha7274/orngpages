import type { ErrorEvent } from '@sentry/react';
import { describe, expect, it } from 'vitest';
import { redactText, redactUrl, scrubBreadcrumb, scrubEvent } from './sentry-scrub';

describe('redaction helpers', () => {
  it('masks emails and phone numbers', () => {
    expect(redactText('Lead jane.doe+pool@example.co.uk called (555) 010-7788')).toBe(
      'Lead [email] called [phone]',
    );
  });

  it('drops query strings from URLs', () => {
    expect(redactUrl('/projects/p1/contacts?q=Jane')).toBe('/projects/p1/contacts?[redacted]');
    expect(redactUrl('/projects/p1')).toBe('/projects/p1');
  });
});

describe('scrubEvent', () => {
  it('removes request bodies, user details and PII in messages', () => {
    const input: ErrorEvent = {
      type: undefined,
      message: 'Failed for owner@example.com',
      user: { id: 'user-1', email: 'owner@example.com', ip_address: '1.2.3.4' },
      request: {
        url: 'https://app.example/api/v1/projects?q=Jane',
        data: { message: 'secret' },
        cookies: { a: 'b' },
      },
      exception: { values: [{ type: 'Error', value: 'Bad phone +1 555 010 7788' }] },
      breadcrumbs: [
        { category: 'console', message: 'lead payload' },
        {
          category: 'fetch',
          data: { url: '/api/v1/contacts?q=Jane', method: 'GET', status_code: 200, body: 'x' },
        },
      ],
    };
    const event = scrubEvent(input);

    expect(event.user).toEqual({ id: 'user-1' });
    expect(event.request).toEqual({ url: 'https://app.example/api/v1/projects?[redacted]' });
    expect(event.message).toBe('Failed for [email]');
    expect(event.exception?.values?.[0]?.value).toBe('Bad phone [phone]');
    expect(event.breadcrumbs).toEqual([
      {
        category: 'fetch',
        data: { url: '/api/v1/contacts?[redacted]', method: 'GET', status_code: 200 },
      },
    ]);
  });
});

describe('scrubBreadcrumb', () => {
  it('drops console breadcrumbs entirely', () => {
    expect(scrubBreadcrumb({ category: 'console', message: 'anything' })).toBeNull();
  });
});
