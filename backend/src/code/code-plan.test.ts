import { ForbiddenException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { CodeController } from './code.controller';
import { LockPlanRequiredError } from './code-locks';

/** CODE-EXPORT-PLAN CE1.15, CE1.13.6: saving and locking need a plan; the controller checks the project owner's. */
function controller(plan: string | null) {
  const store = {
    applyEdits: vi.fn<() => Promise<unknown>>(),
    setLocks: vi.fn<(id: string, paths: string[], canAdd: boolean) => Promise<string[]>>(
      async (_id, _paths, canAdd) => {
        if (!canAdd) throw new LockPlanRequiredError();
        return ['src/sections/'];
      },
    ),
  };
  const audit = { record: vi.fn<(entry: unknown) => Promise<string>>() };
  const limiter = {
    saveRefusal: vi.fn<() => Promise<'project' | 'account' | null>>(async () => null),
    firstIn: vi.fn<() => Promise<boolean>>(async () => true),
  };
  const entitlements = {
    currentPlan: vi.fn<(userId: string) => Promise<string | null>>(async () => plan),
  };
  const code = new CodeController(
    store as never,
    {} as never,
    {} as never,
    entitlements as never,
    audit as never,
    limiter as never,
    {} as never,
    {} as never,
  );
  return { code, store, audit, entitlements };
}

const project = { id: 'p1', userId: 'u1', codeLockedPaths: [] } as never;
const user = { id: 'u1', email: 'a@b.c' };
const body = { files: [{ path: 'src/a.tsx', content: 'x' }], baseVersionId: null } as never;

async function forbidden(call: Promise<unknown>) {
  const error = await call.catch((caught: unknown) => caught);
  expect(error).toBeInstanceOf(ForbiddenException);
  expect((error as ForbiddenException).getResponse()).toMatchObject({ code: 'PLAN_REQUIRED' });
}

describe('code editing needs a plan', () => {
  it('refuses an owner save without a plan, before anything is saved', async () => {
    const { code, store, entitlements } = controller(null);
    await forbidden(code.save(project, user, body));
    expect(store.applyEdits).not.toHaveBeenCalled();
    expect(entitlements.currentPlan).toHaveBeenCalledWith('u1');
  });

  it('refuses adding a lock without a plan, and passes the plan check to the store', async () => {
    const { code, store } = controller(null);
    await forbidden(code.setLocks(project, user, { paths: ['src/sections/'] }));
    expect(store.setLocks).toHaveBeenCalledWith('p1', ['src/sections/'], false);
  });

  it('locks with a plan and audits an impersonated change', async () => {
    const { code, audit } = controller('starter');
    await expect(
      code.setLocks(project, { ...user, impersonationId: 'imp-1' }, { paths: ['src/sections/'] }),
    ).resolves.toEqual({ paths: ['src/sections/'] });
    expect(audit.record).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'code.locks', targetId: 'p1' }),
    );
  });
});
