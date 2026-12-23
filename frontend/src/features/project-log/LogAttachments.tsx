import type { LogAttachmentDto } from '@repo/shared/mcp';
import { textFileKind } from '@repo/shared/agent';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, ImageIcon, ImageOff, Loader2 } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { CopyButton } from '@/components/common/CopyButton';
import { InlineError } from '@/components/common/InlineError';
import { SideSheet } from '@/components/common/SideSheet';
import { Skeleton } from '@/components/ui/skeleton';
import { MessageFileChip } from '@/features/agent/components/FileChip';
import { MarkdownText } from '@/features/agent/components/MarkdownText';
import { formatFileSize } from '@/features/agent/text-files';
import { isApiError } from '@/lib/api/errors';
import { queryKeys } from '@/lib/api/query-keys';
import { toast } from '@/lib/toast';
import { cn } from '@/lib/utils';
import { fetchLogAttachment, saveLogAttachmentToSite } from './api';

const fileKey = (projectId: string, attachmentId: string, size: 'preview' | 'original') =>
  [...queryKeys.projectLog(projectId), 'file', attachmentId, size] as const;

/** Addresses about to be let go: React may run an effect twice, and one let go in between never loads again. */
const letGo = new Map<string, ReturnType<typeof setTimeout>>();

/**
 * YOUR-AI-PLAN YA1.2: an attachment's picture as an object URL. The file is private (the API takes the sign-in as a
 * header, not a cookie), so it's fetched rather than linked; null while it loads or once it expired.
 */
export function useAttachmentUrl(
  projectId: string,
  attachment: Pick<LogAttachmentDto, 'id' | 'expired'> | null,
  size: 'preview' | 'original' = 'preview',
): { url: string | null; loading: boolean; gone: boolean } {
  const query = useQuery({
    queryKey: fileKey(projectId, attachment?.id ?? '', size),
    queryFn: () => fetchLogAttachment(projectId, attachment!.id, size),
    enabled: Boolean(attachment) && !attachment?.expired,
    staleTime: Infinity,
    gcTime: 5 * 60_000,
  });
  const blob = query.data ?? null;
  const url = useMemo(() => (blob ? URL.createObjectURL(blob) : null), [blob]);
  useEffect(() => {
    if (!url) return undefined;
    clearTimeout(letGo.get(url));
    letGo.delete(url);
    return () => {
      letGo.set(
        url,
        setTimeout(() => {
          letGo.delete(url);
          URL.revokeObjectURL(url);
        }, 1_000),
      );
    };
  }, [url]);
  return {
    url,
    loading: query.isLoading,
    gone: Boolean(attachment?.expired) || (query.isSuccess && blob === null),
  };
}

/** A small picture of an attached image (the composer's chip and a sent message's thumbnail). */
export function AttachmentThumb({
  projectId,
  attachment,
  className,
}: {
  projectId: string;
  attachment: LogAttachmentDto;
  className?: string;
}) {
  const { url, gone } = useAttachmentUrl(projectId, attachment);
  return (
    <span
      className={cn(
        'flex items-center justify-center overflow-hidden rounded-lg border bg-mist text-muted-foreground',
        className,
      )}
    >
      {url ? (
        <img
          src={url}
          alt={attachment.name}
          className="size-full animate-in object-cover duration-200 fade-in"
        />
      ) : gone ? (
        <ImageOff aria-hidden className="size-4" />
      ) : (
        <ImageIcon aria-hidden className="size-4" />
      )}
    </span>
  );
}

/** YA3.5: a sent image, larger, with what can be done with it. */
function ImageSheet({
  projectId,
  attachment,
  canSave,
  open,
  onOpenChange,
}: {
  projectId: string;
  attachment: LogAttachmentDto;
  canSave: boolean;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { url, loading } = useAttachmentUrl(projectId, open ? attachment : null, 'original');
  const save = useSaveToSite(projectId);
  const size =
    attachment.width && attachment.height ? `${attachment.width}×${attachment.height}` : '';
  return (
    <SideSheet
      open={open}
      onOpenChange={onOpenChange}
      title={attachment.name}
      description={[size, formatFileSize(attachment.bytes)].filter(Boolean).join(' · ')}
      footer={
        <ImageState
          attachment={attachment}
          canSave={canSave}
          saving={save.isPending}
          onSave={() => save.mutate(attachment.id)}
        />
      }
    >
      {loading ? (
        <Skeleton className="aspect-[4/3] w-full rounded-lg" />
      ) : url ? (
        <img
          src={url}
          alt={attachment.name}
          className="w-full animate-in rounded-lg border duration-200 fade-in"
        />
      ) : (
        <p className="text-sm text-muted-foreground">This image expired.</p>
      )}
    </SideSheet>
  );
}

function useSaveToSite(projectId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (attachmentId: string) => saveLogAttachmentToSite(projectId, attachmentId),
    onSuccess: () => {
      toast.success('Added to your images');
      void queryClient.invalidateQueries({ queryKey: queryKeys.projectLog(projectId) });
    },
    onError: (error) =>
      toast.error(isApiError(error) ? error.message : "That didn't save. Please try again."),
  });
}

