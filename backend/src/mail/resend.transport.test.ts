import { describe, expect, it, vi } from 'vitest';
import { type ResendEmails, ResendTransport } from './resend.transport';

const message = {
  to: 'owner@example.com',
  subject: 'Verify your email',
  html: '<p>hi</p>',
  text: 'hi',
};
const unreachable = {
  data: null,
  error: {
    name: 'application_error',
    statusCode: null,
    message: 'Unable to fetch data. The request could not be resolved.',
  },
  headers: null,
};
const sent = { data: { id: 'email-1' }, error: null, headers: null };

function transport(results: unknown[]) {
  const send = vi.fn<(payload: unknown) => Promise<unknown>>();
  for (const result of results) send.mockResolvedValueOnce(result);
  const sleep = vi.fn<(ms: number) => Promise<void>>().mockResolvedValue(undefined);
  const mail = new ResendTransport('re_test', 'OrngPages <hello@example.com>', {
    emails: { send } as unknown as ResendEmails,
    sleep,
  });
  return { mail, send, sleep };
}

describe('ResendTransport', () => {
  it('tries again when the request never reached Resend (a failed lookup), then sends', async () => {
    const { mail, send, sleep } = transport([unreachable, unreachable, sent]);
    await mail.send(message);
    expect(send).toHaveBeenCalledTimes(3);
    expect(sleep).toHaveBeenNthCalledWith(1, 400);
    expect(sleep).toHaveBeenNthCalledWith(2, 1_200);
  });

  it('gives up after three retries when Resend stays unreachable', async () => {
    const { mail, send } = transport([unreachable, unreachable, unreachable, unreachable]);
    await expect(mail.send(message)).rejects.toThrow(/could not be resolved/);
    expect(send).toHaveBeenCalledTimes(4);
  });

  it('never retries an answer from Resend, so a message is never sent twice', async () => {
    const refused = {
      data: null,
      error: { name: 'validation_error', statusCode: 422, message: 'Invalid `to` field.' },
      headers: null,
    };
    const { mail, send, sleep } = transport([refused]);
    await expect(mail.send(message)).rejects.toThrow(/Invalid `to` field/);
    expect(send).toHaveBeenCalledTimes(1);
    expect(sleep).not.toHaveBeenCalled();
  });
});
