import { z } from 'zod';

/**
 * CLONE-IMPORT-PLAN AF1.1, admin features (you, 2026-12-07): features our team switches in the admin's Features page.
 * Each has a switch for everyone (stored in `platform_settings`, `defaultForEveryone` until it's first set) and two
 * account lists: while it's on for everyone, accounts on its "off" list don't have it; while it's off, accounts on its
 * "on" list do. The most important first.
 */
export const ACCOUNT_FEATURES = {
  /** MCP-FIRST-PLAN MF0.1: the builder's own AI chat (and, hosted, templates). Off: owners build with their own AI. */
  builderChat: {
    name: 'Builder AI chat',
    description:
      "The builder's own AI chat (it needs an AI key). Off, the default: owners build with their own AI.",
    // YOUR-AI-PLAN YA6.2 (YA0.8): off until turned on; the hosted product pins its own setting.
    defaultForEveryone: false,
  },
  /** MCP-SERVER-PLAN MC2: connect the owner's own AI apps (ChatGPT, Claude, Gemini, Cursor...) over MCP. */
  mcp: {
    name: 'Connect AI tools',
    description: 'Owners connect their own AI apps to build, check and publish their projects.',
    defaultForEveryone: true,
  },
  /** EXTERNAL-BACKEND-PLAN EB2.5: a project's data, sign-in and functions in the owner's own Supabase project. */
  supabase: {
    name: 'Supabase backend',
    description:
      'Owners connect their own Supabase project; their connected AI builds the database, sign-in and functions in it.',
    defaultForEveryone: false,
  },
  /**
   * EXTERNAL-BACKEND-PLAN EB8 (you, 2026-12-21): our own database, visitor sign-in and file storage. Off: new projects
   * keep all that on the owner's Supabase; a project that already uses ours keeps it (`usesBuiltInBackend`).
   */
  builtInBackend: {
    name: 'Built-in database, sign-in and files',
    description:
      "Our own database, visitor sign-in and file storage. Off: new projects use the owner's Supabase instead (switch Supabase backend on too); projects already using ours keep it.",
    defaultForEveryone: true,
  },
  /** Hosted only (OPEN-SOURCE-PLAN OS0.5): not listed in a self-hosted admin. */
  clone: {
    name: 'Clone a website',
    description: 'Paste a link to a site and get a new project that copies it.',
    defaultForEveryone: false,
    hostedOnly: true,
  },
} as const satisfies Record<
  string,
  { name: string; description: string; defaultForEveryone: boolean; hostedOnly?: true }
>;

export type AccountFeature = keyof typeof ACCOUNT_FEATURES;
export const ACCOUNT_FEATURE_IDS = Object.keys(ACCOUNT_FEATURES) as AccountFeature[];
export const AccountFeatureSchema = z.enum(
  ACCOUNT_FEATURE_IDS as [AccountFeature, ...AccountFeature[]],
);

/** Where a feature's switch for everyone is kept (the AI chat's key predates the others). */
export function featureSettingKey(feature: AccountFeature): string {
  return feature === 'builderChat' ? 'builderChat.enabled' : `feature.${feature}.everyone`;
}

/** Whether one account has a feature: the switch for everyone, unless the account is on the other list. */
export function featureOn(
  feature: AccountFeature,
  everyone: boolean,
  account: { features: readonly string[]; featuresOff: readonly string[] },
): boolean {
  return everyone ? !account.featuresOff.includes(feature) : account.features.includes(feature);
}

/** Every feature one account has, given each feature's switch for everyone. */
export function featuresOf(
  everyone: Readonly<Record<AccountFeature, boolean>>,
  account: { features: readonly string[]; featuresOff: readonly string[] },
): AccountFeature[] {
  return ACCOUNT_FEATURE_IDS.filter((id) => featureOn(id, everyone[id], account));
}
