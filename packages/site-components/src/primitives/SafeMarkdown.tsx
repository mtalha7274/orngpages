import { parseCtaTarget } from '@repo/shared';
import type { ReactNode } from 'react';
import { cx } from '../utils/cx';

const HTML_TAG = /<\/?[a-z!][^>]*>/gi;
const INLINE = /\[([^\]]+)\]\(([^)\s]+)\)|\*\*([^*]+)\*\*|\*([^*]+)\*|_([^_]+)_/;
const BULLET = /^\s*[-*]\s+/;
const NUMBERED = /^\s*\d+[.)]\s+/;

function renderLink(text: string, href: string, key: string): ReactNode {
  const target = parseCtaTarget(href);
  // Only web, email and phone links; anything else stays plain text.
  if (!target || target.kind === 'section') {
    return <span key={key}>{text}</span>;
  }
  return (
    <a key={key} href={href} rel={target.kind === 'url' ? 'noopener nofollow' : undefined}>
      {text}
    </a>
  );
}

function renderInline(text: string, keyPrefix: string): ReactNode[] {
  const nodes: ReactNode[] = [];
  let rest = text;
  let counter = 0;
  while (rest) {
    const match = INLINE.exec(rest);
    if (!match) {
      nodes.push(rest);
      break;
    }
    if (match.index > 0) {
      nodes.push(rest.slice(0, match.index));
    }
    const key = `${keyPrefix}.${counter}`;
    counter += 1;
    const [whole, linkText, href, bold, italicStar, italicUnderscore] = match;
    if (linkText !== undefined && href !== undefined) {
      nodes.push(renderLink(linkText, href, key));
    } else if (bold !== undefined) {
      nodes.push(<strong key={key}>{renderInline(bold, key)}</strong>);
    } else {
      nodes.push(<em key={key}>{italicStar ?? italicUnderscore}</em>);
    }
    rest = rest.slice(match.index + whole.length);
  }
  return nodes;
}

function renderList(lines: string[], marker: RegExp, key: string, ordered: boolean): ReactNode {
  const items: ReactNode[] = [];
  let counter = 0;
  for (const line of lines) {
    const itemKey = `${key}.${counter}`;
    counter += 1;
    items.push(<li key={itemKey}>{renderInline(line.replace(marker, ''), itemKey)}</li>);
  }
  return ordered ? <ol key={key}>{items}</ol> : <ul key={key}>{items}</ul>;
}

function renderBlock(block: string, key: string): ReactNode {
  const lines = block.split('\n');
  if (lines.every((line) => BULLET.test(line))) {
    return renderList(lines, BULLET, key, false);
  }
  if (lines.every((line) => NUMBERED.test(line))) {
    return renderList(lines, NUMBERED, key, true);
  }
  const children: ReactNode[] = [];
  let counter = 0;
  for (const line of lines) {
    const lineKey = `${key}.${counter}`;
    if (counter > 0) {
      children.push(<br key={`${lineKey}.br`} />);
    }
    counter += 1;
    children.push(...renderInline(line, lineKey));
  }
  return <p key={key}>{children}</p>;
}

/** Bold, italic, links and lists rendered as React elements. HTML is stripped, never injected (F3.3.3). */
export function SafeMarkdown({ source, className }: { source: string; className?: string }) {
  const blocks = source
    .replaceAll(HTML_TAG, '')
    .split(/\n{2,}/)
    .map((block) => block.trim())
    .filter(Boolean);
  const rendered: ReactNode[] = [];
  let counter = 0;
  for (const block of blocks) {
    rendered.push(renderBlock(block, `b${counter}`));
    counter += 1;
  }
  return <div className={cx('prose', className)}>{rendered}</div>;
}
