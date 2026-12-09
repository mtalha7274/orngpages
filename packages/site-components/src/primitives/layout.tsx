import type { CSSProperties, ReactNode } from 'react';
import { sectionAnchorId } from '../anchors';
import { cx } from '../utils/cx';

interface SectionShellProps {
  section: { id: string; type: string };
  /** Tinted background from `--c-surface`. */
  surface?: boolean;
  /** Vertical rhythm from the theme density. Off for bars like the navbar. */
  padded?: boolean;
  as?: 'section' | 'header' | 'footer' | 'div';
  className?: string;
  'aria-label'?: string;
  children: ReactNode;
}

export function SectionShell({
  section,
  surface = false,
  padded = true,
  as: Tag = 'section',
  className,
  children,
  ...rest
}: SectionShellProps) {
  return (
    <Tag
      id={sectionAnchorId(section.id)}
      data-section-id={section.id}
      data-section-type={section.type}
      className={cx(
        padded && 'section',
        surface && 'section-surface',
        `s-${section.type}`,
        className,
      )}
      {...rest}
    >
      {children}
    </Tag>
  );
}

export function Container({
  narrow = false,
  className,
  children,
}: {
  narrow?: boolean;
  className?: string;
  children: ReactNode;
}) {
  return <div className={cx(narrow ? 'container-narrow' : 'container', className)}>{children}</div>;
}

export function Stack({
  gap,
  className,
  children,
}: {
  gap?: string;
  className?: string;
  children: ReactNode;
}) {
  const style = gap ? ({ '--stack-gap': gap } as CSSProperties) : undefined;
  return (
    <div className={cx('stack', className)} style={style}>
      {children}
    </div>
  );
}

/** Responsive auto-fit grid; `min` is the smallest column width (e.g. "16rem"). */
export function Grid({
  min,
  className,
  children,
  as: Tag = 'div',
}: {
  min?: string;
  className?: string;
  children: ReactNode;
  as?: 'div' | 'ul';
}) {
  const style = min ? ({ '--grid-min': min } as CSSProperties) : undefined;
  return (
    <Tag className={cx('grid', className)} style={style}>
      {children}
    </Tag>
  );
}
