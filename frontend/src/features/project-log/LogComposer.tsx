import { IMAGE_FILE_ACCEPT, PASTE_TO_FILE_CHARS, TEXT_FILE_ACCEPT } from '@repo/shared/agent';
import { MAX_UPLOAD_BYTES } from '@repo/shared/assets';
import {
  type LogAttachmentDto,
  type LogEntryDto,
  LOG_IMAGE_ATTACHMENTS_MAX,
  LOG_IMAGE_TYPES,
  LOG_MESSAGE_MAX,
  LOG_TEXT_ATTACHMENTS_MAX,
  type LogRef,
  logRefLabel,
} from '@repo/shared/mcp';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowUp,
  FileCode,
  FileText,
  ImageIcon,
  ListChecks,
  Lock,
  Plus,
  SquareDashedMousePointer,
  X,
} from 'lucide-react';
import {
  type ReactElement,
  type Ref,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from 'react';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Progress } from '@/components/ui/progress';
import { Textarea } from '@/components/ui/textarea';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { useDraftPrefillStore } from '@/features/agent/draft-store';
import { ComposerFileChip } from '@/features/agent/components/FileChip';
import {
  isImageFile,
  looksLikeSecret,
  pastedText,
  pastedTextName,
  readTextFile,
  textFileMediaType,
  utf8Length,
} from '@/features/agent/text-files';
import { isApiError } from '@/lib/api/errors';
import { queryKeys } from '@/lib/api/query-keys';
import { useIsOffline } from '@/lib/network-status';
import { toast } from '@/lib/toast';
import { cn } from '@/lib/utils';
import {
  addImageAttachment,
  addTextAttachment,
  draftAttachmentsQuery,
  postLogMessage,
  removeLogAttachment,
} from './api';
import { AttachmentThumb } from './LogAttachments';

const COUNTER_THRESHOLD = 3_500;
const MAX_LINES_PX = 192;
const DRAFT_PREFIX = 'orngpages-log-draft:';

/** One file in the composer: uploading, ready (the server has it), or refused with the reason. */
interface DraftFile {
  localId: string;
  kind: 'image' | 'text';
  name: string;
  size: number;
  status: 'uploading' | 'ready' | 'error';
  progress: number;
  error: string | null;
  /** The picked image, shown at once while it uploads. */
  localUrl: string | null;
  attachment: LogAttachmentDto | null;
  secret: boolean;
}

function readDraftText(projectId: string): string {
  try {
    return localStorage.getItem(`${DRAFT_PREFIX}${projectId}`) ?? '';
  } catch {
    return '';
  }
}

function writeDraftText(projectId: string, text: string): void {
  try {
    if (text) localStorage.setItem(`${DRAFT_PREFIX}${projectId}`, text);
    else localStorage.removeItem(`${DRAFT_PREFIX}${projectId}`);
  } catch {
    // Storage unavailable: the words just won't survive a reload.
  }
}

/** A sent upload kept on the server (a reload, another tab) back as a chip. */
function fromServer(attachment: LogAttachmentDto): DraftFile {
  return {
    localId: attachment.id,
    kind: attachment.kind,
    name: attachment.name,
    size: attachment.kind === 'text' ? (attachment.chars ?? 0) : attachment.bytes,
    status: 'ready',
    progress: 1,
    error: null,
    localUrl: null,
    attachment,
    secret: false,
  };
}

const errorText = (error: unknown, fallback: string) =>
  isApiError(error) ? error.message : fallback;

function RefIcon({ logRef }: { logRef: LogRef }) {
  const Icon =
    logRef.type === 'file'
      ? FileCode
      : logRef.type === 'check'
        ? ListChecks
        : SquareDashedMousePointer;
  return <Icon aria-hidden className="size-3 shrink-0 text-muted-foreground" />;
}

