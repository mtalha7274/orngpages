import { randomBytes } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { type AuthConfig, SupabaseEmailsService } from './supabase-emails.service';

const BACKEND = { id: '01a24c46-0000-7000-8000-000000000001', ref: 'ref', projectId: 'project' };

function service(core: { API_URL: string }, supabase: { SUPABASE_EMAILS_URL?: string } = {}) {
  const master = { current: 'v1', keys: new Map([['v1', randomBytes(32)]]) };
  const mail = { MAIL_TRANSPORT: 'resend', RESEND_API_KEY: 'test', EMAIL_FROM: 'a@example.test' };
  const groups: Record<string, unknown> = { core, supabase, mail };
  return new SupabaseEmailsService(
    { master, require: () => ({ master }) } as never,
    {} as never,
    { get: (group: string) => groups[group] } as never,
    {} as never,
  );
}

async function hookFor(emails: SupabaseEmailsService): Promise<unknown> {
  const updateAuthConfig = vi.fn<(ref: string, patch: AuthConfig) => Promise<void>>();
  await emails.take({ updateAuthConfig } as never, BACKEND as never, {}, true);
  return updateAuthConfig.mock.calls[0]?.[1].hook_send_email_uri;
}

describe('where Supabase asks us for sign-in emails (EB6.3)', () => {
  it('is our api, once that is on the internet', async () => {
    expect(await hookFor(service({ API_URL: 'https://api.example.test' }))).toBe(
      `https://api.example.test/api/v1/integrations/supabase/emails/${BACKEND.id}?v=v1`,
    );
    expect(await hookFor(service({ API_URL: 'http://localhost:3010' }))).toBeUndefined();
  });

  it('is the public address set for it, when our api isn’t on the internet', async () => {
    const emails = service(
      { API_URL: 'http://localhost:3010' },
      { SUPABASE_EMAILS_URL: 'https://emails.example.test/' },
    );
    const uri = `https://emails.example.test/api/v1/integrations/supabase/emails/${BACKEND.id}?v=v1`;
    expect(await hookFor(emails)).toBe(uri);
    expect(emails.senderOf({ hook_send_email_enabled: true, hook_send_email_uri: uri })).toBe('us');
  });
});
