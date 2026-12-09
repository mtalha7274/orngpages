import { describe, expect, it, vi } from 'vitest';
import type { MailTransport } from './mail-transport';
import { allowed, guardForDev, parseAllowlist } from './dev-allowlist.transport';

const message = (to: string) => ({ to, subject: 's', html: '', text: '' });

describe('dev email allowlist', () => {
  it('matches exact addresses and whole domains, case-insensitively', () => {
    const list = parseAllowlist(' Me@Gmail.com, @team.example.com ,');
    expect(allowed('me@gmail.com', list)).toBe(true);
    expect(allowed('sara@team.example.com', list)).toBe(true);
    expect(allowed('eval-google-1@gmail.com', list)).toBe(false);
  });

  it('delivers only allowed mail outside production, everything in production', async () => {
    const send = vi.fn<MailTransport['send']>().mockResolvedValue();
    const dev = guardForDev({ send }, 'development', 'me@gmail.com');
    await dev.send(message('eval-1@gmail.com'));
    await dev.send(message('me@gmail.com'));
    expect(send).toHaveBeenCalledTimes(1);
    await guardForDev({ send }, 'production', '').send(message('anyone@gmail.com'));
    expect(send).toHaveBeenCalledTimes(2);
  });

  it('an empty allowlist delivers nothing in development', async () => {
    const send = vi.fn<MailTransport['send']>().mockResolvedValue();
    await guardForDev({ send }, 'development', undefined).send(message('me@gmail.com'));
    expect(send).not.toHaveBeenCalled();
  });
});
