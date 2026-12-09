import { AUTH_ERROR_CODES, GOOGLE_SIGN_IN_ERRORS } from '@repo/shared';
import { ForbiddenException } from '@nestjs/common';
import type { DataSource } from 'typeorm';
import { describe, expect, it } from 'vitest';
import type { AppConfigService } from '../config/app-config.service';
import { SignupGate } from './signup-gate';

/** A gate on an install with no owner yet (or with one), and the core settings given. */
function gate(core: { SINGLE_OWNER: boolean; SETUP_CODE?: string }, hasOwner = false): SignupGate {
  const config = { get: () => core } as unknown as AppConfigService;
  const dataSource = {
    manager: { query: () => Promise.resolve([{ exists: hasOwner }]) },
  } as unknown as DataSource;
  return new SignupGate(config, dataSource);
}

async function refusal(promise: Promise<void>): Promise<{ code?: string; message?: string }> {
  const error = await promise.then(
    () => null,
    (caught: unknown) => caught,
  );
  expect(error).toBeInstanceOf(ForbiddenException);
  return (error as ForbiddenException).getResponse() as { code?: string; message?: string };
}

describe('SignupGate setup code (OPEN-SOURCE-PLAN OS2.4)', () => {
  const withCode = { SINGLE_OWNER: true, SETUP_CODE: 'ab12-cd34-ef56' };

  it("lets the owner's sign-up through with the code, however it's typed", async () => {
    await expect(
      gate(withCode).assertOpen('pages', { setupCode: 'ab12-cd34-ef56' }),
    ).resolves.toBeUndefined();
    await expect(
      gate(withCode).assertOpen('pages', { setupCode: 'AB12 CD34 EF56' }),
    ).resolves.toBeUndefined();
  });

  it('refuses a missing or wrong code', async () => {
    const responses = await Promise.all(
      [undefined, '', 'ab12-cd34-ef57'].map((setupCode) =>
        refusal(gate(withCode).assertOpen('pages', { setupCode })),
      ),
    );
    expect(responses.map((response) => response.code)).toEqual(
      Array(3).fill(AUTH_ERROR_CODES.SETUP_CODE_INVALID),
    );
  });

  it("refuses Google until the owner exists, since it can't carry the code", async () => {
    const response = await refusal(gate(withCode).assertOpen('pages', { via: 'google' }));
    expect(response).toEqual({
      code: AUTH_ERROR_CODES.SETUP_CODE_INVALID,
      message: GOOGLE_SIGN_IN_ERRORS.setup_code,
    });
  });

  it('asks nothing without a code, or on the hosted product', async () => {
    await expect(gate({ SINGLE_OWNER: true }).assertOpen('pages')).resolves.toBeUndefined();
    await expect(
      gate({ SINGLE_OWNER: false, SETUP_CODE: 'ab12-cd34-ef56' }).assertOpen('pages'),
    ).resolves.toBeUndefined();
    expect(gate({ SINGLE_OWNER: false, SETUP_CODE: 'ab12-cd34-ef56' }).setupCodeRequired).toBe(
      false,
    );
  });

  it('says sign-up is closed once the owner exists, code or not', async () => {
    expect(
      (await refusal(gate(withCode, true).assertOpen('pages', { setupCode: 'ab12-cd34-ef56' })))
        .code,
    ).toBe(AUTH_ERROR_CODES.SIGNUP_CLOSED);
  });
});
