import type { CodeDiagnostic, CodeSaveConfirmation, CodeSaveWarning } from '@repo/shared';
import {
  type AccessReport,
  type AppSchema,
  AppSchemaSchema,
  runAccessTests,
  scrubSecrets,
} from '@repo/shared/app';

/**
 * CODE-EXPORT-PLAN CE1.17–CE1.19: what an owner's hand save in the Code view is checked for beyond the build gate.
 * Pure functions; the controller reads the files and counts records.
 */

export const APP_SCHEMA_FILE = 'app/schema.json';
export const APP_AUTH_FILE = 'app/auth.json';

/** CE1.19: one warning per written file that holds something shaped like a secret key (saved anyway). */
export function secretWarnings(written: ReadonlyMap<string, string>): CodeSaveWarning[] {
  return [...written]
    .filter(([, content]) => scrubSecrets(content).found)
    .map(([file]) => ({
      file,
      code: 'SECRET_LIKE' as const,
      message:
        "This looks like a secret key: anyone who sees your site's code, or your GitHub repo, can read it. Put it in Secrets instead.",
    }));
}

function parseSchema(text: string | undefined): AppSchema | null {
  if (text === undefined) return null;
  try {
    const parsed = AppSchemaSchema.safeParse(JSON.parse(text));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

function parseJson(text: string | undefined): Record<string, unknown> | null {
  if (text === undefined) return null;
  try {
    const value = JSON.parse(text) as unknown;
    return value && typeof value === 'object' && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

const fieldKey = (entry: { collection: string; field: string }) =>
  `${entry.collection}.${entry.field}`;

const emptyReport: AccessReport = { public: [], ownerOnly: [], privateFields: [] };

/** What a save does to `app/schema.json` and `app/auth.json`, before counting records. */
export interface AccessChange {
  details: string[];
  /** Collections that disappear (removed or renamed): their records stop showing. Counted by the caller. */
  removedCollections: { name: string; label: string; renamedTo: string | null }[];
}

/**
 * CE1.18: who can see data before and after (the access report), collections and fields that disappear, and sign-in
 * setting changes. Null when nothing that matters changes, or when the new schema doesn't parse (the build refuses it).
 */
export function accessChange(
  before: ReadonlyMap<string, string>,
  after: ReadonlyMap<string, string>,
): AccessChange | null {
  const details: string[] = [];
  const removedCollections: AccessChange['removedCollections'] = [];
  const schemaText = { before: before.get(APP_SCHEMA_FILE), after: after.get(APP_SCHEMA_FILE) };
  if (schemaText.before !== schemaText.after) {
    const old = parseSchema(schemaText.before);
    const next = parseSchema(schemaText.after);
    if (schemaText.after !== undefined && !next) {
      return null;
    }
    const was = old ? runAccessTests(old).report : emptyReport;
    const now = next ? runAccessTests(next).report : emptyReport;
    const wasPublic = new Map(was.public.map((entry) => [entry.collection, entry]));
    const nowPublic = new Map(now.public.map((entry) => [entry.collection, entry]));
    for (const entry of now.public) {
      const previous = wasPublic.get(entry.collection);
      if (!previous) {
        details.push(
          `Anyone can now see: ${entry.label}${entry.filter ? ` (when ${entry.filter})` : ''}.`,
        );
      } else if (previous.filter !== entry.filter) {
        details.push(
          `Anyone can now see ${entry.label} ${entry.filter ? `when ${entry.filter}` : '(all of them)'}, before ${previous.filter ? `when ${previous.filter}` : 'all of them'}.`,
        );
      }
    }
    for (const entry of was.public) {
      if (!nowPublic.has(entry.collection) && next?.collections[entry.collection]) {
        details.push(`Only you can see now: ${entry.label}.`);
      }
    }
    const nowPrivate = new Set(now.privateFields.map(fieldKey));
    for (const entry of was.privateFields) {
      // The report names a field by its label when it has one.
      const field = Object.entries(next?.collections[entry.collection]?.fields ?? {}).some(
        ([name, spec]) => (spec.label ?? name) === entry.field,
      );
      if (!nowPrivate.has(fieldKey(entry)) && field && nowPublic.has(entry.collection)) {
        details.push(`Anyone can now see the ${entry.field} of ${entry.label.toLowerCase()}.`);
      }
    }
    for (const [name, collection] of Object.entries(old?.collections ?? {})) {
      const kept = next?.collections[name];
      if (!kept) {
        const renamedTo =
          Object.entries(next?.collections ?? {}).find(
            ([other, candidate]) =>
              !old?.collections[other] && candidate.label === collection.label,
          )?.[0] ?? null;
        removedCollections.push({ name, label: collection.label, renamedTo });
        continue;
      }
      const gone = Object.keys(collection.fields).filter((field) => !kept.fields[field]);
      if (gone.length > 0) {
        details.push(
          `${collection.label}: ${gone.join(', ')} ${gone.length === 1 ? 'is' : 'are'} removed, so what's stored there won't show any more.`,
        );
      }
    }
  }
  const authText = { before: before.get(APP_AUTH_FILE), after: after.get(APP_AUTH_FILE) };
  if (authText.before !== authText.after) {
    const old = parseJson(authText.before);
    const next = parseJson(authText.after);
    if (old && !next && authText.after === undefined) {
      details.push('The sign-in settings (app/auth.json) are removed.');
    } else if (next) {
      const changed = [...new Set([...Object.keys(old ?? {}), ...Object.keys(next)])].filter(
        (field) => JSON.stringify(old?.[field]) !== JSON.stringify(next[field]),
      );
      if (changed.length > 0) {
        details.push(`The sign-in settings change: ${changed.join(', ')}.`);
      }
    }
  }
  return details.length > 0 || removedCollections.length > 0
    ? { details, removedCollections }
    : null;
}

/** CE1.18: the owner's confirmation, with record counts for collections that disappear. */
export function accessConfirmation(
  change: AccessChange,
  counts: ReadonlyMap<string, number>,
): CodeSaveConfirmation {
  const removed = change.removedCollections.map(({ name, label, renamedTo }) => {
    const count = counts.get(name);
    const records = count === undefined ? 'Its records' : `${count} ${label.toLowerCase()}`;
    return renamedTo
      ? `${label} is renamed from ${name} to ${renamedTo}: ${records} won't show any more.`
      : `${label} is removed: ${records} won't show any more.`;
  });
  return {
    message:
      'This save changes who can see your data. Check the changes, then save again to confirm.',
    details: [...change.details, ...removed],
  };
}

/** CE1.17: build messages that name agent tools, reworded for an owner saving by hand. */
const OWNER_WORDING: [RegExp, string][] = [
  [
    /pick the heading and body font with update_theme/g,
    'set the heading and body font in theme.json',
  ],
  [/; say so to the owner instead of adding a client/g, ''],
  [/added by the owner in Settings/g, 'added in Settings'],
  [/the owner connects Stripe in Settings/g, 'connect Stripe in Settings'],
];

export function ownerWording(diagnostics: CodeDiagnostic[]): CodeDiagnostic[] {
  return diagnostics.map((diagnostic) => ({
    ...diagnostic,
    message: OWNER_WORDING.reduce(
      (message, [pattern, replacement]) => message.replace(pattern, replacement),
      diagnostic.message,
    ),
  }));
}
