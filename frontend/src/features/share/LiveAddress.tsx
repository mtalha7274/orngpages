import { ExternalLink, Globe } from 'lucide-react';
import { CopyButton } from '@/components/common/CopyButton';
import { Button } from '@/components/ui/button';
import { ownerViewUrl } from '@/lib/owner-link';
import { cn } from '@/lib/utils';

export function hostOf(url: string): string {
  return url.replace(/^https?:\/\//, '').replace(/\/+$/, '');
}

/** The live address as one pill: the host, Copy and Open. The Share and Publish popovers both show it. */
export function LiveAddress({ url, className }: { url: string; className?: string }) {
  return (
    <div
      className={cn(
        'flex h-9 items-center gap-1 rounded-full bg-foreground/[0.05] pr-0.5 pl-3.5 ring-1 ring-foreground/[0.06]',
        className,
      )}
    >
      <Globe aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
      <span className="min-w-0 flex-1 truncate text-sm">{hostOf(url)}</span>
      <CopyButton
        value={url}
        label=""
        copiedLabel=""
        variant="ghost"
        size="icon-sm"
        aria-label="Copy link"
      />
      <Button asChild variant="ghost" size="icon-sm" aria-label="Open live project">
        <a href={ownerViewUrl(url)} target="_blank" rel="noopener noreferrer">
          <ExternalLink aria-hidden />
        </a>
      </Button>
    </div>
  );
}