/** YA3.3: what a reference shows as a chip (in the composer, and on a sent message). */
export function RefChip({ logRef, onRemove }: { logRef: LogRef; onRemove?: () => void }) {
  const label = logRefLabel(logRef);
  const where =
    logRef.type === 'element' || logRef.type === 'section'
      ? `On ${logRef.pagePath}`
      : logRef.type === 'check'
        ? logRef.detail
        : undefined;
  return (
    <span
      title={where}
      className="flex max-w-full animate-pop items-center gap-1.5 rounded-md bg-mist py-0.5 pr-1.5 pl-2 text-xs font-medium"
    >
      <RefIcon logRef={logRef} />
      <span className="truncate">{label}</span>
      {onRemove && (
        <button
          type="button"
          aria-label={`Remove ${label}`}
          onClick={onRemove}
          className="shrink-0 rounded-full p-0.5 hover:bg-raised"
        >
          <X aria-hidden className="size-3" />
        </button>
      )}
    </span>
  );
}

/** While the field is locked, hovering anywhere on it says why. */
function LockTip({ reason, children }: { reason: string | undefined; children: ReactElement }) {
  if (!reason) return children;
  return (
    <Tooltip>
      <TooltipTrigger asChild>{children}</TooltipTrigger>
      <TooltipContent side="top">{reason}</TooltipContent>
    </Tooltip>
  );
}

export interface LogComposerHandle {
  addFiles: (files: FileList | File[]) => void;
}

/**
 * YOUR-AI-PLAN YA3.3: the field at the bottom of "Your AI": the owner's words to their own connected AI, with the
 * elements picked in the preview (YA3.4) and other "Ask AI" entries (YA3.6) as references, and images and text files
 * it reads over MCP (`read_attachment`). Files upload as they're added, so Send doesn't wait on a slow photo; the
 * words are kept per project across reloads, the uploads on the server (24 hours).
 */
