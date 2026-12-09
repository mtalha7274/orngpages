import { type Section } from '@repo/shared';
import { THEME_PRESETS } from '@repo/shared/theme-presets';
import { render, type RenderResult } from '@testing-library/react';
import { FIXTURE_ASSETS, FIXTURE_SETTINGS } from '../fixtures';
import { SiteRenderer, type SiteRendererProps } from '../SiteRenderer';

export const TEST_THEME = THEME_PRESETS[0]!.theme;

export function renderSite(
  sections: readonly Section[],
  props: Partial<SiteRendererProps> = {},
): RenderResult {
  return render(
    <SiteRenderer
      theme={TEST_THEME}
      siteSettings={FIXTURE_SETTINGS}
      assets={FIXTURE_ASSETS}
      sections={sections}
      mode="static"
      year={2026}
      {...props}
    />,
  );
}
