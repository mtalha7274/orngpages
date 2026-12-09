import { randomBytes } from 'node:crypto';
import { afterEach, describe, expect, it } from 'vitest';
import { AppConfigService } from '../config/app-config.service';
import type { PlatformSettingEntity } from '../database/entities';
import type { MailMessage } from '../mail/mail-transport';
import { InstallKeysService } from './install-keys.service';

const BASE_ENV = {
  ROOT_DOMAIN: 'lvh.me',
  APP_URL: 'http://localhost:5173',
  API_URL: 'http://localhost:3000',
  SINGLE_OWNER: 'true',
  SITE_SECRETS_KEYS: `v1:${randomBytes(32).toString('base64')}`,
};

/** platform_settings in memory. */
function settingsRepo() {
  const rows = new Map<string, PlatformSettingEntity>();
  return {
    rows,
    find: async () => [...rows.values()],
    save: async (row: PlatformSettingEntity) => void rows.set(row.key, row),
    delete: async ({ key }: { key: string }) => void rows.delete(key),
  };
}

function make(env: Record<string, string> = {}) {
  const config = new AppConfigService({ ...BASE_ENV, ...env });
  const repo = settingsRepo();
  const published: string[] = [];
  const sent: MailMessage[] = [];
  const service = new InstallKeysService(
    config,
    repo as never,
    { publish: async (channel: string) => void published.push(channel) } as never,
    {} as never,
    { send: async (message: MailMessage) => void sent.push(message) },
  );
  return { config, repo, service, published, sent };
}

afterEach(() => {
  // Fallbacks are process-wide, like the admin's AI overlays.
  new AppConfigService({}).setFallbacks({});
});

describe('install keys (OPEN-SOURCE-PLAN OS2.2.2)', () => {
  it('saves a key encrypted and uses it where the env has none', async () => {
    const { config, repo, service, published } = make();
    expect(config.get('stock').PEXELS_API_KEY).toBeUndefined();

    const state = await service.set('PEXELS_API_KEY', '  pexels-secret-1234 ', 'owner-1'); // gitleaks:allow (a made-up test value)

    const row = repo.rows.get('keys.PEXELS_API_KEY');
    expect(JSON.stringify(row?.value)).not.toContain('pexels-secret');
    expect(row?.updatedBy).toBe('owner-1');
    expect(config.get('stock').PEXELS_API_KEY).toBe('pexels-secret-1234');
    expect(published).toEqual(['install-keys:changed']);
    const photos = state.services.find((s) => s.id === 'photos');
    expect(photos).toEqual({
      id: 'photos',
      ready: true,
      keys: [{ name: 'PEXELS_API_KEY', source: 'app', preview: '1234' }],
    });
  });

  it('shows plain values in full and secrets by their last four', async () => {
    const { service } = make();
    await service.set('EMAIL_FROM', 'Bakery <hi@bakery.test>', 'owner-1');
    const email = service.state().services.find((s) => s.id === 'email');
    expect(email?.ready).toBe(false);
    expect(email?.keys).toEqual([
      { name: 'RESEND_API_KEY', source: null, preview: null },
      { name: 'EMAIL_FROM', source: 'app', preview: 'Bakery <hi@bakery.test>' },
    ]);
  });

  it('lets the env win, and refuses to save over it', async () => {
    const { config, service } = make({ PEXELS_API_KEY: 'env-key-abcd' });
    expect(service.state().services.find((s) => s.id === 'photos')?.keys[0]).toEqual({
      name: 'PEXELS_API_KEY',
      source: 'env',
      preview: 'abcd',
    });
    await expect(service.set('PEXELS_API_KEY', 'other', 'owner-1')).rejects.toMatchObject({
      response: { code: 'SET_IN_ENV' },
    });
    // Even a fallback someone else saved stays under the env's value.
    config.setFallbacks({ PEXELS_API_KEY: 'saved' });
    expect(config.get('stock').PEXELS_API_KEY).toBe('env-key-abcd');
  });

  it('treats an empty env line as unset', async () => {
    const { config, service } = make({ PEXELS_API_KEY: '' });
    await service.set('PEXELS_API_KEY', 'pexels-123456', 'owner-1'); // gitleaks:allow (a made-up test value)
    expect(config.get('stock').PEXELS_API_KEY).toBe('pexels-123456');
  });

  it('loads saved keys in another process, and drops one that was cleared', async () => {
    const first = make();
    await first.service.set('PEXELS_API_KEY', 'pexels-key', 'owner-1');
    first.config.setFallbacks({});

    // A second process with the same master key and database.
    const second = new InstallKeysService(
      first.config,
      first.repo as never,
      { publish: async () => 1 } as never,
      {} as never,
      null,
    );
    await second.load();
    expect(first.config.get('stock').PEXELS_API_KEY).toBe('pexels-key');

    await second.clear('PEXELS_API_KEY');
    expect(first.config.get('stock').PEXELS_API_KEY).toBeUndefined();
  });

  it('skips a value that fails to decrypt with this master key', async () => {
    const first = make();
    await first.service.set('PEXELS_API_KEY', 'pexels-key', 'owner-1');
    const other = new AppConfigService({
      ...BASE_ENV,
      SITE_SECRETS_KEYS: `v1:${randomBytes(32).toString('base64')}`,
    });
    const service = new InstallKeysService(
      other,
      first.repo as never,
      {} as never,
      {} as never,
      null,
    );
    await service.load();
    expect(other.get('stock').PEXELS_API_KEY).toBeUndefined();
  });

  it('refuses unknown names, values that fail the schema, and saving without a master key', async () => {
    const { service } = make();
    await expect(service.set('DATABASE_URL', 'x', 'owner-1')).rejects.toMatchObject({
      status: 404,
    });
    await expect(service.set('EMAIL_FROM', 'x', 'owner-1')).rejects.toMatchObject({
      response: { code: 'INVALID_KEY' },
    });
    const bare = make({ SITE_SECRETS_KEYS: '' });
    expect(bare.service.state().canStore).toBe(false);
    await expect(bare.service.set('PEXELS_API_KEY', 'x', 'owner-1')).rejects.toMatchObject({
      response: { code: 'NO_MASTER_KEY' },
    });
  });

  it('tests email by sending one to the owner', async () => {
    const { service, sent } = make({ RESEND_API_KEY: 're_1', EMAIL_FROM: 'Me <me@x.test>' });
    expect(await service.test('email', 'owner@x.test')).toEqual({
      ok: true,
      message: 'Sent a test email to owner@x.test.',
    });
    expect(sent.map((mail) => mail.to)).toEqual(['owner@x.test']);
    expect(await service.test('ai', 'owner@x.test')).toEqual({
      ok: false,
      message: 'Add every key first.',
    });
  });
});

describe('the preview of a PEM key', () => {
  it('shows the end of the key, not its footer', async () => {
    const { service } = make({
      GITHUB_APP_PRIVATE_KEY:
        '-----BEGIN RSA PRIVATE KEY-----\nMIIEabcdWXYZ\n-----END RSA PRIVATE KEY-----\n',
    });
    const github = service.state().services.find((s) => s.id === 'github');
    expect(github?.keys.find((k) => k.name === 'GITHUB_APP_PRIVATE_KEY')?.preview).toBe('WXYZ');
  });
});
