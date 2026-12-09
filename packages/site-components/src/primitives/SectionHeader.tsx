import { cx } from '../utils/cx';
import { SectionHeading } from './typography';

interface SectionHeaderProps {
  sectionId: string;
  heading?: string;
  intro?: string;
  centered?: boolean;
}

export function SectionHeader({ sectionId, heading, intro, centered = true }: SectionHeaderProps) {
  if (!heading && !intro) {
    return null;
  }
  return (
    <div className={cx('section-header', centered && 'is-centered')}>
      {heading && <SectionHeading sectionId={sectionId}>{heading}</SectionHeading>}
      {intro && <p className="lead">{intro}</p>}
    </div>
  );
}
