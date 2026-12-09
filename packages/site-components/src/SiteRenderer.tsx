import type { RenderAsset, Section, Seo, SiteSettings, Theme } from '@repo/shared';
import { Component, createElement, memo, type MouseEvent, type ReactNode, useEffect } from 'react';
import { type RenderMode, SiteRenderContext, type SiteRenderContextValue } from './context';
import { Container } from './primitives/layout';
import { resolveSectionComponent } from './registry';
import { ThemeStyle } from './theme/ThemeStyle';

export interface SectionRenderError {
  sectionId: string;
  type: string;
  variant: string;
  message: string;
}

export interface SiteRendererProps {
  theme: Theme;
  siteSettings: SiteSettings;
  seo?: Seo;
  sections: readonly Section[];
  /** Resolved data for `{ assetId }` image references. */
  assets?: Readonly<Record<string, RenderAsset>>;
  mode: RenderMode;
  year?: number;
  formEndpoint?: string;
  turnstileSiteKey?: string;
  /** The server renderer inlines theme variables in <head> instead. */
  includeThemeStyle?: boolean;
  /** Overrides which section owns the page's <h1>; `null` when the page supplies its own (404, thank-you). */
  pageTitleSectionId?: string | null;
  /** Extra content inside <main>, after the sections. */
  children?: ReactNode;
  /** Preview only: a section failed to render or has an unknown type/variant. */
  onSectionError?: (error: SectionRenderError) => void;
  /** Preview only: a visitor clicked a link that would leave the page. */
  onNavigationBlocked?: (href: string) => void;
}

const LEADING_TYPES = new Set(['announcement-bar', 'navbar']);
const NO_ASSETS: Readonly<Record<string, RenderAsset>> = {};

export class UnknownSectionError extends Error {
  constructor(section: Pick<Section, 'id' | 'type' | 'variant'>) {
    super(
      `No component for section type "${section.type}" variant "${section.variant}" (${section.id})`,
    );
    this.name = 'UnknownSectionError';
  }
}

function toRenderError(section: Section, message: string): SectionRenderError {
  return { sectionId: section.id, type: section.type, variant: section.variant, message };
}

function SectionPlaceholder({
  section,
  onReport,
  message,
}: {
  section: Section;
  message: string;
  onReport?: () => void;
}) {
  useEffect(() => {
    onReport?.();
  }, [onReport]);
  return (
    <div
      className="section section-placeholder"
      data-section-id={section.id}
      data-section-type={section.type}
    >
      <Container>
        <p className="muted">{message}</p>
      </Container>
    </div>
  );
}

interface BoundaryProps {
  section: Section;
  onSectionError?: (error: SectionRenderError) => void;
  children: ReactNode;
}

/** Preview only: one broken section must not blank the whole preview. */
class SectionErrorBoundary extends Component<BoundaryProps, { failed: boolean }> {
  override state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  override componentDidCatch(error: Error) {
    this.props.onSectionError?.(toRenderError(this.props.section, error.message));
  }

  override render() {
    return this.state.failed ? (
      <SectionPlaceholder
        section={this.props.section}
        message="This section couldn't be displayed."
      />
    ) : (
      this.props.children
    );
  }
}

function SectionSlotImpl({
  section,
  mode,
  onSectionError,
}: {
  section: Section;
  mode: RenderMode;
  onSectionError?: BoundaryProps['onSectionError'];
}) {
  const SectionComponent = resolveSectionComponent(section.type, section.variant);

  if (!SectionComponent) {
    if (mode === 'static') {
      // The backend validates sections before publishing, so this is a bug, not bad content.
      throw new UnknownSectionError(section);
    }
    return (
      <SectionPlaceholder
        section={section}
        message="This section isn't available yet."
        onReport={() => onSectionError?.(toRenderError(section, 'Unknown section type or variant'))}
      />
    );
  }

  const element = createElement(SectionComponent, { section });
  return mode === 'preview' ? (
    <SectionErrorBoundary section={section} onSectionError={onSectionError}>
      {element}
    </SectionErrorBoundary>
  ) : (
    element
  );
}

/**
 * A live-preview re-render only ever replaces the sections a change actually touched (the rest keep their old
 * object reference from the query cache), so comparing `section` by identity is enough to skip untouched ones —
 * no separate per-section version field needed (F8.2.4). `onSectionError` is excluded: it only ever reports the
 * same section, so a fresh closure for it never needs to force a re-render.
 */
const SectionSlot = memo(
  SectionSlotImpl,
  (prev, next) => prev.section === next.section && prev.mode === next.mode,
);

/** Renders a whole site page from structured content. Used by the live preview and the static publisher. */
export function SiteRenderer({
  theme,
  siteSettings,
  sections,
  assets = NO_ASSETS,
  mode,
  year = new Date().getFullYear(),
  formEndpoint = '/_forms/contact',
  turnstileSiteKey,
  includeThemeStyle = true,
  pageTitleSectionId: pageTitleOverride,
  children,
  onSectionError,
  onNavigationBlocked,
}: SiteRendererProps) {
  const visible = sections
    .filter((section) => section.isVisible)
    .toSorted((a, b) => a.order - b.order);
  const pageTitleSectionId =
    pageTitleOverride === undefined
      ? (visible.find((section) => section.type === 'hero')?.id ??
        visible.find((section) => section.type === 'navbar')?.id ??
        null)
      : pageTitleOverride;

  const context: SiteRenderContextValue = {
    mode,
    sections: visible,
    assets,
    siteSettings,
    pageTitleSectionId,
    year,
    formEndpoint,
    turnstileSiteKey,
  };

  const leadingCount = visible.findIndex((section) => !LEADING_TYPES.has(section.type));
  const leading = leadingCount === -1 ? visible : visible.slice(0, leadingCount);
  const rest = leadingCount === -1 ? [] : visible.slice(leadingCount);
  const footer = rest.at(-1)?.type === 'footer' ? rest.slice(-1) : [];
  const main = footer.length > 0 ? rest.slice(0, -1) : rest;

  const renderSlot = (section: Section) => (
    <SectionSlot key={section.id} section={section} mode={mode} onSectionError={onSectionError} />
  );

  // Preview: in-page anchors scroll inside the iframe; anything that would navigate away is blocked.
  const handleClickCapture =
    mode === 'preview'
      ? (event: MouseEvent<HTMLDivElement>) => {
          const link = event.target instanceof Element ? event.target.closest('a[href]') : null;
          const href = link?.getAttribute('href');
          if (href && !href.startsWith('#')) {
            event.preventDefault();
            onNavigationBlocked?.(href);
          }
        }
      : undefined;

  return (
    <SiteRenderContext value={context}>
      {includeThemeStyle && <ThemeStyle theme={theme} />}
      {/* oxlint-disable-next-line jsx-a11y/no-static-element-interactions, jsx-a11y/click-events-have-key-events */}
      <div id="top" className="site" data-render-mode={mode} onClickCapture={handleClickCapture}>
        <a className="skip-link" href="#main">
          Skip to content
        </a>
        {leading.map(renderSlot)}
        <main id="main" tabIndex={-1}>
          {main.map(renderSlot)}
          {children}
        </main>
        {footer.map(renderSlot)}
      </div>
    </SiteRenderContext>
  );
}
