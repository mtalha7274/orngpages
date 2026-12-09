import type { ContentMigration } from './types';

const DEFAULT_CONSENT_TEXT = "We'll only use your details to respond to your request.";

/** B14.5.2: backfills the new `consentText` field onto every existing `contact-form` section so already-
 * published sites pick up the consent line without an owner having to touch anything. */
const migration: ContentMigration = {
  fromVersion: 1,
  type: 'contact-form',
  migrate(content: unknown): unknown {
    const record = content as Record<string, unknown>;
    if (typeof record.consentText === 'string') {
      return record;
    }
    return { ...record, consentText: DEFAULT_CONSENT_TEXT };
  },
};

export default migration;
