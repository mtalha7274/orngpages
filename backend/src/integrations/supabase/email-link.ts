import { supabaseOrigin } from '@repo/shared/backend';
import { z } from 'zod';

/** On the visitor's own site, live and in the preview. Under `/_`, so no page of a site can have this address. */
export const EMAIL_LINK_PATH = '/_auth/open';

/** Supabase's kinds of link (`email_action_type`). */
const EmailLinkSchema = z.object({
  token: z.string().regex(/^[\w-]{8,300}$/),
  type: z.enum(['signup', 'magiclink', 'email', 'invite', 'recovery', 'email_change']),
});

/**
 * EXTERNAL-BACKEND-PLAN EB6.6: the link of a sign-in email opens the site the visitor signed up on, which passes them
 * on to Supabase. A link to another company's address, in an email in the business's name, reads like phishing.
 * `returnTo` is where Supabase sends them after: a page of the site at `origin`.
 */
export function emailLink(origin: string, link: { token: string; type: string }, returnTo: string) {
  const { pathname, search, hash } = new URL(returnTo);
  const url = new URL(EMAIL_LINK_PATH, origin);
  url.searchParams.set('token', link.token);
  url.searchParams.set('type', link.type);
  url.searchParams.set('to', `${pathname}${search}${hash}`);
  return url.toString();
}

/** Supabase checks the token, then sends the visitor to `redirectTo`, signed in. */
export function verifyUrl(ref: string, link: { token: string; type: string }, redirectTo: string) {
  const url = new URL(`${supabaseOrigin(ref)}/auth/v1/verify`);
  url.searchParams.set('token', link.token);
  url.searchParams.set('type', link.type);
  if (/^https?:\/\//.test(redirectTo)) url.searchParams.set('redirect_to', redirectTo);
  return url.toString();
}

/**
 * Where an opened link goes: Supabase, for the site's own backend and back to the same site only, whatever the address
 * says. The site's first page when the link isn't whole or the site has no backend any more.
 */
export function openedEmailLink(
  origin: string,
  ref: string | null,
  query: Record<string, unknown>,
): string {
  const link = EmailLinkSchema.safeParse(query);
  if (!ref || !link.success) return `${origin}/`;
  const to = typeof query.to === 'string' && URL.canParse(query.to, origin) ? query.to : '/';
  const page = new URL(to, origin);
  return verifyUrl(ref, link.data, page.origin === origin ? page.toString() : `${origin}/`);
}
