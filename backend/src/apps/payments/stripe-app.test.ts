import { describe, expect, it } from 'vitest';
import { installUrl, readState, signState } from './stripe-app';

const SECRET = 'a-store-link-secret-of-at-least-32-chars';
const who = { projectId: '01a16b9a-9458-7185-8b23-08e50fa4a79c', userId: 'u-1' };

/** STORE-LEGAL-REVIEW §3: the `state` that ties Stripe's redirect back to the project and owner who started it. */
describe('Stripe App state', () => {
  it('reads back the project and owner it was made for', () => {
    expect(readState(SECRET, signState(SECRET, who))).toEqual(who);
  });

  it('refuses a changed state, another secret, or one that ran out', () => {
    const state = signState(SECRET, who, 1_000);
    const other = state.replace(who.projectId, '01a16b9a-0000-7185-8b23-08e50fa4a79c');
    expect(readState(SECRET, other, 1_000)).toBeNull();
    expect(readState(`${SECRET}-other`, state, 1_000)).toBeNull();
    expect(readState(SECRET, state, 1_000 + 31 * 60_000)).toBeNull();
    expect(readState(SECRET, 'not.a.state', 1_000)).toBeNull();
  });

  it('builds the install link with our client id, the callback and the state', () => {
    const url = new URL(
      installUrl(
        {
          clientId: 'ca_123',
          secretKey: 'sk_test_x',
          webhookSecret: 'whsec_x',
          authorizeUrl: 'https://marketplace.stripe.com/oauth/v2/authorize',
        },
        'https://api.example.com/api/v1/stripe-app/callback',
        'the-state',
      ),
    );
    expect(url.searchParams.get('client_id')).toBe('ca_123');
    expect(url.searchParams.get('redirect_uri')).toBe(
      'https://api.example.com/api/v1/stripe-app/callback',
    );
    expect(url.searchParams.get('state')).toBe('the-state');
  });
});
