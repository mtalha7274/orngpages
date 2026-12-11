/** BullMQ queue names (BACKEND-PLAN §1, §8 B1.5.2). Processors register only in `WorkerModule`. */
export const QUEUE_NAMES = {
  publishing: 'publishing',
  domains: 'domains',
  notifications: 'notifications',
  ai: 'ai',
  billing: 'billing',
  assets: 'assets',
  chat: 'chat',
  agent: 'agent',
  /** MCP-SERVER-PLAN 4.5: screenshots an outside AI tool asks for; the api asks and waits, the worker (Chromium) shoots. */
  mcp: 'mcp',
  /** SIGNUP-ABUSE-PLAN: the disposable-domain list refresh, MX rechecks and unverified-account cleanup. */
  accounts: 'accounts',
  /** DYNAMIC-SITES-PLAN DY2.4: re-rendering live pages when a site's records change. */
  apps: 'apps',
  /** DY3: store orders (buyer and owner emails, stock-driven page refreshes, unconfirmed-order expiry). */
  store: 'store',
  /** DY4: card payments with the owner's Stripe. The `apps` process asks and waits; the worker holds the keys. */
  payments: 'payments',
  /** OFFER-PLAN: app email metering, safety ceilings and allowance warnings (OF3, OF6). */
  usage: 'usage',
  /** OFFER-PLAN OF7: deleting projects 90 days after a plan ends, or on a Free account inactive for 12 months. */
  retention: 'retention',
  /** ANALYTICS-SEO-PLAN AS2.3: moving visit counters from Redis into the daily rollups. */
  analytics: 'analytics',
  /** RE-ENGAGEMENT-PLAN RE0: the hourly sweep that sends reminders and the monthly report. */
  engagement: 'engagement',
  /** ORNGBOT-PLAN §8: the chat assistant's memory (crawls, live sources, files) and its retention. */
  assistant: 'assistant',
  /** ORNGBOT-FEATURES-PLAN BF11: bots' webhooks (new leads, finished conversations), apart from slow crawls. */
  assistantWebhooks: 'assistant-webhooks',
  /** ORNGBOT-APP-PLAN BA7.4: OrngPages projects sending their pages to OrngBot through its public API. */
  integrations: 'integrations',
  /** CODE-EXPORT-PLAN CE5.6, CE5.7: pushes to GitHub (batched per project) and GitHub's webhook events. */
  github: 'github',
  /** SELF-HOSTED-TO-HOSTED OS6.5: building an export file, reading an import into a project, and their clean-up. */
  packages: 'packages',
} as const;

export type QueueName = (typeof QUEUE_NAMES)[keyof typeof QUEUE_NAMES];
