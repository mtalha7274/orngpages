import { describe, expect, it } from 'vitest';
import type { MailMessage } from './mail-transport';
import { ConfiguredResendTransport } from './mail.module';

const message: MailMessage = {
  to: 'visitor@x.test',
  subject: 'Sign in',
  html: '<p>Hi</p>',
  text: 'Hi',
};

function make(env: { SINGLE_OWNER: string }) {
  const added: { name: string; data: unknown }[] = [];
  const queue = { add: async (name: string, data: unknown) => void added.push({ name, data }) };
  // A stub: the test setup registers the hosted keys, which make the mail ones required.
  const groups: Record<string, unknown> = {
    mail: {},
    core: { SINGLE_OWNER: env.SINGLE_OWNER === 'true' },
    redis: { REDIS_URL: 'redis://localhost:6379' },
  };
  const config = { get: (group: string) => groups[group] } as never;
  return { transport: new ConfiguredResendTransport(config, queue as never), added };
}

describe('the mail transport without keys (OPEN-SOURCE-PLAN OS2.2.3)', () => {
  it('hands the message to the worker on a single-owner install', async () => {
    const { transport, added } = make({ SINGLE_OWNER: 'true' });
    await transport.send(message);
    expect(added).toEqual([{ name: 'send-mail', data: { ...message, handedOff: true } }]);
  });

  it('skips a message the worker got and still has no keys for, never handing it on again', async () => {
    const { transport, added } = make({ SINGLE_OWNER: 'true' });
    await transport.send({ ...message, handedOff: true });
    expect(added).toEqual([]);
  });

  it('skips it on the hosted product too (its keys are required, so this is only a broken env)', async () => {
    const { transport, added } = make({ SINGLE_OWNER: 'false' });
    await transport.send(message);
    expect(added).toEqual([]);
  });
});
