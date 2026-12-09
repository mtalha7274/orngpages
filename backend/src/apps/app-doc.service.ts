import {
  accessReportText,
  APP_SCHEMA_PATH,
  APP_SETTINGS_PATH,
  type AppSchema,
  AppSchemaSchema,
  type AppSettings,
  AppSettingsSchema,
  appTypesDeclaration,
  DEFAULT_APP_SETTINGS,
  GENERATED_FILES,
  isPrivateField,
  ruleSource,
  runAccessTests,
} from '@repo/shared/app';
import { Injectable } from '@nestjs/common';
import { buildUsageIndex, findUsages } from '../code/usage-index';
import { AppDbService } from './app-db.service';

export const APP_DOC_PATH = 'APP.md';
export const APP_TYPES_PATH = 'app.d.ts';

/** The kit exports for reading data. */
const KIT_DATA = ['useQuery', 'useRecord', 'useRelated', 'Price', 'Markdown', 'RecordOf'];
/** DY3.2: the store islands (browser-side platform code). */
const KIT_ISLANDS = [
  'ProductOptions',
  'AddToCart',
  'ShopSearch',
  'CartButton',
  'Cart',
  'Checkout',
  'OrderStatus',
];

function ruleWords(source: string): string {
  const trimmed = source.trim();
  if (trimmed === 'true') {
    return 'anyone';
  }
  if (trimmed === 'owner' || trimmed === 'false') {
    return trimmed === 'owner' ? 'only the owner' : 'no one';
  }
  return `anyone, when ${trimmed}`;
}

/**
 * DYNAMIC-SITES-PLAN §20.4, DY2.7: `APP.md`, what this site's backend has, written for the AI. Generated each time it's
 * read from `app/schema.json`, `app/settings.json`, the record counts and the code (who uses which collection), so it
 * can't go stale. Never stored; never buyer details or secrets.
 */
export function appDoc(
  schema: AppSchema,
  settings: AppSettings,
  counts: ReadonlyMap<string, number>,
  files: ReadonlyMap<string, string>,
): string {
  const usage = buildUsageIndex(files);
  const lines = [
    "# This site's backend",
    '',
    `Generated from ${APP_SCHEMA_PATH}, ${APP_SETTINGS_PATH}, the records and the code. Read-only: change those instead. Exact field types are in ${APP_TYPES_PATH}.`,
    '',
    '## Collections',
  ];
  for (const [name, collection] of Object.entries(schema.collections)) {
    const usedBy = findUsages(usage, { collection: name });
    lines.push(
      '',
      `### ${collection.label} (\`${name}\`): ${counts.get(name) ?? 0} records`,
      '',
      collection.pages
        ? `- A page per record at \`${collection.pages.path}\`, from \`${collection.pages.file}\`.`
        : '- No page per record.',
      ...(collection.access === undefined
        ? []
        : [`- Access preset: \`${JSON.stringify(collection.access)}\` (hand-written rules win).`]),
      `- Who can see them: ${ruleWords(ruleSource(collection, 'list', schema))}. Who can change them: ${ruleWords(ruleSource(collection, 'update', schema))}.`,
      `- Used by: ${usedBy.length > 0 ? usedBy.join(', ') : 'no page yet'}.`,
      '',
      '| Field | Type | Notes |',
      '|---|---|---|',
      ...Object.entries(collection.fields).map(([field, spec]) => {
        const notes = [
          spec.required ? 'required' : '',
          isPrivateField(spec) ? 'private: never on pages' : '',
          spec.type === 'money' ? 'whole cents' : '',
          spec.type === 'relation' ? `→ ${spec.to}${spec.many ? ' (several)' : ''}` : '',
          spec.type === 'select' || spec.type === 'multiSelect' ? spec.options.join(', ') : '',
          spec.type === 'stock' ? 'empty = not tracked' : '',
          spec.label && spec.label !== field ? `"${spec.label}"` : '',
        ].filter(Boolean);
        return `| ${field} | ${spec.type} | ${notes.join('; ')} |`;
      }),
    );
  }
  const report = accessReportText(runAccessTests(schema).report);
  lines.push(
    '',
    '## Access',
    '',
    report || 'Nothing is public.',
    '',
    '## Settings',
    '',
    `- Currency: ${settings.currency}. Timezone: ${settings.timezone}.`,
    '',
    '## Reading data in pages',
    '',
    `From @orngpages/site-kit: ${KIT_DATA.map((name) => `\`${name}\``).join(', ')}.`,
  );
  const hasStore = Object.values(schema.collections).some(
    (collection) => collection.block === 'products',
  );
  if (hasStore) {
    const placed = KIT_ISLANDS.map((name) => {
      const users = findUsages(usage, { component: name });
      return `- \`${name}\`: ${users.length > 0 ? users.join(', ') : 'not placed yet'}`;
    });
    lines.push(
      '',
      '## Store',
      '',
      "Cart, checkout and orders are built in. Buyers pay later (as the store settings say), or by card through the owner's own Stripe once the owner connects it in Settings → Store; you never see or ask for keys. Islands and where they are:",
      ...placed,
      '',
      'Store settings and orders are not in files: use update_store_settings and list_orders.',
    );
  }
  lines.push(
    '',
    '## Not set up on this site',
    '',
    '- Visitor accounts and sign-in.',
    ...(hasStore
      ? []
      : ['- A cart, checkout and orders (add_feature store).', '- Online card payments.']),
    '- Server code: there is none, and you never write any.',
  );
  return `${lines.join('\n')}\n`;
}

/** DY2.7: the read-only generated files a site with an app shows in its tree (`APP.md`, `app.d.ts`). */
@Injectable()
export class AppDocService {
  constructor(private readonly db: AppDbService) {}

  async generated(
    projectId: string,
    files: ReadonlyMap<string, string>,
  ): Promise<Map<string, string>> {
    const raw = files.get(APP_SCHEMA_PATH);
    const parsed = raw ? AppSchemaSchema.safeParse(safeJson(raw)) : null;
    if (!parsed?.success) {
      return new Map();
    }
    const settingsRaw = files.get(APP_SETTINGS_PATH);
    const settings = settingsRaw ? AppSettingsSchema.safeParse(safeJson(settingsRaw)) : null;
    const counts = await this.db.withDataScope(projectId, 'live', async (scope) => {
      const rows = (await scope.manager.query(
        `SELECT collection, count(*)::int AS n FROM app_records WHERE "projectId" = $1 AND env = $2 AND "deletedAt" IS NULL GROUP BY collection`,
        [scope.projectId, scope.env],
      )) as { collection: string; n: number }[];
      return new Map(rows.map((row) => [row.collection, row.n]));
    });
    return new Map([
      [
        APP_DOC_PATH,
        appDoc(
          parsed.data,
          settings?.success ? settings.data : DEFAULT_APP_SETTINGS,
          counts,
          files,
        ),
      ],
      [APP_TYPES_PATH, appTypesDeclaration(parsed.data)],
    ]);
  }

  /** What the AI is told when it tries to write one. */
  static refusal(path: string): string | null {
    return GENERATED_FILES.find((entry) => entry.path === path)?.message ?? null;
  }
}

function safeJson(raw: string): unknown {
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}
