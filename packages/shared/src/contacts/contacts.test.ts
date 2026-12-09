import { describe, expect, it } from 'vitest';
import { ContactSubmissionSchema } from './index';

// CLONE-IMPORT-PLAN LF1.2, LF4.4: every answer is kept as a field, within the caps.
describe('ContactSubmissionSchema fields', () => {
  it('gathers a plain form post into fields, leaving our own keys out', () => {
    const parsed = ContactSubmissionSchema.parse({
      formKey: 'quote',
      name: 'Sam',
      company: '',
      _t: '1',
      service: 'Weekly',
      extras: ['Filter', 'Salt'],
    });
    expect(parsed.name).toBe('Sam');
    expect(parsed.fields).toEqual({ name: 'Sam', service: 'Weekly', extras: ['Filter', 'Salt'] });
  });

  it('refuses more than 50 fields, a long key, a long value or over 20 KB in all', () => {
    const many = Object.fromEntries(Array.from({ length: 51 }, (_, i) => [`f${i}`, 'x']));
    expect(ContactSubmissionSchema.safeParse({ formKey: 'a', ...many }).success).toBe(false);
    expect(ContactSubmissionSchema.safeParse({ formKey: 'a', ['k'.repeat(65)]: 'x' }).success).toBe(
      false,
    );
    expect(
      ContactSubmissionSchema.safeParse({ formKey: 'a', note: 'x'.repeat(5001) }).success,
    ).toBe(false);
    const big = Object.fromEntries(
      Array.from({ length: 5 }, (_, i) => [`f${i}`, 'x'.repeat(4500)]),
    );
    expect(ContactSubmissionSchema.safeParse({ formKey: 'a', ...big }).success).toBe(false);
    expect(ContactSubmissionSchema.safeParse({ formKey: 'a', count: 3 }).success).toBe(false);
  });
});
