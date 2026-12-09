import type { AccountProduct } from '@repo/shared';
import type { Request } from 'express';

/**
 * ORNGBOT-AUTH-PLAN BS1.1: the product a browser request comes from: OrngBot's app (`ASSISTANT_APP_URL`) or anything
 * else (OrngPages). Read from `Origin` (sent on every POST), else `Referer`; never from the body or the query. Used by
 * the routes that start or end a session (sign-up, sign-in, Google, verify, reset, refresh) to pick the account's
 * product, the cookie and the host of email links.
 */
export function requestApp(
  request: Pick<Request, 'headers'>,
  assistantAppUrl: string,
): AccountProduct {
  const botOrigin = originOf(assistantAppUrl);
  const origin = header(request, 'origin') ?? originOf(header(request, 'referer'));
  return botOrigin && origin === botOrigin ? 'bot' : 'pages';
}

/** The web address of a product's app: `APP_URL` for OrngPages, `ASSISTANT_APP_URL` for OrngBot, no trailing slash. */
export function appUrlFor(
  product: AccountProduct,
  urls: { appUrl: string; assistantAppUrl: string },
): string {
  return (product === 'bot' ? urls.assistantAppUrl : urls.appUrl).replace(/\/$/, '');
}

function header(request: Pick<Request, 'headers'>, name: string): string | undefined {
  const value = request.headers[name];
  return Array.isArray(value) ? value[0] : value;
}

function originOf(url: string | undefined): string | undefined {
  if (!url) return undefined;
  try {
    return new URL(url).origin;
  } catch {
    return undefined;
  }
}
