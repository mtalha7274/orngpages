import { FileText, KeyRound, Loader2, TriangleAlert, X } from 'lucide-react';
import { cn } from '@/lib/utils';
import { formatFileSize, middleTruncate, type PendingTextFile } from '../text-files';

/** The quiet second line of a file chip: what kind of file, or what's worth knowing about it. */
function kindLabel(name: string): string {
  const extension = /\.([a-z0-9]+)$/i.exec(name)?.[1]?.toLowerCase();
  if (extension === 'md' || extension === 'markdown') return 'Markdown';
  if (extension === 'csv') return 'CSV';
  if (extension === 'json') return 'JSON';
  return 'Text';
}

const chipClass =
  'relative flex h-12 w-72 max-w-full shrink-0 animate-pop items-center gap-2.5 rounded-lg border bg-card pr-8 pl-2 text-left';

/**
 * CHAT-ATTACHMENTS-PLAN FA1.2: a text file in the composer. A document icon, the name (middle-truncated), its size and
 * one quiet line: the kind, "Long file", a secret warning (FA8.2) or why it can't be sent (FA1.4).
 */
export function ComposerFileChip({
  file,
  long,
  onRemove,
}: {
  file: PendingTextFile;
  /** FA7.2: together the files are over the inline budget, so the AI reads them in parts. */
  long: boolean;
  onRemove: () => void;
}) {
  const size = formatFileSize(file.size);
  const error = file.status === 'error';
  return (
    <div
      className={cn(chipClass, error && 'border-destructive/40 bg-destructive/5')}
      data-testid="text-file-chip"
      title={file.name}
    >
      <span
        className={cn(
          'flex size-8 shrink-0 items-center justify-center rounded-md bg-mist text-muted-foreground',
          error && 'bg-destructive/10 text-destructive',
          file.secret && !error && 'bg-warning-soft text-warning-soft-foreground',
        )}
      >
        {file.status === 'reading' ? (
          // FA1.5: reading is local and quick; the spinner only fades in if it takes a moment.
          <span
            className="animate-in fade-in"
            style={{ animationDelay: '200ms', animationFillMode: 'both' }}
          >
            <Loader2 aria-hidden className="size-4 animate-spin" />
          </span>
        ) : error ? (
          <TriangleAlert aria-hidden className="size-4" />
        ) : file.secret ? (
          <KeyRound aria-hidden className="size-4" />
        ) : (
          <FileText aria-hidden className="size-4" />
        )}
      </span>
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="truncate text-[13px] leading-tight font-medium">
          {middleTruncate(file.name, 30)}
        </span>
        <span
          className={cn(
            'truncate text-[11px] text-muted-foreground tabular-nums',
            error && 'text-destructive',
            file.secret && !error && 'text-warning-soft-foreground',
          )}
        >
          {file.status === 'reading'
            ? 'Reading…'
            : error
              ? file.error
              : file.secret
                ? 'Looks like a secret key'
                : long
                  ? 'Long file: the AI reads what it needs'
                  : `${kindLabel(file.name)} · ${size}`}
        </span>
      </span>
      <button
        type="button"
        aria-label={`Remove ${file.name}${error ? '' : `, ${size}`}`}
        onClick={onRemove}
        className="absolute top-1.5 right-1.5 rounded-full p-1 text-muted-foreground transition-colors hover:bg-mist hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
      >
        <X aria-hidden className="size-3.5" />
      </button>
    </div>
  );
}

/** FA4.2: a file on the owner's sent message; opens the viewer. */
export function MessageFileChip({
  name,
  chars,
  onOpen,
}: {
  name: string;
  chars: number;
  onOpen: () => void;
}) {
  const size = formatFileSize(chars);
  return (
    <button
      type="button"
      onClick={onOpen}
      aria-label={`Open ${name}, ${size}`}
      title={name}
      className="flex h-12 w-56 max-w-full animate-pop items-center gap-2.5 rounded-lg border bg-card pr-3 pl-2 text-left transition-colors hover:bg-mist/60 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
    >
      <span className="flex size-8 shrink-0 items-center justify-center rounded-md bg-mist text-muted-foreground">
        <FileText aria-hidden className="size-4" />
      </span>
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="truncate text-[13px] font-medium">{middleTruncate(name, 24)}</span>
        <span className="text-[11px] text-muted-foreground tabular-nums">
          {kindLabel(name)} · {size}
        </span>
      </span>
    </button>
  );
}