/** YA3.5 (YA0.5): on the site, or not yet (and the button that puts it there), or gone. */
function ImageState({
  attachment,
  canSave,
  saving,
  onSave,
}: {
  attachment: LogAttachmentDto;
  canSave: boolean;
  saving: boolean;
  onSave: () => void;
}) {
  if (attachment.savedToSite) {
    return (
      <span className="flex items-center gap-1 text-xs text-muted-foreground">
        <Check aria-hidden className="size-3" /> In your images
      </span>
    );
  }
  if (attachment.expired) return <span className="text-xs text-muted-foreground">Expired</span>;
  if (!canSave) return null;
  return (
    <button
      type="button"
      disabled={saving}
      onClick={onSave}
      className="flex items-center gap-1 text-xs text-muted-foreground underline-offset-2 hover:text-foreground hover:underline disabled:opacity-50"
    >
      {saving && <Loader2 aria-hidden className="size-3 animate-spin" />}
      Add to my images
    </button>
  );
}

/** YA3.5: a sent text file, opened from its chip. */
function TextSheet({
  projectId,
  attachment,
  open,
  onOpenChange,
}: {
  projectId: string;
  attachment: LogAttachmentDto;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const query = useQuery({
    queryKey: [...fileKey(projectId, attachment.id, 'original'), 'text'],
    queryFn: async () => {
      const blob = await fetchLogAttachment(projectId, attachment.id);
      return blob ? blob.text() : null;
    },
    enabled: open && !attachment.expired,
    staleTime: Infinity,
  });
  const markdown = textFileKind(attachment.name) === 'markdown';
  return (
    <SideSheet
      open={open}
      onOpenChange={onOpenChange}
      title={attachment.name}
      description={attachment.chars !== null ? formatFileSize(attachment.chars) : undefined}
      footer={query.data ? <CopyButton value={query.data} label="Copy text" /> : undefined}
    >
      {attachment.expired || query.data === null ? (
        <p className="text-sm text-muted-foreground">This file expired.</p>
      ) : query.isError ? (
        <InlineError message="The file didn't load." onRetry={() => void query.refetch()} />
      ) : query.data === undefined ? (
        <Skeleton className="h-40 w-full" />
      ) : markdown ? (
        <MarkdownText text={query.data} />
      ) : (
        <pre className="text-sm break-words whitespace-pre-wrap">{query.data}</pre>
      )}
    </SideSheet>
  );
}

/** YA3.5: a sent message's files under its words: pictures and text files, each opening in a sheet. */
export function MessageAttachments({
  projectId,
  attachments,
  canSave,
}: {
  projectId: string;
  attachments: readonly LogAttachmentDto[];
  /** The person may add images to the site (the edit right). */
  canSave: boolean;
}) {
  const [opened, setOpened] = useState<string | null>(null);
  const save = useSaveToSite(projectId);
  if (attachments.length === 0) return null;
  const images = attachments.filter((attachment) => attachment.kind === 'image');
  const texts = attachments.filter((attachment) => attachment.kind === 'text');
  return (
    <div className="mt-1.5 flex max-w-[85%] flex-col items-end gap-1.5">
      {images.length > 0 && (
        <div className="flex flex-wrap justify-end gap-2">
          {images.map((attachment) => (
            <div key={attachment.id} className="flex animate-pop flex-col items-end gap-1">
              <button
                type="button"
                aria-label={`Open ${attachment.name}`}
                className="rounded-lg focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                onClick={() => setOpened(attachment.id)}
              >
                <AttachmentThumb
                  projectId={projectId}
                  attachment={attachment}
                  className="size-16"
                />
              </button>
              <ImageState
                attachment={attachment}
                canSave={canSave}
                saving={save.isPending && save.variables === attachment.id}
                onSave={() => save.mutate(attachment.id)}
              />
              <ImageSheet
                projectId={projectId}
                attachment={attachment}
                canSave={canSave}
                open={opened === attachment.id}
                onOpenChange={(open) => setOpened(open ? attachment.id : null)}
              />
            </div>
          ))}
        </div>
      )}
      {texts.map((attachment) => (
        <div key={attachment.id} className="flex flex-col items-end gap-1">
          <MessageFileChip
            name={attachment.name}
            chars={attachment.chars ?? 0}
            onOpen={() => setOpened(attachment.id)}
          />
          {attachment.expired && <span className="text-xs text-muted-foreground">Expired</span>}
          <TextSheet
            projectId={projectId}
            attachment={attachment}
            open={opened === attachment.id}
            onOpenChange={(open) => setOpened(open ? attachment.id : null)}
          />
        </div>
      ))}
    </div>
  );
}
