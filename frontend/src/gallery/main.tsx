// Dev-only section gallery (F3.8.1). A separate page so site CSS never mixes with dashboard styles.
import '@repo/site-components/site.css';
import './gallery.css';
import { SiteRenderer } from '@repo/site-components';
import { FIXTURE_ASSETS, FIXTURE_SETTINGS } from '@repo/site-components/fixtures';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { gallerySections, parseGalleryParams } from './gallery-params';

const params = parseGalleryParams(new URLSearchParams(window.location.search));
const container = document.getElementById('gallery-root');
if (!container) {
  throw new Error('Missing #gallery-root element');
}
if (params.labels) {
  container.dataset.galleryLabels = '';
}

createRoot(container).render(
  <StrictMode>
    <SiteRenderer
      mode="static"
      theme={params.preset.theme}
      siteSettings={FIXTURE_SETTINGS}
      assets={FIXTURE_ASSETS}
      sections={gallerySections(params)}
      year={2026}
    />
  </StrictMode>,
);
