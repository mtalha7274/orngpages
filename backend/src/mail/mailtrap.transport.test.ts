import { afterEach, describe, expect, it, vi } from 'vitest';
import { MailtrapTransport } from './mailtrap.transport';

describe('MailtrapTransport', () => {
  afterEach(() => vi.unstubAllGlobals());

  it("sends Mailtrap's JSON with the token, sender name, reply-to and headers", async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValue(new Response('{"success":true}', { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    await new MailtrapTransport('tok_123', 'OrngPages <hello@notify.example.com>').send({
      to: 'owner@example.com',
      from: 'OrngPages <hello@updates.example.com>',
      replyTo: 'hello@example.com',
      subject: 'Hi',
      html: '<p>Hi</p>',
      text: 'Hi',
      headers: { 'List-Unsubscribe': '<https://example.com/u>' },
    });
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://send.api.mailtrap.io/api/send');
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer tok_123');
    expect(JSON.parse(init.body as string)).toMatchObject({
      from: { name: 'OrngPages', email: 'hello@updates.example.com' },
      to: [{ email: 'owner@example.com' }],
      reply_to: { email: 'hello@example.com' },
      subject: 'Hi',
      headers: { 'List-Unsubscribe': '<https://example.com/u>' },
    });
  });

  it('throws on an error answer, so the sweep frees the message for the next run', async () => {
    vi.stubGlobal(
      'fetch',
      vi
        .fn<typeof fetch>()
        .mockResolvedValue(new Response('{"errors":["Unauthorized"]}', { status: 401 })),
    );
    await expect(
      new MailtrapTransport('bad', 'hello@example.com').send({
        to: 'a@b.c',
        subject: 's',
        html: '',
        text: '',
      }),
    ).rejects.toThrow(/401/);
  });
});
