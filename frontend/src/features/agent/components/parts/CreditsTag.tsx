import type { CreditsData } from '@repo/shared/agent';

/**
 * PRICING-UPDATED-PLAN Z8.4: what a finished job cost isn't shown under each reply (the balance is in the account
 * menu); only a failed job says it cost nothing. Nothing shows while it runs (Z0.8).
 */
export function CreditsTag({ credits }: { credits: CreditsData }) {
  if (credits.state !== 'not_charged') {
    return null;
  }
  return (
    <p className="px-1 text-xs text-muted-foreground">Didn’t work out, so no credits were used.</p>
  );
}
