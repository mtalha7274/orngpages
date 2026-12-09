import type { AdminMeta } from '@repo/shared/admin';
import { createContext, useContext } from 'react';

/** Which stack this dashboard is looking at (dev or prod), from `GET /admin/meta`. */
export const MetaContext = createContext<AdminMeta | null>(null);

export function useMeta(): AdminMeta | null {
  return useContext(MetaContext);
}

/** A page in the Paddle dashboard (`subscriptions-v2/<id>`, `customers-v2/<id>`): the sandbox one when this stack's
 * billing is in test mode. */
export function paddleUrl(path: string, billingMode: AdminMeta['billingMode'] | undefined): string {
  const host = billingMode === 'live' ? 'vendors.paddle.com' : 'sandbox-vendors.paddle.com';
  return `https://${host}/${path}`;
}
