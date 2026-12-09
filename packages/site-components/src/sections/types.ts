import type { Section, SectionType } from '@repo/shared';

export type SectionOf<T extends SectionType> = Extract<Section, { type: T }>;

export interface SectionComponentProps<T extends SectionType> {
  section: SectionOf<T>;
}
