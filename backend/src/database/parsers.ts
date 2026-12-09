import { Logger } from '@nestjs/common';
import {
  contentSchemaFor,
  getSectionDefinition,
  SiteSettingsSchema,
  ThemeSchema,
  type SectionContent,
  type SectionType,
  type SiteSettings,
  type Theme,
} from '@repo/shared';
import type { z } from 'zod';

const logger = new Logger('database');

/**
 * Read boundary for `jsonb` columns (B2.2.2): re-validates what TypeORM hands back against the shared zod
 * schema, since the column itself is only as trustworthy as whatever wrote it (a hand-rolled migration, a
 * bug in an older app version, …). Invalid rows are logged and quarantined (returned as `null`) instead of
 * throwing, so one bad row can't take down a whole list endpoint.
 */
function parseJsonColumn<T>(
  schema: z.ZodType<T>,
  value: unknown,
  context: Record<string, unknown>,
): T | null {
  const result = schema.safeParse(value);
  if (result.success) {
    return result.data;
  }
  logger.warn(
    `Quarantined invalid ${JSON.stringify(context)}: ${result.error.issues.map((issue) => issue.message).join('; ')}`,
  );
  return null;
}

export function parseTheme(value: unknown, context: Record<string, unknown> = {}): Theme | null {
  return parseJsonColumn(ThemeSchema, value, { column: 'theme', ...context });
}

export function parseSiteSettings(
  value: unknown,
  context: Record<string, unknown> = {},
): SiteSettings | null {
  return parseJsonColumn(SiteSettingsSchema, value, { column: 'siteSettings', ...context });
}

/** Validates `PageSection.content` against `registry[type].schema` for its variant (B2.2.2). */
export function parseSectionContent(
  type: SectionType,
  variant: string,
  value: unknown,
  context: Record<string, unknown> = {},
): SectionContent | null {
  const definition = getSectionDefinition(type);
  if (!Object.hasOwn(definition.variants, variant)) {
    logger.warn(
      `Quarantined section with unknown variant "${variant}" for type "${type}": ${JSON.stringify(context)}`,
    );
    return null;
  }
  return parseJsonColumn(
    contentSchemaFor(definition, variant) as z.ZodType<SectionContent>,
    value,
    {
      column: 'content',
      type,
      variant,
      ...context,
    },
  );
}
