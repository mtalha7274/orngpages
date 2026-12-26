import { KeyRequired, useServiceReady } from '@/features/install-keys/KeyRequired';
import {
  type ChatAttachment,
  IMAGE_FILE_ACCEPT,
  MAX_IMAGE_ATTACHMENTS,
  MAX_TEXT_ATTACHMENTS,
  MAX_TEXT_FILES_CHARS,
  PASTE_TO_FILE_CHARS,
  type SectionRef,
  TEXT_FILE_ACCEPT,
  type TextFileUpload,
} from '@repo/shared/agent';
import {
  ArrowUp,
  ChevronDown,
  FileText,
  ImageIcon,
  Lock,
  Plus,
  Square,
  SquareDashedMousePointer,
  X,
} from 'lucide-react';
import { edition } from '@/edition/registry';
import {
  type ReactElement,
  type Ref,
  useCallback,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from 'react';
import { useParams } from 'react-router';
import { toast } from '@/lib/toast';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { MODEL_TIER_OPTIONS, useModelTierStore } from '@/features/agent/model-tier';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { Progress } from '@/components/ui/progress';
import { Textarea } from '@/components/ui/textarea';
import { uploadImage, validateImageFile } from '@/features/assets/upload';
import { useIsOffline } from '@/lib/network-status';
import { cn } from '@/lib/utils';
import {
  filesAreLong,
  isImageFile,
  looksLikeSecret,
  looksLikeTextFile,
  type PendingTextFile,
  pastedText,
  pastedTextName,
  readDraftFiles,
  readTextFile,
  type TextFileError,
  toUploads,
  utf8Length,
  writeDraftFiles,
} from '../text-files';
import { ComposerFileChip } from './FileChip';

const MAX_LENGTH = 4000;
const COUNTER_THRESHOLD = 3500;
const MAX_LINES_PX = 160;
const LIMITS_NOTE = `Up to ${MAX_IMAGE_ATTACHMENTS} images and ${MAX_TEXT_ATTACHMENTS} files per message.`;

/** A picked image, shown from the browser's memory, which is given back once it's off the message. */
function LocalImage({ file }: { file: File }) {
  const show = useCallback(
    (image: HTMLImageElement) => {
      const url = URL.createObjectURL(file);
      image.src = url;
      return () => URL.revokeObjectURL(url);
    },
    [file],
  );
  return <img ref={show} alt="" className="size-full object-cover" />;
}

interface PendingAttachment {
  localId: string;
  file: File;
  progress: number;
  error: string | null;
  asset: ChatAttachment | null;
  /** PLAN-MODE-PLAN PM6: held here until sent, then uploaded to the project that message creates. */
  deferred?: boolean;
}

/** Lets the chat panel attach images and files dropped anywhere on it. */
export interface ComposerHandle {
  addFiles: (files: FileList | File[]) => void;
}

export interface ComposerSubmit {
  text: string;
  attachments: ChatAttachment[];
  sectionRefs: SectionRef[];
  /** Images held for upload (`deferUploads`). */
  files: File[];
  /** CHAT-ATTACHMENTS-PLAN FA1.5: text files read in the browser, sent with the message. */
  textFiles: TextFileUpload[];
}

interface ComposerProps {
  /** The AI is working in this chat: Stop shows next to Send, and sending steers the running work (A8.4.1). */
  working: boolean;
  budgetExceededUntil: string | null;
  sectionRefs: SectionRef[];
  onRemoveSectionRef: (ref: SectionRef) => void;
  onSubmit: (input: ComposerSubmit) => void;
  /** The chat is still connecting: typing works, sending waits (so a quick first message isn't dropped). */
  ready?: boolean;
  onStop: () => void;
  value: string;
  onValueChange: (text: string) => void;
  /** PLAN-MODE-PLAN PM6: there's no project to upload to yet, so attached images are held and sent as `files`. */
  deferUploads?: boolean;
  placeholder?: string;
  /** FA1.6: attached text files are kept with the draft across a reload, under this key (the chat's id). */
  draftKey?: string;
  /** MCP-FIRST-PLAN: the same field for a message to the owner's own AI (the project log): text only, no "+" and no
   * credits note. */
  textOnly?: boolean;
  /** The field's accessible name, when the placeholder isn't enough. */
  label?: string;
  /** Can't send yet, and why (shown on the lock that takes Send's place): the field is disabled. */
  locked?: string;
  ref?: Ref<ComposerHandle>;
}

/** While the field is locked, hovering anywhere on it says why. */
function LockTip({ reason, children }: { reason: string | undefined; children: ReactElement }) {
  if (!reason) {
    return children;
  }
  return (
    <Tooltip>
      <TooltipTrigger asChild>{children}</TooltipTrigger>
      <TooltipContent side="top">{reason}</TooltipContent>
    </Tooltip>
  );
}

/** Composer with auto-growing textarea and attachments (F7.5, CHAT-ATTACHMENTS-PLAN FA1): "+" opens Photos and Files,
 * and pasted or dropped images and text files attach too (the chat panel calls `addFiles` through `ref`). A long paste
 * becomes a "Pasted text" file (FA0.3). Never disabled while the AI works: a message sent mid-run is folded into it,
 * and Stop sits next to Send (A8.4.1). */
export function Composer({
  working,
  budgetExceededUntil,
  sectionRefs,
  onRemoveSectionRef,
  onSubmit,
  onStop,
  value,
  ready = true,
  onValueChange,
  deferUploads = false,
  placeholder,
  draftKey,
  textOnly = false,
  label,
  locked,
  ref,
}: ComposerProps) {
  // OS1.3.7: a low balance, under the box (hosted; credits aren't metered self-hosted).
  const ComposerNote = edition().billing?.ComposerNote;
  const { projectId = '' } = useParams();
  const isOffline = useIsOffline();
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const imageInputRef = useRef<HTMLInputElement>(null);
  const textInputRef = useRef<HTMLInputElement>(null);
  const [attachments, setAttachmentsState] = useState<PendingAttachment[]>([]);
  // Refs mirror the lists, so files added in quick succession (a drop, then a paste) count against the limits
  // before React has re-rendered.
  const attachmentsRef = useRef(attachments);
  const setAttachments = (update: (current: PendingAttachment[]) => PendingAttachment[]) => {
    attachmentsRef.current = update(attachmentsRef.current);
    setAttachmentsState(attachmentsRef.current);
  };
  const [textFiles, setTextFilesState] = useState<PendingTextFile[]>(() =>
    draftKey ? readDraftFiles(draftKey) : [],
  );
  const textFilesRef = useRef(textFiles);
  const setTextFiles = (update: (current: PendingTextFile[]) => PendingTextFile[]) => {
    textFilesRef.current = update(textFilesRef.current);
    setTextFilesState(textFilesRef.current);
  };
  /** FA10.1: the latest file that couldn't be attached, for screen readers. */
  const [announcement, setAnnouncement] = useState('');
  const isActive = working;
  // OPEN-SOURCE-PLAN OS2.2.3: a self-hosted install's chat is off until it has an AI key.
  const aiReady = useServiceReady('ai');
  const disabled = isOffline || Boolean(budgetExceededUntil) || Boolean(locked) || !aiReady;
  const uploading = attachments.some(
    (attachment) => !attachment.asset && !attachment.error && !attachment.deferred,
  );
  const readyFiles = textFiles.filter((file) => file.status === 'ready');
  const reading = textFiles.some((file) => file.status === 'reading');
  const keptFiles = textFiles.filter((file) => file.status !== 'error').length;
  const longFiles = filesAreLong(readyFiles.map((file) => file.text));
  const secretFiles = readyFiles.filter((file) => file.secret);
  const imagesFull = attachments.length >= MAX_IMAGE_ATTACHMENTS;
  const filesFull = keptFiles >= MAX_TEXT_ATTACHMENTS;
  const hasContent =
    Boolean(value.trim()) ||
    attachments.some((entry) => entry.asset || entry.deferred) ||
    readyFiles.length > 0;

  useEffect(() => {
    if (draftKey) {
      writeDraftFiles(draftKey, textFiles);
    }
  }, [draftKey, textFiles]);

  useEffect(() => {
    const el = textareaRef.current;
    if (!el) {
      return;
    }
    el.style.height = value ? 'auto' : '';
    // In an environment with no real layout (jsdom in tests), scrollHeight is always 0; leave sizing to CSS
    // (min-h-10/max-h-40) rather than collapsing the textarea to an unusable, unfocusable 0px.
    if (el.scrollHeight > 0) {
      el.style.height = `${Math.min(el.scrollHeight, MAX_LINES_PX)}px`;
    }
  }, [value]);

  const failFile = (name: string, error: TextFileError) => setAnnouncement(`${name}: ${error}`);

  /** FA2: read in the browser (instant feedback; the server reads it again). Limits are checked in order. */
  const addTextFiles = (list: File[]) => {
    for (const file of list) {
      const localId = crypto.randomUUID();
      const entry: PendingTextFile = {
        localId,
        name: file.name,
        size: file.size,
        status: 'reading',
        text: '',
        error: null,
        secret: false,
      };
      const kept = textFilesRef.current.filter((current) => current.status !== 'error').length;
      const error: TextFileError | null = !looksLikeTextFile(file)
        ? 'Not a text file'
        : kept >= MAX_TEXT_ATTACHMENTS
          ? 'Up to 3 files per message'
          : null;
      if (error) {
        setTextFiles((current) => [...current, { ...entry, status: 'error', error }]);
        failFile(file.name, error);
        continue;
      }
      setTextFiles((current) => [...current, entry]);
      void finishReading(file, localId);
    }
  };

  const finishReading = async (file: File, localId: string) => {
    const result = await readTextFile(file);
    let failure: TextFileError | null = null;
    setTextFiles((current) =>
      current.flatMap((existing) => {
        if (existing.localId !== localId) {
          return [existing];
        }
        if (!result.ok) {
          failure = result.error;
          return [{ ...existing, status: 'error', error: result.error }];
        }
        const others = current.filter(
          (other) => other.localId !== localId && other.status === 'ready',
        );
        // The same file picked twice is kept once.
        if (
          others.some(
            (other) =>
              other.name === existing.name &&
              other.size === existing.size &&
              other.text === result.text,
          )
        ) {
          return [];
        }
        const total =
          others.reduce((sum, other) => sum + other.text.length, 0) + result.text.length;
        if (total > MAX_TEXT_FILES_CHARS) {
          failure = 'Too long with the other files';
          return [{ ...existing, status: 'error', error: failure }];
        }
        return [
          {
            ...existing,
            status: 'ready',
            text: result.text,
            secret: looksLikeSecret(result.text),
          },
        ];
      }),
    );
    if (failure) {
      failFile(file.name, failure);
    }
  };

  /** FA0.3: a paste longer than a message becomes a "Pasted text" file instead of being cut off. */
  const addPastedText = (raw: string) => {
    const text = pastedText(raw);
    if (!text) {
      return;
    }
    const current = textFilesRef.current;
    const name = pastedTextName(current.map((file) => file.name));
    const entry: PendingTextFile = {
      localId: crypto.randomUUID(),
      name,
      size: utf8Length(text),
      status: 'ready',
      text,
      error: null,
      secret: looksLikeSecret(text),
    };
    const readyNow = current.filter((file) => file.status === 'ready');
    const kept = current.filter((file) => file.status !== 'error').length;
    const error: TextFileError | null =
      kept >= MAX_TEXT_ATTACHMENTS
        ? 'Up to 3 files per message'
        : readyNow.reduce((sum, file) => sum + file.text.length, 0) + text.length >
            MAX_TEXT_FILES_CHARS
          ? 'Too long with the other files'
          : null;
    setTextFiles((list) => [
      ...list,
      error ? { ...entry, status: 'error', error, text: '', secret: false } : entry,
    ]);
    if (error) {
      failFile(name, error);
      return;
    }
    toast('Long paste added as a file');
  };

  const addFiles = (files: FileList | File[]) => {
    if (disabled || textOnly) {
      return;
    }
    const all = Array.from(files);
    const others = all.filter((file) => !isImageFile(file));
    if (others.length > 0) {
      addTextFiles(others);
    }
    const images = all.filter(isImageFile);
    if (images.length > 0) {
      addImages(images);
    }
  };

  const addImages = (all: File[]) => {
    const list = all.slice(0, Math.max(0, MAX_IMAGE_ATTACHMENTS - attachmentsRef.current.length));
    if (list.length < all.length) {
      toast.error(LIMITS_NOTE);
    }
    for (const file of list) {
      const problem = validateImageFile(file, 'UPLOAD');
      const localId = crypto.randomUUID();
      if (problem) {
        toast.error(problem);
        continue;
      }
      if (deferUploads) {
        setAttachments((current) => [
          ...current,
          { localId, file, progress: 0, error: null, asset: null, deferred: true },
        ]);
        continue;
      }
      setAttachments((current) => [
        ...current,
        { localId, file, progress: 0, error: null, asset: null },
      ]);
      void uploadImage(projectId, file, 'UPLOAD', (progress) =>
        setAttachments((current) =>
          current.map((entry) => (entry.localId === localId ? { ...entry, progress } : entry)),
        ),
      )
        .then((uploaded) =>
          setAttachments((current) =>
            current.map((entry) => {
              if (entry.localId !== localId) {
                return entry;
              }
              // A large file processes async (B6.1.3) and comes back without a URL yet — this composer
              // doesn't poll, so treat it as failed rather than attach an image with nothing to show.
              if (!uploaded.url) {
                return {
                  ...entry,
                  error: 'This image is still processing. Try a smaller one for now',
                };
              }
              return {
                ...entry,
                asset: {
                  id: uploaded.id,
                  url: uploaded.url,
                  mimeType: uploaded.mimeType,
                  name: file.name,
                },
              };
            }),
          ),
        )
        .catch(() =>
          setAttachments((current) =>
            current.map((entry) =>
              entry.localId === localId ? { ...entry, error: "Couldn't upload this image" } : entry,
            ),
          ),
        );
    }
  };

  useImperativeHandle(ref, () => ({ addFiles }));

  const removeAttachment = (localId: string) => {
    setAttachments((current) => current.filter((entry) => entry.localId !== localId));
  };

  const removeTextFile = (localId: string) => {
    setTextFiles((current) => current.filter((entry) => entry.localId !== localId));
  };

  /** FA10.2: Backspace in an empty message takes off the last chip (files first, then images). */
  const removeLastChip = (): boolean => {
    const lastFile = textFilesRef.current.at(-1);
    if (lastFile) {
      removeTextFile(lastFile.localId);
      return true;
    }
    const lastImage = attachmentsRef.current.at(-1);
    if (lastImage) {
      removeAttachment(lastImage.localId);
      return true;
    }
    return false;
  };

  const send = () => {
    const text = value.trim();
    if (!hasContent || text.length > MAX_LENGTH || uploading || reading || disabled || !ready) {
      return;
    }
    const readyAttachments = attachments
      .filter((entry) => entry.asset)
      .map((entry) => entry.asset!);
    const files = attachments.filter((entry) => entry.deferred).map((entry) => entry.file);
    onSubmit({
      text,
      attachments: readyAttachments,
      sectionRefs,
      files,
      textFiles: toUploads(textFilesRef.current),
    });
    onValueChange('');
    setAttachments(() => []);
    setTextFiles(() => []);
    setAnnouncement('');
  };

  return (
    <div
      // The bottom inset keeps the field clear of the phone's home bar / gesture handle.
      className="flex flex-col gap-2 p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]"
    >
      {!aiReady && <KeyRequired service="ai">The AI chat needs an AI key to work.</KeyRequired>}
      {sectionRefs.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {sectionRefs.map((sectionRef) => (
            <span
              key={`${sectionRef.sectionId}:${sectionRef.source ?? ''}`}
              className="flex max-w-full animate-pop items-center gap-1.5 rounded-md bg-mist py-0.5 pr-1.5 pl-2 text-xs font-medium"
            >
              <SquareDashedMousePointer
                aria-hidden
                className="size-3 shrink-0 text-muted-foreground"
              />
              <span className="truncate">{sectionRef.label}</span>
              <button
                type="button"
                aria-label={`Remove ${sectionRef.label} reference`}
                onClick={() => onRemoveSectionRef(sectionRef)}
                className="shrink-0 rounded-full p-0.5 hover:bg-raised"
              >
                <X aria-hidden className="size-3" />
              </button>
            </span>
          ))}
        </div>
      )}

      {(attachments.length > 0 || textFiles.length > 0) && (
        // FA1.2: images and files share one row that wraps.
        <div className="flex flex-wrap gap-2">
          {attachments.map((attachment) => (
            <div
              key={attachment.localId}
              className="relative size-14 shrink-0 animate-pop overflow-hidden rounded-lg border"
            >
              <LocalImage file={attachment.file} />
              {!attachment.asset && !attachment.error && !attachment.deferred && (
                <Progress
                  value={attachment.progress * 100}
                  className="absolute inset-x-1 bottom-1 h-1"
                />
              )}
              {attachment.error && (
                <span className="absolute inset-0 flex items-center justify-center bg-destructive/80 p-1 text-center text-[9px] text-white">
                  {attachment.error}
                </span>
              )}
              <button
                type="button"
                aria-label={`Remove ${attachment.file.name}`}
                onClick={() => removeAttachment(attachment.localId)}
                className="absolute top-0.5 right-0.5 rounded-full bg-black/60 p-0.5 text-white"
              >
                <X aria-hidden className="size-3" />
              </button>
            </div>
          ))}
          {textFiles.map((file) => (
            <ComposerFileChip
              key={file.localId}
              file={file}
              long={longFiles}
              onRemove={() => removeTextFile(file.localId)}
            />
          ))}
        </div>
      )}

      {/* FA8.2: a key in a file is the owner's call to send; it's said once, plainly, before they do. */}
      <output className="block empty:hidden">
        {secretFiles.length > 0 && (
          <p className="text-xs leading-relaxed text-warning-soft-foreground">
            {secretFiles.length === 1 ? secretFiles[0]!.name : 'These files'}{' '}
            {secretFiles.length === 1 ? 'looks' : 'look'} like a secret key: remove it before
            sending, or keep it out of the chat.
          </p>
        )}
      </output>
      <output className="sr-only">{announcement}</output>

      {(isOffline || budgetExceededUntil) && (
        <p className="text-xs text-muted-foreground">
          {isOffline
            ? "You're offline. Reconnect to keep chatting."
            : `We've done a lot today! I'll be ready again at ${budgetExceededUntil}`}
        </p>
      )}

      {/* PLAN-MODE-PLAN PM5: two rows, the message on top and its actions below (attach left; stop and send right). */}
      <LockTip reason={locked}>
        <div
          className={cn(
            'relative flex flex-col overflow-hidden rounded-xl bg-rail ring-1 ring-border transition-[box-shadow] duration-300 ease-smooth focus-within:shadow-soft focus-within:ring-slate/40',
            isActive && 'shadow-soft ring-slate/30',
          )}
        >
          {isActive && <span aria-hidden className="working-border animate-in fade-in" />}
          {/* FA1.1: one picker per menu item; each accepts by MIME and extension (browsers get `.md` wrong). */}
          <input
            ref={imageInputRef}
            type="file"
            accept={IMAGE_FILE_ACCEPT}
            multiple
            hidden
            data-testid="image-input"
            onChange={(event) => {
              if (event.target.files) {
                addFiles(event.target.files);
              }
              event.target.value = '';
            }}
          />
          <input
            ref={textInputRef}
            type="file"
            accept={TEXT_FILE_ACCEPT}
            multiple
            hidden
            data-testid="text-file-input"
            onChange={(event) => {
              if (event.target.files) {
                addFiles(event.target.files);
              }
              event.target.value = '';
            }}
          />

          <Textarea
            id="chat-composer"
            aria-label={label}
            ref={textareaRef}
            value={value}
            // Locked: it looks the same and only reads (the tooltip says why), so not `disabled`.
            disabled={disabled && !locked}
            readOnly={Boolean(locked)}
            aria-disabled={locked ? true : undefined}
            rows={1}
            maxLength={MAX_LENGTH}
            placeholder={placeholder ?? (isActive ? 'Add while AI works…' : 'Describe a change…')}
            className={cn(
              // Disabled (no AI key, offline, out of credits): the same field, dimmed, not the textarea's grey fill
              // (it covered only the field's top half, above the toolbar).
              'max-h-40 min-h-10 w-full resize-none rounded-none border-0 bg-transparent px-4 pt-3 pb-0 hover:border-0 focus-visible:bg-transparent focus-visible:ring-0 disabled:bg-transparent dark:bg-transparent dark:disabled:bg-transparent',
              locked && 'cursor-not-allowed',
            )}
            onChange={(event) => onValueChange(event.target.value)}
            onPaste={(event) => {
              // A pasted screenshot or a copied file attaches like a dropped one (FA1.3).
              if (textOnly) {
                return;
              }
              const files = Array.from(event.clipboardData.files);
              if (files.length > 0) {
                event.preventDefault();
                addFiles(files);
                return;
              }
              // FA0.3: a paste longer than a message becomes a file; shorter text pastes as text.
              const pasted = event.clipboardData.getData('text/plain');
              if (pasted.length > PASTE_TO_FILE_CHARS) {
                event.preventDefault();
                addPastedText(pasted);
              }
            }}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
                event.preventDefault();
                send();
                return;
              }
              if (
                event.key === 'Backspace' &&
                value === '' &&
                !event.nativeEvent.isComposing &&
                removeLastChip()
              ) {
                event.preventDefault();
              }
            }}
          />

          <div className="flex items-center gap-1.5 px-2 pb-1.5">
            {/* FA1.1 / FA0.6: "+" opens a small menu, Photos and Files, each with its own picker. */}
            {!textOnly && (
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
                        // aria-expanded, not data-state: the tooltip's data-state wins on this shared trigger.
                        className="group rounded-full transition-colors aria-expanded:bg-mist"
                      >
                        <Plus
                          aria-hidden
                          className="size-4 transition-transform duration-300 ease-smooth group-active:scale-90 group-aria-expanded:rotate-45 motion-reduce:transition-none"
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
                      <span>Photos</span>
                      <span className="text-xs text-muted-foreground">
                        {imagesFull ? 'Already 4 on this message' : 'Up to 4'}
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
                          ? 'Already 3 on this message'
                          : 'Up to 3: .txt, .md, .csv, .json'}
                      </span>
                    </span>
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            )}
            <ModelPicker disabled={disabled} />
            <span className="flex-1" />
            {isActive && (
              <Button
                type="button"
                variant="secondary"
                size="icon-sm"
                aria-label="Stop"
                onClick={onStop}
                className="relative shrink-0 rounded-full"
              >
                {/* The working ring runs along the button's edge, drawn inward, so Stop is the same size as Send. */}
                <span
                  aria-hidden
                  className="pointer-events-none absolute inset-0 rounded-full border-[1.5px] border-transparent border-t-foreground/60 border-r-foreground/20 motion-safe:animate-spin"
                />
                <Square aria-hidden className="size-2.5 fill-current" />
              </Button>
            )}
            {locked ? (
              // Send's own button with a lock, dimmed like Send with nothing to send.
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
                aria-label={isActive ? 'Send while the AI works' : 'Send'}
                disabled={disabled || !ready || !hasContent || uploading || reading}
                onClick={send}
                className="rounded-full"
              >
                <ArrowUp aria-hidden className="size-4" />
              </Button>
            )}
          </div>
        </div>
      </LockTip>

      {!textOnly && ComposerNote && <ComposerNote />}

      {value.length >= COUNTER_THRESHOLD && (
        <p
          className={cn(
            'text-right text-xs',
            value.length >= MAX_LENGTH ? 'text-destructive' : 'text-muted-foreground',
          )}
        >
          {value.length}/{MAX_LENGTH}
        </p>
      )}
    </div>
  );
}

