import { textFileKind, type TextFileMeta } from '@repo/shared/agent';
import { useQuery } from '@tanstack/react-query';
import { InlineError } from '@/components/common/InlineError';
import { CopyButton } from '@/components/common/CopyButton';
import { SideSheet } from '@/components/common/SideSheet';
import { Skeleton } from '@/components/ui/skeleton';
import { isApiError } from '@/lib/api/errors';
import { textFileQuery } from '../api';
import { formatFileSize } from '../text-files';
import { MarkdownText } from './MarkdownText';

interface TextFileSheetProps {
  projectId: string;
  sessionId: string;
  messageId: string;
  file: TextFileMeta;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

/**
 * CHAT-ATTACHMENTS-PLAN FA4.2: a file the owner attached, opened from its chip. The text is fetched only now (the
 * message list carries chips, FA4.3). Markdown goes through the chat's safe renderer; everything else shows as written.
 */
export function TextFileSheet({
  projectId,
  sessionId,
  messageId,
  file,
  open,
  onOpenChange,
}: TextFileSheetProps) {
  const query = useQuery({
    ...textFileQuery(projectId, sessionId, messageId, file.id),
    enabled: open,
  });
  const markdown = textFileKind(file.name) === 'markdown' || file.mediaType === 'text/markdown';
  const lines = file.lines === 1 ? '1 line' : `${file.lines.toLocaleString()} lines`;

  return (
    <SideSheet
      open={open}
      onOpenChange={onOpenChange}
      title={file.name}
      description={
        <span className="flex items-center justify-between gap-3">
          <span className="tabular-nums">
            {formatFileSize(file.chars)} · {lines}
          </span>
          {query.data && <CopyButton value={query.data.text} variant="ghost" size="xs" />}
        </span>
      }
    >
      {/* A just-sent file is already here (seeded at send); a failed refresh doesn't hide it. */}
      {query.data ? (
        markdown ? (
          <MarkdownText text={query.data.text} document />
        ) : (
          <pre className="rounded-lg bg-mist p-3 font-mono text-xs leading-relaxed [overflow-wrap:anywhere] whitespace-pre-wrap">
            {query.data.text}
          </pre>
        )
      ) : query.isPending ? (
        <div className="flex flex-col gap-2 pt-1" aria-label="Loading the file">
          <Skeleton className="h-4 w-3/4" />
          <Skeleton className="h-4 w-full" />
          <Skeleton className="h-4 w-5/6" />
          <Skeleton className="h-4 w-2/3" />
        </div>
      ) : (
        <InlineError
          message={
            // 404: "That file is no longer available." (its message was deleted).
            isApiError(query.error) && query.error.status === 404
              ? query.error.message
              : "This file didn't load."
          }
          onRetry={() => void query.refetch()}
        />
      )}
    </SideSheet>
  );
}
