import { PRODUCT_NAME } from '@repo/shared';

/** CE5.5: the trailer that tells which saved version a commit holds (`OrngPages-Version: <versionId>`). */
export const VERSION_TRAILER = `${PRODUCT_NAME.replace(/[^A-Za-z0-9]+/g, '-')}-Version`;

const MAX_LISTED = 20;

function firstLine(text: string): string {
  const line = text.trim().split('\n')[0]!.trim();
  return line.length > 72 ? `${line.slice(0, 71)}…` : line;
}

/**
 * CE5.5: one version's summary as the subject; several batched versions as a count and a list (oldest first). The
 * trailer names the head version.
 */
export function commitMessage(summaries: readonly string[], headVersionId: string): string {
  const lines = summaries.map(firstLine).filter(Boolean);
  const subject =
    lines.length === 0
      ? `Update from ${PRODUCT_NAME}`
      : lines.length === 1
        ? lines[0]!
        : `${lines.length} changes from ${PRODUCT_NAME}`;
  const listed = lines.length > 1 ? lines.slice(-MAX_LISTED).map((line) => `- ${line}`) : [];
  if (lines.length > MAX_LISTED) listed.unshift(`- and ${lines.length - MAX_LISTED} earlier`);
  return [
    subject,
    '',
    ...(listed.length ? [...listed, ''] : []),
    `${VERSION_TRAILER}: ${headVersionId}`,
  ].join('\n');
}
