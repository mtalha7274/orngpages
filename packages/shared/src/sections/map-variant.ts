import { z } from 'zod';
import { contentSchemaFor, type SectionDefinition } from './define';

/**
 * Best-effort content carry-over when switching a section's variant (B5.1.6, used by `change_section_variant`
 * in B9). Fields the target variant's schema doesn't know about are dropped; fields it needs that the source
 * didn't have are left absent rather than synthesized (there's no sensible default for e.g. a required
 * photo) — the normal section validation step surfaces exactly what's still missing. Only the target variant
 * matters for this, so unlike the source-of-truth signature in BACKEND-PLAN §5.1.6, there's no `from` param.
 */
export function mapContentToVariant(
  definition: SectionDefinition,
  to: string,
  content: unknown,
): unknown {
  const targetSchema = contentSchemaFor(definition, to);
  // Already valid for the target variant (e.g. going to a *less* strict variant): nothing to drop.
  const alreadyValid = targetSchema.safeParse(content);
  if (alreadyValid.success) {
    return alreadyValid.data;
  }
  const targetKeys = shapeKeysOf(targetSchema);
  if (!targetKeys || typeof content !== 'object' || content === null) {
    return content;
  }
  return Object.fromEntries(Object.entries(content).filter(([key]) => targetKeys.has(key)));
}

function shapeKeysOf(schema: z.ZodType): Set<string> | null {
  return schema instanceof z.ZodObject ? new Set(Object.keys(schema.shape)) : null;
}
