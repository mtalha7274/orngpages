/** DYNAMIC-SITES-PLAN: sites as apps. The app definition (`app/*.json`), the rule language and the AI's limits. */
export * from './access';
export * from './ai';
export * from './access-presets';
export * from './api';
export * from './capabilities';
export * from './data-link';
export * from './data-mode';
export * from './intent';
export * from './requirements';
export * from './runtime';
export * from './agent-rules';
export * from './records';
export * from './render-data';
export * from './rules';
export * from './schema';
export * from './scrub';
export * from './seed';
export * from './settings';
export * from './store';

import type { AppAi } from './ai';
import type { AppAuth, AppActions } from './runtime';
import type { AppSchema } from './schema';
import type { AppSettings } from './settings';

/** A version's app definition, as built and as published with a deployment (`deployments.appDefinition`). */
export interface AppDefinition {
  schema: AppSchema | null;
  auth?: AppAuth;
  actions?: AppActions;
  /** AI-KEYS-PLAN AK3.2: the app's AI tasks (`app/ai.json`). */
  ai?: AppAi;
  settings: AppSettings;
}

/** The app definition's files a site may have (DY1.1). Later phases add `app/auth.json` and the rest (§4). */
export const APP_FILES = [
  'app/schema.json',
  'app/settings.json',
  'app/auth.json',
  'app/actions.json',
  'app/ai.json',
] as const;
