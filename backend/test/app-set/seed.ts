import type { JsonObject } from './harness';

/**
 * J12: checks an app's `app/seed.json` against its `app/schema.json`, in the format of 03-platform.md 5.3 (J4 loads
 * it): `{ "<collection>": [rows] }`, a row's `$key` names it, `"$<key>"` links to another row (or to a demo person:
 * `$me` is whoever views the preview, other unknown keys are demo people), `"$<collection>.<n>"` to a row by position,
 * `pexels:<query>` is a photo. Returns the problems, one line each.
 */
export function seedProblems(seedText: string, schemaText: string): string[] {
  const problems: string[] = [];
  const seed = JSON.parse(seedText) as Record<string, JsonObject[]>;
  const schema = JSON.parse(schemaText) as {
    collections: Record<
      string,
      {
        fields: Record<
          string,
          { type: string; options?: string[]; to?: string; required?: boolean }
        >;
      }
    >;
  };
  const keys = new Map<string, string>();
  for (const [collection, rows] of Object.entries(seed)) {
    for (const row of rows) {
      if (typeof row.$key === 'string') {
        if (keys.has(row.$key)) problems.push(`$${row.$key} is used twice`);
        keys.set(row.$key, collection);
      }
    }
  }
  for (const [collection, rows] of Object.entries(seed)) {
    const definition = schema.collections[collection];
    if (!definition) {
      problems.push(`${collection} isn't a collection in app/schema.json`);
      continue;
    }
    for (const [index, row] of rows.entries()) {
      const at = `${collection}[${index}]`;
      for (const [name, field] of Object.entries(definition.fields)) {
        if (field.required && !(name in row))
          problems.push(`${at} has no ${name}, which is required`);
      }
      for (const [name, value] of Object.entries(row)) {
        if (name === '$key') continue;
        const field = definition.fields[name];
        if (!field) {
          problems.push(`${at}.${name} isn't a field of ${collection}`);
          continue;
        }
        if (typeof value === 'string' && value.startsWith('$')) {
          const target = keys.get(value.slice(1));
          if (field.type === 'relation' && target !== field.to) {
            problems.push(`${at}.${name} links ${value}, which isn't a ${field.to} row`);
          }
          continue;
        }
        if (
          (field.type === 'select' && !field.options?.includes(String(value))) ||
          (field.type === 'multiSelect' &&
            !(
              Array.isArray(value) &&
              value.every((option) => field.options?.includes(String(option)))
            ))
        ) {
          problems.push(
            `${at}.${name} = ${JSON.stringify(value)} isn't one of ${field.options?.join(', ')}`,
          );
        }
        if (['integer', 'money', 'stock'].includes(field.type) && !Number.isInteger(value)) {
          problems.push(`${at}.${name} should be a whole number`);
        }
        if (field.type === 'number' && typeof value !== 'number')
          problems.push(`${at}.${name} should be a number`);
        if (field.type === 'boolean' && typeof value !== 'boolean')
          problems.push(`${at}.${name} should be true or false`);
        if (field.type === 'date' && !/^\d{4}-\d{2}-\d{2}$/.test(String(value)))
          problems.push(`${at}.${name} should be YYYY-MM-DD`);
        if (field.type === 'time' && !/^\d{2}:\d{2}$/.test(String(value)))
          problems.push(`${at}.${name} should be HH:MM`);
        if (field.type === 'datetime' && Number.isNaN(Date.parse(String(value))))
          problems.push(`${at}.${name} should be an ISO time`);
        const photos =
          field.type === 'image' ? [value] : field.type === 'images' ? (value as unknown[]) : [];
        for (const photo of photos) {
          if (
            !String(photo).startsWith('pexels:') &&
            !String(photo).startsWith('https://images.pexels.com/')
          ) {
            problems.push(`${at}.${name} has a photo that isn't from Pexels`);
          }
        }
      }
    }
  }
  return problems;
}
