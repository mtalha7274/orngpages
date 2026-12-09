/** Quote every value and neutralize spreadsheet formulas in user-supplied text. */
export function csvCell(value: unknown): string {
  let text =
    value === null || value === undefined
      ? ''
      : typeof value === 'object'
        ? JSON.stringify(value)
        : typeof value === 'string'
          ? value
          : typeof value === 'number' || typeof value === 'boolean' || typeof value === 'bigint'
            ? value.toString()
            : '';
  if (typeof value === 'string' && /^[\s]*[=+@-]/.test(text)) text = `'${text}`;
  return `"${text.replaceAll('"', '""')}"`;
}

/** Export the full filtered result, including pages that haven't been visited. */
export async function downloadTableCsv(
  filename: string,
  headers: string[],
  fetchPage: (offset: number) => Promise<{ rows: unknown[][]; total: number }>,
) {
  const lines = [headers.map(csvCell).join(',')];
  let offset = 0;
  let total = Infinity;
  while (offset < total) {
    // eslint-disable-next-line no-await-in-loop -- Each result determines the next offset and whether more rows exist.
    const result = await fetchPage(offset);
    total = result.total;
    lines.push(...result.rows.map((row) => row.map(csvCell).join(',')));
    if (result.rows.length === 0) break;
    offset += result.rows.length;
  }
  const url = URL.createObjectURL(
    new Blob(['\uFEFF', lines.join('\r\n')], { type: 'text/csv;charset=utf-8' }),
  );
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  setTimeout(URL.revokeObjectURL.bind(URL, url), 1000);
}
