/** ORNGBOT-APP-PLAN BA7.4: the `integrations` queue's jobs. Producers in the api and worker, the processor in the worker. */
export const ORNGBOT_JOBS = {
  /** After a publish or a connect: the project's published pages into the connected bot's memory. */
  syncMemory: 'orngbot-sync-memory',
  /** ORNGBOT-PARTNER-PLAN PK3.1: every few minutes, new leads of the projects with AI on into their Leads. */
  leadsSweep: 'orngbot-leads-sweep',
  /** ORNGBOT-CONNECT-PLAN OC2.10: a key OrngPages let go of without Disconnect (a move, a purge), given back. */
  revokeKey: 'orngbot-revoke-key',
} as const;

/** The form key bot leads carry in the project's Leads (`contact-form:ai-chat`). */
export const AI_CHAT_FORM_KEY = 'ai-chat';

export interface OrngBotSyncJob {
  projectId: string;
}

/** The external id OrngPages gives a page in OrngBot's memory: `orngpages:<projectId>:<path>`. */
export const pageExternalId = (projectId: string, path: string) => `orngpages:${projectId}:${path}`;
export const externalPrefix = (projectId: string) => `orngpages:${projectId}:`;
