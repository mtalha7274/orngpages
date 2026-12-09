import type { PageStamp, SiteSeoInput } from '../../code/publish/render-code-site';
import type { DeploymentSnapshot, ProjectEntity } from '../../database/entities';
import { renderFavicons } from './favicons';
import { searchSettingsOf } from './search-files';

/** Where a logo may be fetched from for its favicon: our asset storage and the stock library, nowhere else. */
function allowedLogoPrefixes(assetsBaseUrl: string): string[] {
  return [
    assetsBaseUrl.endsWith('/') ? assetsBaseUrl : `${assetsBaseUrl}/`,
    'https://images.pexels.com/',
  ];
}

/** The image the tab icon is made from: the owner's own tab icon, else the logo (else none: the initials). */
export function iconSourceUrl(snapshot: DeploymentSnapshot): string | undefined {
  const image = snapshot.siteSettings.favicon ?? snapshot.siteSettings.logo;
  if (!image) {
    return undefined;
  }
  return 'assetId' in image ? snapshot.assets[image.assetId]?.url : image.url;
}

/** ANALYTICS-SEO-PLAN AS1: what a live render (publish or re-render) needs beyond the code. */
export function liveSeoInput(input: {
  project: Pick<ProjectEntity, 'searchSettings' | 'businessType' | 'intakeAnswers'>;
  snapshot: DeploymentSnapshot;
  assetsBaseUrl: string;
  previousStamps?: Record<string, PageStamp>;
}): SiteSeoInput {
  const url = iconSourceUrl(input.snapshot);
  return {
    search: searchSettingsOf(input.project.searchSettings),
    businessType: input.project.businessType,
    kind: input.project.intakeAnswers?.intent?.kind,
    previousStamps: input.previousStamps,
    favicons: (name, theme) =>
      renderFavicons({
        name,
        theme,
        logoUrl: url,
        allowedPrefixes: allowedLogoPrefixes(input.assetsBaseUrl),
      }),
  };
}
