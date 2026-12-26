import { describe, expect, it } from 'vitest';
import { SCRUBBED_SECRET, scrubSecrets, secretMatches } from './scrub';

describe('scrubSecrets (DY4.2)', () => {
  it('removes Stripe keys and signing secrets, keeps the rest', () => {
    const { text, found } = scrubSecrets(
      'my key is rk_live_51Habc123DEF456ghi and whsec_abcdefghij0123456789 thanks, pk_live_51Habc123DEF456 is fine', // gitleaks:allow (a made-up test value)
    );
    expect(found).toBe(true);
    expect(text).toBe(
      `my key is ${SCRUBBED_SECRET} and ${SCRUBBED_SECRET} thanks, pk_live_51Habc123DEF456 is fine`,
    );
  });

  it('leaves ordinary text alone', () => {
    expect(scrubSecrets('Ask for sk_ sizes or the task-list')).toEqual({
      text: 'Ask for sk_ sizes or the task-list',
      found: false,
    });
  });
});

describe('secretMatches (CE1.19)', () => {
  it('lists each secret-looking value once, and nothing for ordinary text', () => {
    const key = ['sk', 'live', '51Habc123DEF456ghi'].join('_');
    const other = ['AKIA', 'ABCDEFGHIJKLMNOP'].join('');
    expect(secretMatches(`a = '${key}'; b = '${key}'; c = '${other}'`)).toEqual([key, other]);
    expect(secretMatches('Ask for sk_ sizes, pk_live_51Habc123DEF456 or the task-list')).toEqual(
      [],
    );
  });
});
