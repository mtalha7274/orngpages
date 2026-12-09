import { getSectionDefinition, SECTION_TYPES, type Section, type SectionType } from '@repo/shared';
import { THEME_PRESETS, type ThemePreset } from '@repo/shared/theme-presets';
import {
  buildFixtureSection,
  FIXTURE_KINDS,
  type FixtureKind,
} from '@repo/site-components/fixtures';

export const GALLERY_VIEWPORTS = [375, 768, 1280] as const;

export interface GalleryParams {
  preset: ThemePreset;
  kind: FixtureKind;
  type: SectionType | 'all';
  /** Show a label above each variant (off for visual snapshots). */
  labels: boolean;
}

export function parseGalleryParams(search: URLSearchParams): GalleryParams {
  const kind = FIXTURE_KINDS.find((value) => value === search.get('kind')) ?? 'typical';
  const type = SECTION_TYPES.find((value) => value === search.get('type')) ?? 'all';
  const preset =
    THEME_PRESETS.find((value) => value.id === search.get('preset')) ?? THEME_PRESETS[0]!;
  return { preset, kind, type, labels: search.get('labels') === '1' };
}

export function galleryUrl({
  preset,
  kind,
  type,
  labels,
}: {
  preset: string;
  kind: FixtureKind;
  type: SectionType | 'all';
  labels: boolean;
}): string {
  const search = new URLSearchParams({ preset, kind });
  if (type !== 'all') {
    search.set('type', type);
  }
  if (labels) {
    search.set('labels', '1');
  }
  return `/gallery.html?${search.toString()}`;
}

/** One section per type × variant, in registry order. */
export function gallerySections({ kind, type }: Pick<GalleryParams, 'kind' | 'type'>): Section[] {
  const types = type === 'all' ? SECTION_TYPES : [type];
  return types
    .flatMap((sectionType) =>
      Object.keys(getSectionDefinition(sectionType).variants).map(
        (variant) => [sectionType, variant] as const,
      ),
    )
    .map(([sectionType, variant], order) =>
      buildFixtureSection(sectionType, variant, kind, { order }),
    );
}
