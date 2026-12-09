import { normalizeFormOrigin } from '@repo/shared';
import type { Request, Response } from 'express';
import { describe, expect, it, vi } from 'vitest';
import type { ProjectEntity } from '../database/entities';
import { FormMessagesService, OUTSIDE_ALERTS_PER_HOUR } from '../site-host/form-messages.service';
import { FormSubmissionService } from '../site-host/form-submission.service';
import { isPlatformOrigin, returnUrl, thanksUrl } from './form-origin';
import { FormsApiController } from './forms-api.controller';
import { HeadFormsService } from './head-forms.service';
import { OUTSIDE_POSTS_PER_DAY, OutsideFormsService } from './outside-forms.service';

/** CODE-EXPORT-PLAN CE8.4: lead forms posted from an exported copy. */

const PROJECT_ID = '0b6d6a0e-2f1c-4c3a-9a51-6a1e2f3b4c5d';
const ORIGIN = 'https://www.example.com';
const FORM_HTML =
  '<form method="post" action="https://api.test/api/v1/forms/x" data-contact-form="" data-success-message="Thanks">' +
  '<input type="hidden" name="formKey" value="contact"/><input name="name"/><input name="email"/>' +
  '<textarea name="message" required=""></textarea></form>';

class FakeRedis {
  store = new Map<string, string>();
  async get(key: string) {
    return this.store.get(key) ?? null;
  }
  async set(key: string, value: string, ...args: unknown[]) {
    if (args.includes('NX') && this.store.has(key)) return null;
    this.store.set(key, value);
    return 'OK';
  }
  async incr(key: string) {
    const next = Number(this.store.get(key) ?? 0) + 1;
    this.store.set(key, String(next));
    return next;
  }
  async expire() {
    return 1;
  }
  async del(key: string) {
    this.store.delete(key);
    return 1;
  }
}

function project(overrides: Partial<ProjectEntity> = {}): ProjectEntity {
  return {
    id: PROJECT_ID,
    userId: 'user-1',
    name: 'Maple',
    status: 'UNPUBLISHED',
    unpublishReason: 'OWNER',
    safetyStatus: 'clear',
    deletedAt: null,
    codeVersionId: 'v1',
    activeDeploymentId: null,
    formOrigins: [ORIGIN],
    siteSettings: {},
    ...overrides,
  } as unknown as ProjectEntity;
}

function response() {
  const res = {
    statusCode: 200,
    location: null as string | null,
    body: null as unknown,
    status(code: number) {
      res.statusCode = code;
      return res;
    },
    json(body: unknown) {
      res.body = body;
      return res;
    },
    type() {
      return res;
    },
    send(body: unknown) {
      res.body = body;
      return res;
    },
    redirect(code: number, url: string) {
      res.statusCode = code;
      res.location = url;
    },
  };
  return res;
}

function setup(options: { project?: ProjectEntity; canPublish?: boolean } = {}) {
  const redis = new FakeRedis();
  const row = options.project ?? project();
  const ingest = vi.fn<(...args: unknown[]) => Promise<object>>(async () => ({
    contactId: 'c1',
    returning: false,
    spam: false,
  }));
  const deliver = vi.fn<() => Promise<undefined>>(async () => undefined);
  const forms = new FormSubmissionService(
    { deliver, normalizePhone: () => null } as unknown as FormMessagesService,
    { ingest } as never,
    { isAllowed: async () => true } as never,
    { action: async () => undefined } as never,
  );
  const buildCurrent = vi.fn<() => Promise<object>>(async () => ({
    ok: true,
    pages: { '/contact': FORM_HTML },
  }));
  const head = new HeadFormsService(
    { buildCurrent } as never,
    { findOne: async () => null } as never,
    redis as never,
  );
  const config = {
    get: (group: string) =>
      group === 'core'
        ? { ROOT_DOMAIN: 'orng.site', APP_URL: 'https://orngpages.com' }
        : group === 'admin'
          ? { ADMIN_URL: 'https://admin.orngpages.com' }
          : { ASSISTANT_APP_URL: 'https://bot.orngpages.com' },
  };
  const notify = vi.fn<(...args: unknown[]) => Promise<object>>(async () => ({}));
  const outside = new OutsideFormsService(
    {
      canPublish: async () => ({ allowed: options.canPublish ?? true, graceEndsAt: null }),
    } as never,
    { create: notify } as never,
    config as never,
    { findOne: async () => ({ id: 'user-1', suspendedAt: null }) } as never,
    redis as never,
  );
  const controller = new FormsApiController(
    { findOne: async () => row } as never,
    forms,
    head,
    outside,
  );
  const post = async (body: Record<string, string>, origin: string | undefined = ORIGIN) => {
    const res = response();
    const req = {
      headers: {
        'content-type': 'application/x-www-form-urlencoded',
        ...(origin ? { origin } : {}),
      },
      ip: '203.0.113.9',
      socket: {},
    } as unknown as Request;
    await controller.submit(PROJECT_ID, req, res as unknown as Response, body);
    return res;
  };
  return { post, ingest, deliver, notify, buildCurrent, redis };
}