/** AI-SETTINGS-PLAN AM2: Fast (the default) or Capable, for the messages this owner sends from now on. */
function ModelPicker({ disabled }: { disabled?: boolean }) {
  const tier = useModelTierStore((state) => state.tier);
  const setTier = useModelTierStore((state) => state.setTier);
  return (
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          disabled={disabled}
          aria-label={`Model: ${tier === 'capable' ? 'Capable' : 'Fast'}`}
          className="group h-8 gap-1 rounded-full px-2.5 text-[13px] text-muted-foreground transition-colors hover:text-foreground aria-expanded:bg-mist aria-expanded:text-foreground"
        >
          {tier === 'capable' ? 'Capable' : 'Fast'}
          <ChevronDown
            aria-hidden
            className="size-3.5 transition-transform duration-200 group-aria-expanded:rotate-180 motion-reduce:transition-none"
          />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent side="top" align="start" sideOffset={8} className="w-64">
        <DropdownMenuRadioGroup
          value={tier}
          onValueChange={(value) => setTier(value === 'capable' ? 'capable' : 'fast')}
        >
          {MODEL_TIER_OPTIONS.map((option) => (
            <DropdownMenuRadioItem key={option.tier} value={option.tier} className="py-2">
              <span className="flex flex-col">
                <span>{option.label}</span>
                <span className="text-xs text-muted-foreground">{option.help}</span>
              </span>
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
