import { z } from 'zod';

/** 3–40 chars, lowercase letters/digits/hyphens, no leading/trailing/double hyphens (B4.2.1). */
export const SlugSchema = z
  .string()
  .min(3, 'Use at least 3 characters')
  .max(40, 'Use at most 40 characters')
  .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, 'Use lowercase letters, numbers and single hyphens only');

/** Reserved subdomains that would collide with the app itself, plus a short profanity list (B4.2.2). */
export const RESERVED_SLUGS = new Set([
  'www',
  'app',
  'api',
  'admin',
  'mail',
  'email',
  'sites',
  'notify',
  'status',
  'help',
  'support',
  'blog',
  'docs',
  'dashboard',
  'cdn',
  'assets',
  'static',
  'dev',
  'staging',
  'test',
  'login',
  'signup',
  'signin',
  'auth',
  'register',
  'account',
  'accounts',
  'settings',
  'billing',
  'checkout',
  'payment',
  'payments',
  'invoice',
  'webhook',
  'webhooks',
  'portal',
  'console',
  'panel',
  // Protocol/infra names kept free so a customer's own DNS (mail, etc.) never collides with a site slug
  'ftp',
  'smtp',
  'pop',
  'imap',
  'mx',
  'ns1',
  'ns2',
  'autodiscover',
  'autoconfig',
  'webmail',
  'secure',
  'localhost',
  'root',
  // App emails' sending subdomain (APP_EMAIL_FROM: hello@mail.<domain>, OFFER-PLAN OF3.12; `mail` is above), the one
  // it replaced (shop, DY3.7) and names likely for it later
  'shop',
  'store',
  'orders',
  // Resend's return-path names (send.<sending domain>, rsend.<sending domain>), kept free in case the root domain
  // itself is ever verified for sending
  'send',
  'rsend',
  'resend',
  'bounce',
  'bounces',
  // The builder preview (<token>--preview.<domain>, H4.3) and future server functions
  'preview',
  'fn',
  // ORNGBOT-PLAN OB0.8: the chat assistant's popup for sites outside OrngPages (widget.<domain>)
  'widget',
  // Profanity (kept short and unambiguous; this is a subdomain filter, not content moderation)
  'fuck',
  'shit',
  'ass',
  'bitch',
  'cunt',
  'nigger',
  'faggot',
]);

/** Turns free text into a slug candidate. Doesn't enforce length or reserved-word rules — pair with `SlugSchema`. */
export function slugify(input: string): string {
  return input
    .normalize('NFKD')
    .replaceAll(/[̀-ͯ]/g, '') // strip accents
    .toLowerCase()
    .replaceAll(/[^a-z0-9]+/g, '-')
    .replaceAll(/^-+|-+$/g, '')
    .slice(0, 40)
    .replaceAll(/-+$/g, '');
}
