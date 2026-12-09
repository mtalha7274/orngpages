import { BILLING_ERROR_CODES } from '@repo/shared/plans';
import { http, HttpResponse } from 'msw';
import { emitSubscriptionUpdated } from './events';
import { getMockDb, saveMockDb } from '../db';
import { conflictError } from './responses';

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * No real Paddle in mock mode: `checkout-session` doesn't redirect anywhere external. It points straight back
 * at our own success URL, and `/billing/sync` (called once the return page loads, mirroring B13.2.4 covering
 * webhook lag) is what actually activates the subscription — simulating an instant test-mode payment.
 */
export const billingHandlers = [
  http.get('*/api/v1/billing/subscription', () => HttpResponse.json(getMockDb().subscription)),

  // PRICING-PLAN P4: the balance chip, usage page and public fairness stats (billing off: nothing enforced).
  http.get('*/api/v1/billing/credits', () =>
    HttpResponse.json({
      total: 2_000_000,
      subscription: 2_000_000,
      welcome: 0,
      pack: 0,
      debt: 0,
      emailDebt: 0,
      chargeback: false,
      refillsAt: null,
      enforced: false,
      allowance: 2_000_000,
      low: false,
      welcomeWithheld: false,
    }),
  ),
  http.get('*/api/v1/billing/usage', () =>
    HttpResponse.json({
      summary: {
        periodStart: new Date().toISOString(),
        periodEnd: new Date().toISOString(),
        creditsUsedMicros: 0,
        creditsIncluded: 100,
        creditsByAction: { quick: 0, section: 0, redesign: 0, build: 0, ask: 0 },
        quickEdits: 0,
        sections: 0,
        redesigns: 0,
        builds: 0,
        questions: 0,
        notCharged: 0,
        forecastEmptyAt: null,
        proWouldSaveUsd: null,
      },
      entries: [],
    }),
  ),
  http.get('*/api/v1/billing/fairness', () =>
    HttpResponse.json({
      month: new Date().toISOString().slice(0, 7),
      runs: 0,
      quickShare: 0,
      medianQuickCredits: null,
      medianRedesignCredits: null,
      notChargedShare: 0,
      averageSecondsPerEdit: null,
    }),
  ),

  http.post('*/api/v1/billing/checkout-session', async ({ request }) => {
    const db = getMockDb();
    if (db.subscription.entitled) {
      return conflictError(BILLING_ERROR_CODES.ALREADY_SUBSCRIBED, "You're already subscribed.");
    }
    const body = (await request.json().catch(() => ({}))) as {
      returnTo?: string;
      projectId?: string | null;
      resume?: string | null;
    };
    const params = new URLSearchParams({
      checkout: 'success',
      returnTo: body.returnTo ?? 'billing',
    });
    if (body.projectId) {
      params.set('projectId', body.projectId);
    }
    if (body.resume) {
      params.set('resume', body.resume);
    }
    return HttpResponse.json({ url: `${window.location.origin}/billing?${params.toString()}` });
  }),

  http.post('*/api/v1/billing/portal-session', () =>
    HttpResponse.json({ url: `${window.location.origin}/billing` }),
  ),

  http.post('*/api/v1/billing/sync', () => {
    const db = getMockDb();
    db.subscription = {
      status: 'active',
      entitled: true,
      currentPeriodEnd: new Date(Date.now() + 30 * DAY_MS).toISOString(),
      cancelAtPeriodEnd: false,
      graceEndsAt: null,
    };
    saveMockDb();
    emitSubscriptionUpdated();
    return HttpResponse.json(db.subscription);
  }),

  // Mock-only stand-ins for the two portal actions this app's banners link to — a real backend leaves both to
  // Paddle's customer portal (B13.1.2), which this mock has no way to open.
  http.post('*/api/v1/billing/cancel-at-period-end', () => {
    const db = getMockDb();
    db.subscription = { ...db.subscription, cancelAtPeriodEnd: true };
    saveMockDb();
    emitSubscriptionUpdated();
    return HttpResponse.json(db.subscription);
  }),
  http.post('*/api/v1/billing/resume', () => {
    const db = getMockDb();
    db.subscription = {
      ...db.subscription,
      cancelAtPeriodEnd: false,
      status: 'active',
      entitled: true,
    };
    saveMockDb();
    emitSubscriptionUpdated();
    return HttpResponse.json(db.subscription);
  }),
];
