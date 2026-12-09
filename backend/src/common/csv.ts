/**
 * CODE-EXPORT-PLAN CE6.3: one CSV cell. Text starting with = + - @ tab or CR gets a leading `'` so a spreadsheet never
 * runs it as a formula (leads and records hold text typed by visitors). Numbers and booleans as they are, objects as
 * JSON; quoted when needed.
 */
export function csvCell(value: unknown): string {
  if (value === null || value === undefined) {
    return '';
  }
  let text =
    typeof value === 'string'
      ? value
      : typeof value === 'number' || typeof value === 'boolean' || typeof value === 'bigint'
        ? String(value)
        : value instanceof Date
          ? value.toISOString()
          : JSON.stringify(value);
  if (typeof value === 'string' || typeof value === 'object') {
    if (/^[=+\-@\t\r]/.test(text)) {
      text = `'${text}`;
    }
  }
  return /[",\n\r]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}
