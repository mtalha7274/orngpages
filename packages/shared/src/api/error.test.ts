import { describe, expect, it } from 'vitest';
import { ApiErrorEnvelopeSchema } from './error';

describe('ApiErrorEnvelopeSchema', () => {
  it('accepts the standard error envelope', () => {
    const result = ApiErrorEnvelopeSchema.safeParse({
      error: { code: 'NOT_FOUND', message: 'Not found' },
    });
    expect(result.success).toBe(true);
  });

  it('rejects payloads without a code', () => {
    const result = ApiErrorEnvelopeSchema.safeParse({ error: { message: 'Oops' } });
    expect(result.success).toBe(false);
  });
});
