/** Keywords some providers choke on in a function's parameter schema (Gemini answers a call against a `pattern`
 * with `MALFORMED_FUNCTION_CALL` and no content). Validation still happens server-side against the tool's full
 * zod schema in `runTool`, so dropping them here only changes what the model is shown, never what's accepted. */
const DROPPED_KEYWORDS = new Set([
  'pattern',
  'format',
  '$schema',
  'propertyNames',
  'contentEncoding',
]);

const KNOWN_PATTERNS: Record<string, string> = {
  '^#[0-9a-f]{6}$': 'a hex color like #f4a261 (six lowercase hex digits)',
};

/** The model-facing JSON Schema for a tool: provider-safe, with any dropped `pattern` described in words. */
export function toModelSchema(schema: unknown): unknown {
  if (Array.isArray(schema)) {
    return schema.map(toModelSchema);
  }
  if (!schema || typeof schema !== 'object') {
    return schema;
  }
  const record = schema as Record<string, unknown>;
  const result: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(record)) {
    if (!DROPPED_KEYWORDS.has(key)) {
      result[key] = toModelSchema(value);
    }
  }
  const pattern = typeof record.pattern === 'string' ? record.pattern : null;
  if (pattern) {
    const hint = KNOWN_PATTERNS[pattern] ?? `a value matching ${pattern}`;
    const description = typeof record.description === 'string' ? `${record.description} ` : '';
    result.description = `${description}Must be ${hint}.`;
  }
  return result;
}
