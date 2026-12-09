import type { Cta } from '@repo/shared';
import { findSectionRef, resolveCtaHref } from '../anchors';
import { useSiteRender } from '../context';
import { cx } from '../utils/cx';

export type CtaLook = 'primary' | 'secondary' | 'inverse' | 'inverse-outline' | 'on-primary';

interface CtaLinkProps {
  cta: Cta;
  look?: CtaLook;
  size?: 'lg';
  className?: string;
}

/** A call-to-action styled by the theme's button style (solid, outline or pill). */
export function CtaLink({ cta, look = 'primary', size, className }: CtaLinkProps) {
  const { sections } = useSiteRender();
  const href = resolveCtaHref(cta.target, (ref) => findSectionRef(sections, ref));

  return (
    <a
      href={href}
      rel={href.startsWith('https://') ? 'noopener' : undefined}
      className={cx(
        'btn',
        look !== 'primary' && `btn-${look}`,
        size === 'lg' && 'btn-lg',
        className,
      )}
    >
      {cta.label}
    </a>
  );
}
