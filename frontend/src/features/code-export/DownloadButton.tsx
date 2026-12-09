import { type CodeExportInfoDto, PRODUCT_NAME, type Project } from '@repo/shared';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Download } from 'lucide-react';
import { type ReactNode, useState } from 'react';
import { Link } from 'react-router';
import { ResponsiveDialog } from '@/components/common/ResponsiveDialog';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { isApiError } from '@/lib/api/errors';
import { DATA_EXPORT_ANCHOR } from '@/features/data-export/api';
import { toast } from '@/lib/toast';
import { cn } from '@/lib/utils';
import { codeExportQuery, requestDownloadLink } from './api';

function size(bytes: number): string {
  if (bytes < 1024 * 1024) {
    return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  }
  return `${(bytes / (1024 * 1024)).toFixed(bytes < 10 * 1024 * 1024 ? 1 : 0)} MB`;
}

function Block({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-1">
      <h3 className="text-sm font-semibold text-foreground">{title}</h3>
      <div className="text-sm leading-relaxed text-muted-foreground">{children}</div>
    </section>
  );
}

function Details({ info, projectId }: { info: CodeExportInfoDto; projectId: string }) {
  const photos =
    info.imageCount === 0
      ? null
      : info.imagesBundled
        ? `${info.imageCount} photo${info.imageCount === 1 ? '' : 's'} included, so they stay with the site.`
        : `Your photos are over 200 MB together, so they stay as links to ${PRODUCT_NAME}.`;
  return (
    <div className="flex flex-col gap-5 pb-2">
      <Block title="What's inside">
        A React and TypeScript project built with Vite: {info.fileCount} files,{' '}
        {size(info.totalBytes)}. {photos}
      </Block>
      <Block title={`What stays on ${PRODUCT_NAME}`}>
        <p>
          Your lead forms keep sending leads through {PRODUCT_NAME}, even if you take this copy
          offline. Add the new site's address to the forms' allowed sites first.
        </p>
        {info.outsidePages.length > 0 && (
          <p className="mt-2">
            These pages need {PRODUCT_NAME} and aren't in the download yet:{' '}
            {info.outsidePages.map((path, index) => (
              <span key={path}>
                {index > 0 && ', '}
                <code className="rounded bg-muted px-1 py-0.5 text-xs text-foreground">{path}</code>
              </span>
            ))}
            .
          </p>
        )}
      </Block>
      <Block title="Putting it online">
        Run{' '}
        <code className="rounded bg-muted px-1 py-0.5 text-xs text-foreground">npm install</code>{' '}
        and{' '}
        <code className="rounded bg-muted px-1 py-0.5 text-xs text-foreground">npm run build</code>,
        then put the{' '}
        <code className="rounded bg-muted px-1 py-0.5 text-xs text-foreground">dist</code> folder on
        Netlify, Vercel, Cloudflare Pages or GitHub Pages. The README inside walks through each one.
      </Block>
      {/* CE6.1 */}
      <p className="text-xs text-muted-foreground">
        Your leads, orders and records download separately in{' '}
        <Link
          to={`/projects/${projectId}/settings#${DATA_EXPORT_ANCHOR}`}
          className="underline underline-offset-2 hover:text-foreground"
        >
          Settings
        </Link>
        .
      </p>
    </div>
  );
}

/** CODE-EXPORT-PLAN CE3.3: Download in the Code view's bar. The zip comes from a one-time link the browser downloads
 * natively, so a large project never sits in a phone's memory. */
export function DownloadButton({
  project,
  compact = false,
}: {
  project: Project;
  compact?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const info = useQuery({ ...codeExportQuery(project.id), enabled: open });
  const download = useMutation({
    mutationFn: () => requestDownloadLink(project.id),
    onSuccess: ({ url }) => {
      window.location.assign(url);
      toast('Your download is starting');
      setOpen(false);
    },
    onError: (error) =>
      toast.error(
        isApiError(error) ? error.message : "The download didn't start. Please try again.",
      ),
  });

  const notReady = isApiError(info.error) && info.error.status === 409;
  return (
    <>
      <Button
        variant="ghost"
        size={compact ? 'icon-sm' : 'sm'}
        className={cn(compact && 'size-7')}
        onClick={() => setOpen(true)}
        aria-label={compact ? 'Download the code' : undefined}
      >
        <Download className="size-3.5" />
        {!compact && <span>Download</span>}
      </Button>
      <ResponsiveDialog
        open={open}
        onOpenChange={setOpen}
        title="Download your code"
        description="The whole site as a project that runs on your computer and on any host. It's yours to keep."
        footer={
          <Button
            type="button"
            disabled={!info.data || download.isPending}
            onClick={() => download.mutate()}
          >
            <Download />
            {download.isPending ? 'Preparing…' : 'Download .zip'}
          </Button>
        }
      >
        {info.data ? (
          <Details info={info.data} projectId={project.id} />
        ) : info.error ? (
          <p className="pb-2 text-sm text-muted-foreground">
            {notReady
              ? 'You can download the code after the first build.'
              : isApiError(info.error)
                ? info.error.message
                : "We couldn't prepare the download. Please try again."}
          </p>
        ) : (
          <div
            className="flex flex-col gap-3 pb-2"
            aria-busy="true"
            aria-label="Preparing the download"
          >
            <Skeleton className="h-4 w-2/3" />
            <Skeleton className="h-4 w-full" />
            <Skeleton className="h-4 w-5/6" />
          </div>
        )}
      </ResponsiveDialog>
    </>
  );
}
