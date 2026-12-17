import { ConflictException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { BUILDER_CHAT_OFF, BuilderChatPolicy } from './builder-chat.policy';
import { PlatformSettingsService } from './platform-settings.service';

/** In-memory fakes for the repository and Redis: no network. */
function setup(stored?: boolean) {
  const rows = new Map<string, { key: string; value: unknown }>();
  if (stored !== undefined)
    rows.set('builderChat.enabled', { key: 'builderChat.enabled', value: stored });
  const repo = {
    findOne: vi.fn<
      (options: { where: { key: string } }) => Promise<{ key: string; value: unknown } | null>
    >(async ({ where }) => rows.get(where.key) ?? null),
    upsert: vi.fn<(row: { key: string; value: unknown }) => Promise<void>>(async (row) => {
      rows.set(row.key, row);
    }),
  };
  const redis = {
    publish: vi.fn<(channel: string, message: string) => Promise<number>>(async () => 1),
  };
  const subscriber = {
    on: vi.fn<(event: string, listener: (channel: string, key: string) => void) => void>(),
    off: vi.fn<(event: string, listener: unknown) => void>(),
    subscribe: vi.fn<(channel: string) => Promise<number>>(async () => 1),
    unsubscribe: vi.fn<(channel: string) => Promise<number>>(async () => 1),
  };
  const service = new PlatformSettingsService(repo as never, redis as never, subscriber as never);
  return { service, repo, redis, subscriber, rows };
}

function policyWith(
  siteWide: boolean,
  features: string[] | null,
  featuresOff: string[] = [],
  install: { SINGLE_OWNER: boolean; AI_API_KEY?: string; AI_FAKE_MODEL?: boolean } = {
    SINGLE_OWNER: false,
  },
) {
  const settings = { get: vi.fn<() => Promise<boolean>>(async () => siteWide) };
  const users = {
    findOne: vi.fn<() => Promise<{ id: string; features: string[]; featuresOff: string[] } | null>>(
      async () => (features ? { id: 'u1', features, featuresOff } : null),
    ),
  };
  return {
    policy: new BuilderChatPolicy(
      settings as never,
      users as never,
      { get: () => ({ AI_FAKE_MODEL: false, ...install }) } as never,
    ),
    users,
  };
}

describe('PlatformSettingsService (MCP-FIRST-PLAN MF1.1)', () => {
  it('is off by default while no row exists (YOUR-AI-PLAN YA6.2)', async () => {
    const { service } = setup();
    expect(await service.get('builderChat.enabled')).toBe(false);
  });

  it('reads the stored value and keeps it for a while', async () => {
    const { service, repo } = setup(false);
    expect(await service.get('builderChat.enabled')).toBe(false);
    expect(await service.get('builderChat.enabled')).toBe(false);
    expect(repo.findOne).toHaveBeenCalledTimes(1);
  });

  it('set returns the old value, saves, and tells the other processes', async () => {
    const { service, redis, rows } = setup(true);
    expect(await service.get('builderChat.enabled')).toBe(true);
    expect(await service.set('builderChat.enabled', false, 'admin-1')).toBe(true);
    expect(rows.get('builderChat.enabled')).toMatchObject({ value: false, updatedBy: 'admin-1' });
    expect(redis.publish).toHaveBeenCalledWith('platform-settings:changed', 'builderChat.enabled');
    // Its own copy is dropped at once.
    expect(await service.get('builderChat.enabled')).toBe(false);
  });

  it('a failed announcement still saves (the others catch up within 30 seconds)', async () => {
    const { service, redis } = setup(true);
    redis.publish.mockRejectedValueOnce(new Error('down'));
    await expect(service.set('builderChat.enabled', false, null)).resolves.toBe(true);
    expect(await service.get('builderChat.enabled')).toBe(false);
  });

  it("another process's change drops this one's copy", async () => {
    const { service, subscriber, rows } = setup(true);
    await service.onModuleInit();
    expect(subscriber.subscribe).toHaveBeenCalledWith('platform-settings:changed');
    expect(await service.get('builderChat.enabled')).toBe(true);
    rows.set('builderChat.enabled', { key: 'builderChat.enabled', value: false });
    const onMessage = subscriber.on.mock.calls[0]![1];
    onMessage('other-channel', 'builderChat.enabled');
    expect(await service.get('builderChat.enabled')).toBe(true);
    onMessage('platform-settings:changed', 'builderChat.enabled');
    expect(await service.get('builderChat.enabled')).toBe(false);
  });
});

describe('BuilderChatPolicy (MCP-FIRST-PLAN MF1.1)', () => {
  it("on: everyone has it, except an account on the chat's off list (admin features, 2026-12-07)", async () => {
    const { policy } = policyWith(true, []);
    expect(await policy.enabledFor({ features: [] })).toBe(true);
    expect(await policy.enabledForUserId('u1')).toBe(true);
    await expect(policy.assertEnabled('u1')).resolves.toBeUndefined();
    expect(await policy.enabledFor({ features: [], featuresOff: ['builderChat'] })).toBe(false);
    expect(await policyWith(true, [], ['builderChat']).policy.enabledForUserId('u1')).toBe(false);
    // An account that's gone: the switch for everyone.
    expect(await policyWith(true, null).policy.enabledForUserId('gone')).toBe(true);
  });

  it('off: only accounts that keep the chat', async () => {
    expect(await policyWith(false, []).policy.enabledFor({ features: ['mcp'] })).toBe(false);
    expect(await policyWith(false, []).policy.enabledFor({ features: ['builderChat'] })).toBe(true);
    expect(await policyWith(false, ['builderChat']).policy.enabledForUserId('u1')).toBe(true);
    expect(await policyWith(false, []).policy.enabledForUserId('u1')).toBe(false);
    expect(await policyWith(false, null).policy.enabledForUserId('gone')).toBe(false);
  });

  it('off: refuses with 409 BUILDER_CHAT_OFF and a plain message', async () => {
    const error = await policyWith(false, [])
      .policy.assertEnabled('u1')
      .catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(ConflictException);
    expect((error as ConflictException).getStatus()).toBe(409);
    expect((error as ConflictException).getResponse()).toEqual({
      code: BUILDER_CHAT_OFF,
      message: 'The AI chat is off. Connect your own AI to keep building this site.',
    });
  });
});

describe('the chat on a self-hosted install without an AI key (OPEN-SOURCE-PLAN OS2.2.3)', () => {
  it('refuses with AI_NOT_SET_UP, before the account check', async () => {
    const { policy, users } = policyWith(true, [], [], { SINGLE_OWNER: true });
    await expect(policy.assertEnabled('u1')).rejects.toMatchObject({
      response: { code: 'AI_NOT_SET_UP' },
    });
    expect(users.findOne).not.toHaveBeenCalled();
  });

  it('lets it through with a key, or with the fake model', async () => {
    await expect(
      policyWith(true, [], [], { SINGLE_OWNER: true, AI_API_KEY: 'k' }).policy.assertEnabled('u1'),
    ).resolves.toBeUndefined();
    await expect(
      policyWith(true, [], [], { SINGLE_OWNER: true, AI_FAKE_MODEL: true }).policy.assertEnabled(
        'u1',
      ),
    ).resolves.toBeUndefined();
  });

  it('never asks on the hosted product', async () => {
    await expect(policyWith(true, []).policy.assertEnabled('u1')).resolves.toBeUndefined();
  });
});
