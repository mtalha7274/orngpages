import type { ReactNode } from 'react';
import { useSiteRender } from '../context';
import { cx } from '../utils/cx';

interface SectionHeadingProps {
  sectionId: string;
  id?: string;
  className?: string;
  children: ReactNode;
}

/** A section's main heading: the page's only <h1> when this section owns the page title, otherwise an <h2>. */
export function SectionHeading({ sectionId, id, className, children }: SectionHeadingProps) {
  const { pageTitleSectionId } = useSiteRender();
  const Tag = pageTitleSectionId === sectionId ? 'h1' : 'h2';
  return (
    <Tag id={id} className={className}>
      {children}
    </Tag>
  );
}

export function Heading({
  level,
  className,
  children,
}: {
  level: 3 | 4;
  className?: string;
  children: ReactNode;
}) {
  const Tag = level === 3 ? 'h3' : 'h4';
  return <Tag className={className}>{children}</Tag>;
}

export function Text({
  tone,
  className,
  children,
}: {
  tone?: 'muted' | 'lead';
  className?: string;
  children: ReactNode;
}) {
  return <p className={cx(tone, className)}>{children}</p>;
}

export function Eyebrow({ children }: { children: ReactNode }) {
  return <p className="eyebrow">{children}</p>;
}