const lead = { formKey: 'contact', name: 'Ann', email: 'ann@example.org', message: 'Hello' };

describe('normalizeFormOrigin', () => {
  it.each([
    ['HTTPS://WWW.Example.COM/', 'https://www.example.com'],
    ['https://www.example.com:443', 'https://www.example.com'],
    ['www.example.com/contact?x=1', 'https://www.example.com'],
    ['https://bücher.de', 'https://xn--bcher-kva.de'],
    ['https://example.com.', 'https://example.com'],
    ['https://example.com:8443', 'https://example.com:8443'],
    ['http://localhost:5173', 'http://localhost:5173'],
    ['http://127.0.0.1:4173/', 'http://127.0.0.1:4173'],
  ])('%s → %s', (raw, expected) => {
    expect(normalizeFormOrigin(raw)).toEqual({ ok: true, origin: expected });
  });

  it.each([
    'http://www.example.com',
    'https://*.example.com',
    'ftp://example.com',
    'https://user:pw@example.com',
    'https://203.0.113.9',
    'example',
    '',
  ])('refuses %s', (raw) => {
    expect(normalizeFormOrigin(raw).ok).toBe(false);
  });

  it('refuses our own hosts but not localhost', () => {
    const ours = ['orng.site', 'orngpages.com'];
    expect(isPlatformOrigin('https://maple.orng.site', ours)).toBe(true);
    expect(isPlatformOrigin('https://orngpages.com', ours)).toBe(true);
    expect(isPlatformOrigin('https://notorngpages.com', ours)).toBe(false);
    expect(isPlatformOrigin('http://localhost:5173', ['localhost'])).toBe(false);
  });
});

describe('return and thank-you targets', () => {
  it('follows a path or a same-origin URL only', () => {
    expect(returnUrl(ORIGIN, '/contact?form_error=X#top')).toBe(`${ORIGIN}/contact`);
    expect(returnUrl(ORIGIN, `${ORIGIN}/about`)).toBe(`${ORIGIN}/about`);
    expect(returnUrl(ORIGIN, 'https://evil.test/phish')).toBe(`${ORIGIN}/`);
    expect(returnUrl(ORIGIN, '//evil.test/phish')).toBe(`${ORIGIN}/`);
    expect(returnUrl(ORIGIN, '/\t/evil.test')).toBe(`${ORIGIN}/`);
    expect(returnUrl(ORIGIN, 'javascript:alert(1)')).toBe(`${ORIGIN}/`);
    expect(returnUrl(ORIGIN, undefined)).toBe(`${ORIGIN}/`);
  });

  it('keeps a sub-path base and drops a bad one', () => {
    expect(thanksUrl(ORIGIN, '/repo')).toBe(`${ORIGIN}/repo/thank-you`);
    expect(thanksUrl(ORIGIN, '/../x')).toBe(`${ORIGIN}/thank-you`);
    expect(thanksUrl(ORIGIN, '//evil.test')).toBe(`${ORIGIN}/thank-you`);
  });
});

