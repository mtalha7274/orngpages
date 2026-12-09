// oxlint-disable react/no-array-index-key -- a static render of text: its parts have no identity but their place
import type { ReactNode } from 'react';

/**
 * DYNAMIC-SITES-PLAN §4.1, DY2.2: renders a `markdown` field (a product description) safely: React elements only, never
 * HTML from the text. Paragraphs, headings (as h2–h4: the page has its own h1), bullet and numbered lists, **bold**,
 * *italic*, `code` and links to https:, mailto:, tel: or a page of the site.
 */

const SAFE_HREF = /^(?:https:\/\/|mailto:|tel:|\/(?!\/))/i;
const INLINE = /(\*\*[^*]+\*\*|\*[^*\s][^*]*\*|_[^_\s][^_]*_|`[^`]+`|\[[^\]]+\]\([^)\s]+\))/g;

function inline(text: string, keyPrefix: string): ReactNode[] {
  return text.split(INLINE).map((part, index) => {
    const key = `${keyPrefix}-${index}`;
    if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
      return <strong key={key}>{part.slice(2, -2)}</strong>;
    }
    if (
      (part.startsWith('*') || part.startsWith('_')) &&
      part.length > 2 &&
      part.endsWith(part[0]!)
    ) {
      return <em key={key}>{part.slice(1, -1)}</em>;
    }
    if (part.startsWith('`') && part.endsWith('`') && part.length > 2) {
      return <code key={key}>{part.slice(1, -1)}</code>;
    }
    const link = /^\[([^\]]+)\]\(([^)\s]+)\)$/.exec(part);
    if (link) {
      const href = link[2]!;
      return SAFE_HREF.test(href) ? (
        <a
          key={key}
          href={href}
          {...(href.startsWith('https:') ? { rel: 'noopener noreferrer' } : {})}
        >
          {link[1]}
        </a>
      ) : (
        link[1]
      );
    }
    return part;
  });
}

function withBreaks(lines: string[], keyPrefix: string): ReactNode[] {
  return lines.flatMap((line, index) => [
    ...(index > 0 ? [<br key={`${keyPrefix}-br-${index}`} />] : []),
    ...inline(line, `${keyPrefix}-${index}`),
  ]);
}

export function Markdown({
  text,
  className,
}: {
  text: string | null | undefined;
  className?: string;
}) {
  if (!text || text.trim() === '') {
    return null;
  }
  const blocks = text
    .replaceAll('\r\n', '\n')
    .trim()
    .split(/\n\s*\n/);
  const children = blocks.map((block, index) => {
    const lines = block
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean);
    const key = `b${index}`;
    const heading = /^(#{1,3})\s+(.*)$/.exec(lines[0] ?? '');
    if (heading && lines.length === 1) {
      const level = heading[1]!.length;
      const content = inline(heading[2]!, key);
      return level === 1 ? (
        <h2 key={key}>{content}</h2>
      ) : level === 2 ? (
        <h3 key={key}>{content}</h3>
      ) : (
        <h4 key={key}>{content}</h4>
      );
    }
    if (lines.every((line) => /^[-*]\s+/.test(line))) {
      return (
        <ul key={key}>
          {lines.map((line, item) => (
            <li key={`${key}-${item}`}>{inline(line.replace(/^[-*]\s+/, ''), `${key}-${item}`)}</li>
          ))}
        </ul>
      );
    }
    if (lines.every((line) => /^\d+[.)]\s+/.test(line))) {
      return (
        <ol key={key}>
          {lines.map((line, item) => (
            <li key={`${key}-${item}`}>
              {inline(line.replace(/^\d+[.)]\s+/, ''), `${key}-${item}`)}
            </li>
          ))}
        </ol>
      );
    }
    return <p key={key}>{withBreaks(lines, key)}</p>;
  });
  return <div className={['prose', className].filter(Boolean).join(' ')}>{children}</div>;
}
