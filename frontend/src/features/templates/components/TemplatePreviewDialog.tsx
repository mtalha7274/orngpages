import type { SiteTemplateSummary } from '@repo/shared';
import { formatCredits, MICROS_PER_CREDIT } from '@repo/shared/plans';
import { useQuery } from '@tanstack/react-query';
import { Monitor, Smartphone } from 'lucide-react';
import { type SyntheticEvent, useRef, useState } from 'react';
import { InlineError } from '@/components/common/InlineError';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Skeleton } from '@/components/ui/skeleton';
import { cn } from '@/lib/utils';
import { templatePreviewQuery } from '../api';

export function creditsLabel(credits: number): string {
  return `${formatCredits(credits * MICROS_PER_CREDIT)} credit${credits === 1 ? '' : 's'}`;
}

/** Resolves preview links against a made-up origin: anything not on it (tel:, mailto:, other sites) goes nowhere. */
const PREVIEW_ORIGIN = 'https://preview.invalid';

/**
 * A template at full size in a sandboxed frame (static HTML: no scripts, forms don't send), with a phone view, its
 * price and the button that uses it (`onUse` differs between the public gallery and a new site's gallery). Its own
 * menu moves between pages: the frame runs no scripts, so this dialog handles its link clicks (a srcdoc frame
 * would otherwise load the app's own URL and go blank).
 */
export function TemplatePreviewDialog({
  template,
  onClose,
  onUse,
  showPrice = true,
}: {
  template: SiteTemplateSummary | null;
  onClose: () => void;
  onUse: (template: SiteTemplateSummary) => void;
  /** Off for visitors on the public gallery: credits mean nothing before an account. */
  showPrice?: boolean;
}) {
  const preview = useQuery({
    ...templatePreviewQuery(template?.slug ?? ''),
    enabled: Boolean(template),
  });
  const [path, setPath] = useState('/');
  const [device, setDevice] = useState<'desktop' | 'mobile'>('desktop');
  /** A section to scroll to once the next page has loaded (`/#s-contact` from another page). */
  const pendingHash = useRef<string | null>(null);
  const pages = preview.data?.pages ?? [];
  const page = pages.find((item) => item.path === path) ?? pages[0];

  const onFrameLoad = (event: SyntheticEvent<HTMLIFrameElement>) => {
    const doc = event.currentTarget.contentDocument;
    if (!doc || !page) {
      return;
    }
    const scrollTo = (id: string | null, smooth: boolean) => {
      const target = id ? doc.getElementById(id) : null;
      if (target) {
        target.scrollIntoView({ behavior: smooth ? 'smooth' : 'auto' });
      } else {
        doc.scrollingElement?.scrollTo({ top: 0, behavior: smooth ? 'smooth' : 'auto' });
      }
    };
    if (pendingHash.current) {
      scrollTo(pendingHash.current, false);
      pendingHash.current = null;
    }
    doc.addEventListener('click', (click) => {
      // The frame's own Element class differs from this window's, so no `instanceof`.
      const link = (click.target as Element | null)?.closest?.('a[href]');
      if (!link) {
        return;
      }
      click.preventDefault();
      link.closest('details')?.removeAttribute('open');
      const url = new URL(link.getAttribute('href') ?? '', `${PREVIEW_ORIGIN}${page.path}`);
      if (url.origin !== PREVIEW_ORIGIN) {
        return;
      }
      const hash = decodeURIComponent(url.hash.slice(1)) || null;
      const target = pages.find((item) => item.path === url.pathname);
      if (!target || target.path === page.path) {
        scrollTo(hash, true);
        return;
      }
      pendingHash.current = hash;
      setPath(target.path);
    });
  };

  return (
    <Dialog
      open={Boolean(template)}
      onOpenChange={(open) => {
        if (!open) {
          onClose();
          setPath('/');
        }
      }}
    >
      <DialogContent className="flex h-[92dvh] w-[min(96vw,80rem)] max-w-none flex-col gap-3 p-3 sm:max-w-none sm:p-4">
        <DialogHeader className="flex-row flex-wrap items-center gap-3 pr-10 text-left">
          <div className="min-w-0 flex-1 basis-72">
            <DialogTitle>
              {template?.name}
              <span className="ml-2 text-sm font-normal text-muted-foreground">
                {template?.category}
              </span>
            </DialogTitle>
            <DialogDescription className="line-clamp-1">{template?.description}</DialogDescription>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <fieldset
              className="relative m-0 hidden min-w-0 grid-cols-2 rounded-full border-0 bg-mist p-0.5 sm:grid"
              aria-label="Device"
            >
              <span
                aria-hidden
                className="absolute inset-y-0.5 left-0.5 w-[calc(50%-0.125rem)] rounded-full bg-raised shadow-soft transition-transform duration-500 ease-spring"
                style={{ transform: `translateX(${device === 'desktop' ? 0 : 100}%)` }}
              />
              {(
                [
                  ['desktop', Monitor, 'Desktop'],
                  ['mobile', Smartphone, 'Phone'],
                ] as const
              ).map(([value, Icon, label]) => (
                <button
                  key={value}
                  type="button"
                  aria-pressed={device === value}
                  aria-label={label}
                  onClick={() => setDevice(value)}
                  className={cn(
                    'relative z-10 flex h-7 items-center justify-center rounded-full px-3 transition-colors',
                    device === value
                      ? 'text-foreground'
                      : 'text-muted-foreground hover:text-foreground',
                  )}
                >
                  <Icon aria-hidden className="size-4" />
                </button>
              ))}
            </fieldset>
            {template && (
              <>
                {showPrice && (
                  <span className="text-sm font-medium text-muted-foreground">
                    {creditsLabel(template.priceCredits)}
                  </span>
                )}
                <Button size="sm" onClick={() => onUse(template)}>
                  Use this template
                </Button>
              </>
            )}
          </div>
        </DialogHeader>
        <div className="flex min-h-0 flex-1 justify-center overflow-hidden rounded-xl border border-border bg-muted">
          {preview.isError ? (
            <div className="self-center">
              <InlineError
                message="The preview didn't load."
                onRetry={() => void preview.refetch()}
              />
            </div>
          ) : page ? (
            <iframe
              key={`${template?.slug}${page.path}`}
              title={`${template?.name} preview: ${page.label}`}
              srcDoc={page.html}
              // Static HTML only: no scripts, no forms, no navigation away. Same origin (still no scripts inside) so
              // `onFrameLoad` can handle its links.
              sandbox="allow-same-origin"
              onLoad={onFrameLoad}
              className={cn(
                'h-full bg-white transition-[width] duration-300',
                device === 'mobile' ? 'w-[390px] border-x border-border' : 'w-full',
              )}
            />
          ) : (
            <Skeleton className="h-full w-full" />
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