export function LogComposer({
  projectId,
  app,
  workingApp,
  refs,
  onAddRefs,
  onRemoveRef,
  onClearRefs,
  focusNonce,
  locked,
  onSent,
  ref,
}: {
  projectId: string;
  /** The one app connected (named in the placeholder); null with none or several. */
  app: string | null;
  /** An app at work on the project now: it sees the message in its next step. */
  workingApp: string | null;
  refs: LogRef[];
  onAddRefs: (refs: LogRef[]) => void;
  onRemoveRef: (ref: LogRef) => void;
  onClearRefs: () => void;
  /** Bumped by "Ask AI" in the preview: the field takes focus with the pick already in it. */
  focusNonce: number;
  /** Can't send, and why (an admin signed in as the owner, a member without the right). */
  locked?: string;
  onSent?: (entry: LogEntryDto) => void;
  ref?: Ref<LogComposerHandle>;
}) {
  const queryClient = useQueryClient();
  const isOffline = useIsOffline();
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const imageInputRef = useRef<HTMLInputElement>(null);
  const textInputRef = useRef<HTMLInputElement>(null);
  const [value, setValue] = useState(() => readDraftText(projectId));
  const [sending, setSending] = useState(false);
  const [announcement, setAnnouncement] = useState('');
  // A ref mirrors the list, so files added in quick succession count against the limits before React re-renders.
  const [files, setFilesState] = useState<DraftFile[]>([]);
  const filesRef = useRef(files);
  const setFiles = (update: (current: DraftFile[]) => DraftFile[]) => {
    filesRef.current = update(filesRef.current);
    setFilesState(filesRef.current);
  };
  const disabled = isOffline || Boolean(locked);

  // The uploads this person left in the composer (a reload, another tab) come back as chips.
  const drafts = useQuery({ ...draftAttachmentsQuery(projectId), enabled: !locked });
  const restored = useRef(false);
  useEffect(() => {
    if (restored.current || !drafts.data) return;
    restored.current = true;
    const known = new Set(filesRef.current.map((file) => file.attachment?.id));
    const back = drafts.data.filter((attachment) => !known.has(attachment.id)).map(fromServer);
    if (back.length > 0) setFiles((current) => [...back, ...current]);
  }, [drafts.data]);

  // Object URLs of picked images go with their chips.
  useEffect(
    () => () => {
      for (const file of filesRef.current) if (file.localUrl) URL.revokeObjectURL(file.localUrl);
    },
    [],
  );

  useEffect(() => writeDraftText(projectId, value), [projectId, value]);

  useEffect(() => {
    const element = textareaRef.current;
    if (!element) return;
    element.style.height = value ? 'auto' : '';
    if (element.scrollHeight > 0) {
      element.style.height = `${Math.min(element.scrollHeight, MAX_LINES_PX)}px`;
    }
  }, [value]);

  // "Ask AI" on a selected element: the field takes focus, its chip already in place.
  useEffect(() => {
    if (focusNonce > 0) textareaRef.current?.focus();
  }, [focusNonce]);

  // YA3.6: "Ask the AI" from elsewhere in the dashboard types its request here (and adds what it points at).
  const prefillText = useDraftPrefillStore((state) =>
    state.projectId === null || state.projectId === projectId ? state.text : null,
  );
  const prefillNonce = useDraftPrefillStore((state) => state.nonce);
  const [appliedPrefill, setAppliedPrefill] = useState(0);
  if (prefillText !== null && prefillNonce !== appliedPrefill) {
    setAppliedPrefill(prefillNonce);
    setValue(prefillText);
  }
  useEffect(() => {
    if (appliedPrefill === 0) return;
    const { refs: prefillRefs } = useDraftPrefillStore.getState();
    if (prefillRefs.length > 0) onAddRefs(prefillRefs);
    useDraftPrefillStore.getState().clear();
    textareaRef.current?.focus();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per prefill
  }, [appliedPrefill]);

  const update = (localId: string, change: Partial<DraftFile>) =>
    setFiles((current) =>
      current.map((file) => (file.localId === localId ? { ...file, ...change } : file)),
    );

  const fail = (localId: string, name: string, error: string) => {
    update(localId, { status: 'error', error, progress: 0 });
    setAnnouncement(`${name}: ${error}`);
  };

  const kept = (kind: DraftFile['kind']) =>
    filesRef.current.filter((file) => file.kind === kind && file.status !== 'error').length;

  const addImages = (list: File[]) => {
    for (const file of list) {
      if (kept('image') >= LOG_IMAGE_ATTACHMENTS_MAX) {
        toast.error(`Up to ${LOG_IMAGE_ATTACHMENTS_MAX} images per message.`);
        return;
      }
      const problem = !(LOG_IMAGE_TYPES as readonly string[]).includes(file.type)
        ? 'Please choose a PNG, JPG or WebP image.'
        : file.size > MAX_UPLOAD_BYTES
          ? `That image is too large. The limit is ${MAX_UPLOAD_BYTES / 1024 / 1024} MB.`
          : null;
      if (problem) {
        toast.error(problem);
        continue;
      }
      const localId = crypto.randomUUID();
      setFiles((current) => [
        ...current,
        {
          localId,
          kind: 'image',
          name: file.name,
          size: file.size,
          status: 'uploading',
          progress: 0,
          error: null,
          localUrl: URL.createObjectURL(file),
          attachment: null,
          secret: false,
        },
      ]);
      void (async () => {
        try {
          const attachment = await addImageAttachment(projectId, file, (progress) =>
            update(localId, { progress }),
          );
          if (!filesRef.current.some((entry) => entry.localId === localId)) {
            // Removed while it uploaded: the server's copy goes too.
            await removeLogAttachment(projectId, attachment.id).catch(() => undefined);
            return;
          }
          update(localId, { status: 'ready', progress: 1, attachment });
        } catch (error) {
          fail(localId, file.name, errorText(error, "Couldn't upload this image"));
        }
      })();
    }
  };

  /** A text file (or a long paste) read in the browser with the chat's rules, then kept on the server. */
  const addText = (
    name: string,
    size: number,
    read: Promise<{ ok: true; text: string } | { ok: false; error: string }>,
  ) => {
    const localId = crypto.randomUUID();
    const full = kept('text') >= LOG_TEXT_ATTACHMENTS_MAX;
    setFiles((current) => [
      ...current,
      {
        localId,
        kind: 'text',
        name,
        size,
        status: 'uploading',
        progress: 0,
        error: null,
        localUrl: null,
        attachment: null,
        secret: false,
      },
    ]);
    if (full) {
      fail(localId, name, `Up to ${LOG_TEXT_ATTACHMENTS_MAX} files per message`);
      return;
    }
    void (async () => {
      const result = await read;
      if (!result.ok) {
        fail(localId, name, result.error);
        return;
      }
      // YA2.8: keys go on the Secrets page, never in a message (the server refuses them too).
      if (looksLikeSecret(result.text)) {
        update(localId, { secret: true });
        fail(localId, name, 'Looks like a key: keys go on the Secrets page');
        return;
      }
      try {
        const attachment = await addTextAttachment(projectId, {
          name,
          mediaType: textFileMediaType(name),
          text: result.text,
        });
        if (!filesRef.current.some((entry) => entry.localId === localId)) {
          await removeLogAttachment(projectId, attachment.id).catch(() => undefined);
          return;
        }
        update(localId, { status: 'ready', progress: 1, attachment });
      } catch (error) {
        fail(localId, name, errorText(error, "Couldn't attach this file"));
      }
    })();
  };

  const addFiles = (list: FileList | File[]) => {
    if (disabled) return;
    const all = Array.from(list);
    const images = all.filter(isImageFile);
    if (images.length > 0) addImages(images);
    for (const file of all.filter((entry) => !isImageFile(entry))) {
      addText(file.name, file.size, readTextFile(file));
    }
  };

  useImperativeHandle(ref, () => ({ addFiles }));

  const remove = (file: DraftFile) => {
    setFiles((current) => current.filter((entry) => entry.localId !== file.localId));
    if (file.localUrl) URL.revokeObjectURL(file.localUrl);
    if (file.attachment) {
      void removeLogAttachment(projectId, file.attachment.id).catch(() => undefined);
    }
  };

  /** Backspace in an empty field takes off the last chip: files first, then references. */
  const removeLast = (): boolean => {
    const last = filesRef.current.at(-1);
    if (last) {
      remove(last);
      return true;
    }
    const lastRef = refs.at(-1);
    if (lastRef) {
      onRemoveRef(lastRef);
      return true;
    }
    return false;
  };

  const uploading = files.some((file) => file.status === 'uploading');
  const text = value.trim();
  const canSend =
    !disabled && !sending && !uploading && text.length > 0 && text.length <= LOG_MESSAGE_MAX;

  const send = async () => {
    if (!canSend) return;
    setSending(true);
    try {
      const entry = await postLogMessage(projectId, {
        text,
        refs,
        attachmentIds: files
          .filter((file) => file.status === 'ready' && file.attachment)
          .map((file) => file.attachment!.id),
      });
      for (const file of filesRef.current) if (file.localUrl) URL.revokeObjectURL(file.localUrl);
      setFiles(() => []);
      setValue('');
      setAnnouncement('');
      onClearRefs();
      queryClient.setQueryData(draftAttachmentsQuery(projectId).queryKey, []);
      void queryClient.invalidateQueries({ queryKey: queryKeys.projectLog(projectId) });
      onSent?.(entry);
    } catch (error) {
      toast.error(errorText(error, "That didn't send. Please try again."));
    } finally {
      setSending(false);
    }
  };

  const imagesFull = kept('image') >= LOG_IMAGE_ATTACHMENTS_MAX;
  const filesFull = kept('text') >= LOG_TEXT_ATTACHMENTS_MAX;
  const placeholder = app ? `Tell ${app} what to change…` : 'Tell your AI what to build or change…';

  return (
    <div className="flex flex-col gap-2 p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
      {refs.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {refs.map((logRef) => (
            <RefChip
              key={JSON.stringify(logRef)}
              logRef={logRef}
              onRemove={() => onRemoveRef(logRef)}
            />
          ))}
        </div>
      )}

      {files.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {files.map((file) =>
            file.kind === 'image' ? (
              <div
                key={file.localId}
                className="relative size-14 shrink-0 animate-pop overflow-hidden rounded-lg border"
                title={file.error ?? file.name}
              >
                {file.localUrl ? (
                  <img src={file.localUrl} alt="" className="size-full object-cover" />
                ) : file.attachment ? (
                  <AttachmentThumb
                    projectId={projectId}
                    attachment={file.attachment}
                    className="size-full rounded-none border-0"
                  />
                ) : null}
                {file.status === 'uploading' && (
                  <Progress
                    value={file.progress * 100}
                    className="absolute inset-x-1 bottom-1 h-1"
                  />
                )}
                {file.error && (
                  <span className="absolute inset-0 flex items-center justify-center bg-destructive/80 p-1 text-center text-[9px] text-white">
                    {file.error}
                  </span>
                )}
                <button
                  type="button"
                  aria-label={`Remove ${file.name}`}
                  onClick={() => remove(file)}
                  className="absolute top-0.5 right-0.5 rounded-full bg-black/60 p-0.5 text-white"
                >
                  <X aria-hidden className="size-3" />
                </button>
              </div>
            ) : (
              <ComposerFileChip
                key={file.localId}
                file={{
                  localId: file.localId,
                  name: file.name,
                  size: file.size,
                  status:
                    file.status === 'uploading'
                      ? 'reading'
                      : file.status === 'error'
                        ? 'error'
                        : 'ready',
                  text: '',
                  error: file.error,
                  secret: file.secret,
                }}
                long={false}
                onRemove={() => remove(file)}
              />
            ),
          )}
        </div>
      )}
      <output className="sr-only">{announcement}</output>

      {isOffline && (
        <p className="text-xs text-muted-foreground">You&apos;re offline. Reconnect to send.</p>
      )}

      <LockTip reason={locked}>
        <div className="relative flex flex-col overflow-hidden rounded-xl bg-rail ring-1 ring-border transition-[box-shadow] duration-300 ease-smooth focus-within:shadow-soft focus-within:ring-slate/40 motion-reduce:transition-none">
          <input
            ref={imageInputRef}
            type="file"
            accept={IMAGE_FILE_ACCEPT}
            multiple
            hidden
            data-testid="log-image-input"
            onChange={(event) => {
              if (event.target.files) addFiles(event.target.files);
              event.target.value = '';
            }}
          />
          <input
            ref={textInputRef}
            type="file"
            accept={TEXT_FILE_ACCEPT}
            multiple
            hidden
            data-testid="log-text-input"
            onChange={(event) => {
              if (event.target.files) addFiles(event.target.files);
              event.target.value = '';
            }}
          />
          <Textarea
            // The builder's "focus the message field" shortcut finds it by this id, as it does the chat's.
            id="chat-composer"
            aria-label="Message to your AI"
            ref={textareaRef}
            value={value}
            disabled={disabled && !locked}
            readOnly={Boolean(locked)}
            aria-disabled={locked ? true : undefined}
            rows={1}
            maxLength={LOG_MESSAGE_MAX}
            placeholder={placeholder}
            className={cn(
              'max-h-48 min-h-10 w-full resize-none rounded-none border-0 bg-transparent px-4 pt-3 pb-0 hover:border-0 focus-visible:bg-transparent focus-visible:ring-0 disabled:bg-transparent dark:bg-transparent dark:disabled:bg-transparent',
              locked && 'cursor-not-allowed',
            )}
            onChange={(event) => setValue(event.target.value)}
            onPaste={(event) => {
              const pasted = Array.from(event.clipboardData.files);
              if (pasted.length > 0) {
                event.preventDefault();
                addFiles(pasted);
                return;
              }
              // A paste longer than a message becomes a file (the chat's FA0.3).
              const raw = event.clipboardData.getData('text/plain');
              if (raw.length > PASTE_TO_FILE_CHARS) {
                event.preventDefault();
                const body = pastedText(raw);
                if (!body) return;
                const name = pastedTextName(filesRef.current.map((file) => file.name));
                addText(name, utf8Length(body), Promise.resolve({ ok: true, text: body }));
                toast('Long paste added as a file');
              }
            }}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
                event.preventDefault();
                void send();
                return;
              }
              if (
                event.key === 'Backspace' &&
                value === '' &&
                !event.nativeEvent.isComposing &&
                removeLast()
              ) {
                event.preventDefault();
              }
            }}
          />
          <div className="flex items-center gap-1.5 px-2 pb-1.5">
            <DropdownMenu modal={false}>
              <Tooltip>
                <TooltipTrigger asChild>
                  <DropdownMenuTrigger asChild>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-sm"
                      aria-label="Add images or files"
                      disabled={disabled}
                      className="group rounded-full transition-colors aria-expanded:bg-mist"
                    >
                      <Plus
                        aria-hidden
                        className="size-4 transition-transform duration-300 ease-smooth group-aria-expanded:rotate-45 motion-reduce:transition-none"
                      />
                    </Button>
                  </DropdownMenuTrigger>
                </TooltipTrigger>
                <TooltipContent side="top">Add images or files</TooltipContent>
              </Tooltip>
              <DropdownMenuContent side="top" align="start" sideOffset={8} className="w-64">
                <DropdownMenuItem
                  disabled={imagesFull}
                  onSelect={() => imageInputRef.current?.click()}
                  className="gap-3 py-2"
                >
                  <ImageIcon aria-hidden className="text-muted-foreground" />
                  <span className="flex flex-col">
                    <span>Photos or screenshots</span>
                    <span className="text-xs text-muted-foreground">
                      {imagesFull
                        ? `Already ${LOG_IMAGE_ATTACHMENTS_MAX} on this message`
                        : `Up to ${LOG_IMAGE_ATTACHMENTS_MAX}`}
                    </span>
                  </span>
                </DropdownMenuItem>
                <DropdownMenuItem
                  disabled={filesFull}
                  onSelect={() => textInputRef.current?.click()}
                  className="gap-3 py-2"
                >
                  <FileText aria-hidden className="text-muted-foreground" />
                  <span className="flex flex-col">
                    <span>Files</span>
                    <span className="text-xs text-muted-foreground">
                      {filesFull
                        ? `Already ${LOG_TEXT_ATTACHMENTS_MAX} on this message`
                        : `Up to ${LOG_TEXT_ATTACHMENTS_MAX}: .txt, .md, .csv, .json`}
                    </span>
                  </span>
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
            <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">
              {workingApp && `${workingApp} is working and will see this in its next step`}
            </span>
            {locked ? (
              <Button
                type="button"
                size="icon-sm"
                aria-disabled
                aria-label={locked}
                className="cursor-not-allowed rounded-full opacity-50 hover:bg-primary"
                onClick={(event) => event.preventDefault()}
              >
                <Lock aria-hidden className="size-3.5" />
              </Button>
            ) : (
              <Button
                type="button"
                size="icon-sm"
                aria-label="Send"
                disabled={!canSend}
                onClick={() => void send()}
                className="rounded-full"
              >
                <ArrowUp aria-hidden className="size-4" />
              </Button>
            )}
          </div>
        </div>
      </LockTip>

      {value.length >= COUNTER_THRESHOLD && (
        <p
          className={cn(
            'text-right text-xs',
            value.length >= LOG_MESSAGE_MAX ? 'text-destructive' : 'text-muted-foreground',
          )}
        >
          {value.length}/{LOG_MESSAGE_MAX}
        </p>
      )}
    </div>
  );
}
