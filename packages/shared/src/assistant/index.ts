/**
 * OrngBot, as OrngPages sees it. OrngBot (the chat assistant for any website, hosted at bot.orngpages.com) lives in the
 * hosted product and defines its own schemas there; the core talks to it only over its public API, like any other
 * platform (Connect with OrngBot, then `/api/v1/public/…` with the key). This module holds just what the core uses:
 * the project's Chatbot tab and its connect flow (`./chatbot`), the token the connect flow gets, and OrngBot's public
 * API as far as the Chatbot tab reads and sends it (`./public-api`). Extra fields OrngBot answers with are ignored.
 */

export * from './public-api';
export * from './connect';
export * from './chatbot';
export * from './limits';

/** Whether `host` is one of the bot's allowed domains (a domain also allows its `www.` and other subdomains). */
export function hostAllowed(host: string, allowedDomains: readonly string[]): boolean {
  const clean = host.toLowerCase().replace(/\.$/, '');
  return allowedDomains.some((domain) => clean === domain || clean.endsWith(`.${domain}`));
}