describe('POST /api/v1/forms/:projectId', () => {
  it('takes a post from an allowed origin while unpublished, with form keys from the head build', async () => {
    const { post, ingest, buildCurrent } = setup();
    const res = await post({ ...lead, _return: '/contact' });
    expect(res.statusCode).toBe(303);
    expect(res.location).toBe(`${ORIGIN}/thank-you`);
    expect(buildCurrent).toHaveBeenCalledOnce();
    expect(ingest).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ formKey: 'contact', origin: ORIGIN }),
    );
    // The head's forms are cached under the code version: the next post doesn't build again.
    await post(lead);
    expect(buildCurrent).toHaveBeenCalledOnce();
  });

  it('refuses another origin with a plain page and no redirect', async () => {
    const { post, ingest } = setup();
    const res = await post({ ...lead, _return: 'https://evil.test/' }, 'https://evil.test');
    expect(res.statusCode).toBe(403);
    expect(res.location).toBeNull();
    expect(ingest).not.toHaveBeenCalled();
  });

  it('matches the origin after normalising it', async () => {
    const { post, ingest } = setup();
    await post(lead, 'HTTPS://WWW.EXAMPLE.COM:443');
    expect(ingest).toHaveBeenCalledOnce();
  });

  it("doesn't follow a _return on another origin", async () => {
    const { post } = setup();
    const res = await post({ ...lead, formKey: 'gone', _return: 'https://evil.test/x' });
    expect(res.location).toBe(`${ORIGIN}/?form_error=UNKNOWN_FORM`);
  });

  it('sends errors back to the page with form_error', async () => {
    const { post } = setup();
    const res = await post({ ...lead, formKey: 'gone', _return: '/contact' });
    expect(res.location).toBe(`${ORIGIN}/contact?form_error=UNKNOWN_FORM`);
  });

  it('refuses without a live slot and tells the owner once a day', async () => {
    const { post, ingest, notify } = setup({ canPublish: false });
    const first = await post({ ...lead, _return: '/contact' });
    await post({ ...lead, _return: '/contact' });
    expect(first.location).toBe(`${ORIGIN}/contact?form_error=LIVE_LIMIT`);
    expect(ingest).not.toHaveBeenCalled();
    expect(notify).toHaveBeenCalledOnce();
    expect(notify).toHaveBeenCalledWith('user-1', PROJECT_ID, 'FORM_REFUSED', {
      origin: ORIGIN,
      host: 'www.example.com',
      reason: 'LIVE_LIMIT',
    });
  });

  it('refuses a deleted or suspended project', async () => {
    const deleted = setup({ project: project({ deletedAt: new Date() }) });
    expect((await deleted.post(lead)).location).toContain('form_error=SITE_DELETED');
    const blocked = setup({ project: project({ safetyStatus: 'blocked' }) });
    expect((await blocked.post(lead)).location).toContain('form_error=SITE_SUSPENDED');
  });

  it('caps outside posts per project per day', async () => {
    const { post, ingest, redis } = setup();
    const today = new Date().toISOString().slice(0, 10);
    redis.store.set(`form-outside:day:${PROJECT_ID}:${today}`, String(OUTSIDE_POSTS_PER_DAY));
    const res = await post({ ...lead, _return: '/contact' });
    expect(res.location).toBe(`${ORIGIN}/contact?form_error=RATE_LIMITED`);
    expect(ingest).not.toHaveBeenCalled();
  });

  it('still drops a filled honeypot quietly', async () => {
    const { post, ingest } = setup();
    const res = await post({ ...lead, company: 'Bots Inc' });
    expect(res.location).toBe(`${ORIGIN}/thank-you`);
    expect(ingest).not.toHaveBeenCalled();
  });
});

describe('phone alerts from outside sites', () => {
  it(`groups them into one summary past ${OUTSIDE_ALERTS_PER_HOUR} an hour`, async () => {
    const add = vi.fn<(...args: unknown[]) => Promise<object>>(async () => ({}));
    let id = 0;
    const messages = new FormMessagesService(
      {
        create: (row: object) => row,
        save: async (row: object) => ({ ...row, id: `n${++id}` }),
      } as never,
      { add } as never,
      { publish: async () => undefined } as never,
      new FakeRedis() as never,
    );
    const owner = project();
    for (let i = 0; i < OUTSIDE_ALERTS_PER_HOUR + 3; i++) {
      // eslint-disable-next-line no-await-in-loop
      await messages.deliver(owner, {
        formKey: 'contact',
        name: 'Ann',
        email: null,
        phone: null,
        message: null,
        origin: ORIGIN,
      });
    }
    const jobs = (add.mock.calls as unknown as [string, unknown, { jobId: string }][]).filter(
      ([name]) => name !== 'send-notification-email',
    );
    const single = jobs.filter(([name]) => name === 'send-message-alert');
    const summaries = new Set(
      jobs
        .filter(([name]) => name === 'send-message-alert-summary')
        .map(([, , opts]) => opts.jobId),
    );
    expect(single).toHaveLength(OUTSIDE_ALERTS_PER_HOUR);
    // Three grouped posts, one summary job id (BullMQ keeps one job per id).
    expect(summaries.size).toBe(1);
  });
});
