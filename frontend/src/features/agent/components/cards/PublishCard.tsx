import { ExternalLink, Share2 } from 'lucide-react';
import { CopyButton } from '@/components/common/CopyButton';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { ownerViewUrl } from '@/lib/owner-link';

/** "Your site is live" card from a `publish` card event (F7.7.3). */
export function PublishCard({ url }: { url: string; publishedAt: string }) {
  const canShare = typeof navigator !== 'undefined' && typeof navigator.share === 'function';

  return (
    <Card>
      <CardHeader>
        <CardTitle>Your project is live 🎉</CardTitle>
      </CardHeader>
      <CardContent className="flex flex-wrap items-center gap-2">
        <span className="min-w-0 flex-1 truncate rounded-md bg-muted px-3 py-2 text-sm">{url}</span>
        <CopyButton value={url} variant="outline" size="sm" />
        <Button asChild variant="outline" size="sm">
          <a href={ownerViewUrl(url)} target="_blank" rel="noopener noreferrer">
            <ExternalLink aria-hidden className="size-3.5" />
            Open
          </a>
        </Button>
        {canShare && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => void navigator.share({ url })}
          >
            <Share2 aria-hidden className="size-3.5" />
            Share
          </Button>
        )}
      </CardContent>
    </Card>
  );
}
