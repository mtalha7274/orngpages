import type { z } from 'zod';
import type { SiteSettings } from '../site-settings';

/** Where a section may sit on the page (enforced by the page editor, B5.4). */
export type SectionPosition = 'first' | 'last' | 'any';

export interface VariantMeta {
  label: string;
  /** Tells the AI when this variant fits. */
  aiDescription: string;
}

/**
 * Generic over the schema (not the content type) so content types always come from the schema, and default content
 * is checked against them with literal types intact.
 */
export interface SectionDefinition<
  TType extends string = string,
  TVariant extends string = string,
  TSchema extends z.ZodType = z.ZodType,
> {
  type: TType;
  label: string;
  aiDescription: string;
  variants: Readonly<Record<TVariant, VariantMeta>>;
  defaultVariant: NoInfer<TVariant>;
  /** Content shared by every variant. */
  schema: TSchema;
  /** Stricter schemas for variants that need more (e.g. a photo). */
  variantSchemas?: Partial<Readonly<Record<NoInfer<TVariant>, z.ZodType<z.output<TSchema>>>>>;
  minPerPage: number;
  /** null = no limit */
  maxPerPage: number | null;
  position: SectionPosition;
  /** Starter content from the business facts. Omitted when a section can't exist without the owner's photos. */
  defaultContent?: (settings: SiteSettings) => z.output<TSchema>;
}

export function defineSection<
  const TType extends string,
  TVariant extends string,
  TSchema extends z.ZodType,
>(
  definition: SectionDefinition<TType, TVariant, TSchema>,
): SectionDefinition<TType, TVariant, TSchema> {
  return definition;
}

export function contentSchemaFor(definition: SectionDefinition, variant: string): z.ZodType {
  return definition.variantSchemas?.[variant] ?? definition.schema;
}
