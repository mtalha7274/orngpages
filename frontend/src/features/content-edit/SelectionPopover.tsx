import { type ContentEditOp, type EditableElement, isRegionId } from '@repo/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronsUp, ImagePlus, Link2, LoaderCircle, Sparkles, Trash2, X } from 'lucide-react';
import {
  type FormEvent,
  type ReactNode,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { ConfirmDialog } from '@/components/common/ConfirmDialog';
import { Input } from '@/components/ui/input';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { validateImageFile } from '@/features/assets/upload';
import { useDraftPrefillStore } from '@/features/agent/draft-store';
import { useBuilderChat } from '@/features/auth/hooks';
import { useUndoChangeSet } from '@/features/agent/use-undo-change-set';
import type { PreviewCommand, PreviewRect } from '@/features/preview/preview-types';
import { projectQuery } from '@/features/projects/api';
import { isApiError } from '@/lib/api/errors';
import { queryKeys } from '@/lib/api/query-keys';
import { env } from '@/lib/env';
import { GLASS } from '@/lib/glass';
import { toast } from '@/lib/toast';
import { cn } from '@/lib/utils';
import { importImageLink, saveContentEdit, uploadPhoto } from './api';

type SendToPreview = (type: PreviewCommand['type'], payload?: Record<string, unknown>) => void;

/** Room kept clear at the bottom for the floating toolbar. */
const TOOLBAR_SPACE = 72;
const GAP = 8;
const EDGE = 8;

/** A site path is shown as a full address (`https://shop.example.com/about`) so it reads like — and can be
 * swapped for — any other link. */
function toDisplayHref(href: string, siteBase: string): string {
  return siteBase && href.startsWith('/') ? `${siteBase}${href}` : href;
}

/** Back to what the site's code stores: its own address becomes a path again, a bare `google.com` gets
 * `https://`, and anything with a scheme (`mailto:`, `tel:`) or an anchor stays as typed. */
function toStoredHref(value: string, siteBase: string): string {
  const trimmed = value.trim();
  if (siteBase && trimmed.toLowerCase().startsWith(siteBase.toLowerCase())) {
    return trimmed.slice(siteBase.length) || '/';
  }
  if (/^[a-z][a-z0-9+.-]*:/i.test(trimmed) || trimmed.startsWith('/') || trimmed.startsWith('#')) {
    return trimmed;
  }
  return `https://${trimmed}`;
}

const UNSAFE_HREF = /^\s*(?:javascript|data|vbscript):/i;

function saveError(error: unknown) {
  toast.error(
    isApiError(error) && error.status === 409
      ? 'The AI just changed this section. Select it again and redo your change.'
      : isApiError(error) && error.status === 422 && error.message
        ? error.message
        : "That change didn't save. Please try again.",
  );
}

interface SelectionPopoverProps {
  projectId: string;
  element: EditableElement;
  /** The element's box in the preview panel's coordinates. */
  rect: PreviewRect;
  /** The page the preview shows, for removing a section from it. */
  pagePath: string;
  onPreviewCommand: SendToPreview;
  /** Bumped when Delete is pressed in the preview (E3.3). */
  removeNonce: number;
  onElementChange: (element: EditableElement) => void;
  /** Moves to the chat, where the selection is already attached. */
  onAskAi: () => void;
  onClose: () => void;
}

/**
 * The Select tool's actions, floating beside the selected element: ask the AI, replace an image, change where a
 * link goes, step out to the box around it, or remove it. Every save goes through the same build check as the
 * AI's edits and shows up in Undo.
 */
export function SelectionPopover({
  projectId,
  element,
  rect,
  pagePath,
  onPreviewCommand,
  removeNonce,
  onElementChange,
  onAskAi,
  onClose,
}: SelectionPopoverProps) {
  const queryClient = useQueryClient();
  // MCP-FIRST-PLAN MF1.5: without the AI chat, nothing here hands work to it.
  const builderChat = useBuilderChat();
  const { undo } = useUndoChangeSet(projectId);
  const project = useQuery(projectQuery(projectId)).data;
  const siteBase = project
    ? (
        project.liveUrl ?? `${window.location.protocol}//${project.slug}.${env.VITE_ROOT_DOMAIN}`
      ).replace(/\/+$/, '')
    : '';
  const ref = useRef<HTMLDivElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const [position, setPosition] = useState<{ top: number; left: number } | null>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [field, setField] = useState<'link' | 'image-link' | null>(null);
  const [href, setHref] = useState(() => toDisplayHref(element.href ?? '', siteBase));
  const [imageLink, setImageLink] = useState('');
  const [confirmRemove, setConfirmRemove] = useState(false);

  const isSection = element.kind === 'section';
  const isImage = element.kind === 'image' || element.kind === 'image-slot';
  const hasParent = (element.parents?.length ?? 0) > 0;
  const canRemove = isSection || Boolean(element.source);
  const label = isSection
    ? `${element.sectionLabel} section`
    : (element.label?.split(':')[0] ?? element.sectionLabel);
  const what = isSection
    ? `the ${element.sectionLabel.toLowerCase()} section`
    : label.toLowerCase();

  // Its own size changes as a field opens or a label loads.
  useLayoutEffect(() => {
    const node = ref.current;
    if (!node) {
      return undefined;
    }
    const measure = () => setSize({ width: node.offsetWidth, height: node.offsetHeight });
    measure();
    if (typeof ResizeObserver === 'undefined') {
      return undefined;
    }
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  // Below the element when there's room, else above it, else inside its top edge; always inside the panel.
  useLayoutEffect(() => {
    const panel = ref.current?.offsetParent;
    if (!(panel instanceof HTMLElement)) {
      return;
    }
    const { width, height } = size;
    const bottomLimit = panel.clientHeight - TOOLBAR_SPACE;
    const visible = rect.top + rect.height > 0 && rect.top < bottomLimit;
    if (!visible) {
      setPosition(null);
      return;
    }
    let top = rect.top + rect.height + GAP;
    if (top + height > bottomLimit) {
      top = rect.top - height - GAP;
    }
    if (top < EDGE) {
      top = Math.min(Math.max(rect.top, 0) + GAP, bottomLimit - height);
    }
    const left = Math.min(Math.max(rect.left, EDGE), panel.clientWidth - width - EDGE);
    setPosition({ top, left: Math.max(EDGE, left) });
  }, [rect.top, rect.left, rect.height, size]);

  const afterSave = (next: EditableElement) => {
    void queryClient.invalidateQueries({ queryKey: queryKeys.code(projectId) });
    onElementChange(next);
    // The page swaps in the new version; select the same element again so this stays on it.
    onPreviewCommand('preview:select-after-render', {
      sectionId: element.sectionId,
      source: element.source,
      iteration: element.iteration,
    });
  };

  const save = useMutation({
    mutationFn: (input: { op: ContentEditOp; summary: string }) =>
      saveContentEdit(projectId, {
        sectionId: element.sectionId,
        ops: [input.op],
        summary: input.summary,
      }),
    onSuccess: (result, { op }) => {
      if (!result.ok) {
        toast.error(result.message);
        return;
      }
      setField(null);
      afterSave(
        op.kind === 'link'
          ? { ...element, href: op.after }
          : op.kind === 'image'
            ? { ...element, kind: 'image', src: op.src, alt: op.alt, imageOccurrence: 0 }
            : element,
      );
    },
    onError: saveError,
  });

  const saveImage = (src: string, alt: string, width: number | null, height: number | null) =>
    save.mutate({
      op: {
        kind: 'image',
        before: element.kind === 'image' ? (element.src ?? null) : null,
        occurrence: element.imageOccurrence ?? 0,
        src,
        alt,
        width,
        height,
        source: element.source,
      },
      summary: element.kind === 'image' ? 'Replaced a photo' : 'Added a photo',
    });

  const upload = useMutation({
    mutationFn: (file: File) => uploadPhoto(projectId, file),
    onSuccess: (asset) =>
      saveImage(asset.url!, element.alt || asset.alt || '', asset.width, asset.height),
    onError: (error) =>
      toast.error(error instanceof Error ? error.message : "That image didn't upload."),
  });

  // SITE-IMAGES-PLAN J4: an image link. A bare "pexels.com/photo/…" works too.
  const fromLink = useMutation({
    mutationFn: (link: string) =>
      importImageLink(
        projectId,
        /^https?:\/\//i.test(link) ? link : `https://${link}`,
        element.alt ?? '',
      ),
    onSuccess: (image) => {
      setImageLink('');
      saveImage(image.src, element.alt || image.alt, null, null);
    },
    onError: (error) =>
      toast.error(
        isApiError(error) && error.status === 422
          ? error.message
          : "That image couldn't be added. Check the link and try again.",
      ),
  });

  const remove = useMutation({
    mutationFn: () =>
      saveContentEdit(projectId, {
        sectionId: element.sectionId,
        ops: [
          isSection
            ? { kind: 'remove-section', pagePath }
            : {
                kind: 'remove',
                source: element.source!,
                tag: element.tag,
                iteration: element.iteration ?? null,
                ...(element.text ? { text: element.text } : {}),
              },
        ],
        summary: isSection
          ? `Removed the ${element.sectionLabel.toLowerCase()} section`
          : `Removed the ${what} from the ${element.sectionLabel.toLowerCase()}`,
      }),
    onSuccess: (result) => {
      if (!result.ok) {
        toast.error(
          result.message,
          builderChat ? { action: { label: 'Ask the AI', onClick: askAiToRemove } } : undefined,
        );
        return;
      }
      void queryClient.invalidateQueries({ queryKey: queryKeys.code(projectId) });
      toast.success(isSection ? 'Section removed' : 'Removed', {
        action: { label: 'Undo', onClick: () => void undo(result.versionId) },
      });
      const parent = element.parents?.[0];
      onClose();
      if (!isSection) {
        // E3.5: land on what held it, so removing several things in a row is quick.
        onPreviewCommand('preview:select-after-render', {
          sectionId: element.sectionId,
          source: parent?.source,
          iteration: parent?.iteration,
        });
      }
    },
    onError: (error) =>
      toast.error(
        isApiError(error) && error.status === 409
          ? 'The AI just changed this section. Select it again and try again.'
          : "That didn't get removed. Please try again.",
      ),
  });

  /** What can't be removed by hand (no source stamp) goes to the AI, with the request already written. */
  function askAiToRemove() {
    useDraftPrefillStore
      .getState()
      .prefill(
        isSection
          ? `Remove the ${element.sectionLabel.toLowerCase()} section.`
          : `Remove the ${element.label ?? 'selected element'} in the ${element.sectionLabel.toLowerCase()}${isRegionId(element.sectionId) ? '' : ' section'}.`,
      );
    onAskAi();
  }

  const requestRemove = () => {
    if (!canRemove) {
      if (builderChat) askAiToRemove();
    } else if (isSection || element.containsLeadForm) {
      setConfirmRemove(true);
    } else if (!remove.isPending) {
      remove.mutate();
    }
  };
  const onRemoveKey = useEffectEvent(requestRemove);
  const firstNonce = useRef(removeNonce);
  useEffect(() => {
    if (removeNonce !== firstNonce.current) {
      onRemoveKey();
    }
  }, [removeNonce]);

  // An empty image spot is there to be filled: open the picker right away (the click in the preview counts as the
  // gesture that allows it).
  useEffect(() => {
    if (element.kind === 'image-slot') {
      fileInput.current?.click();
    }
  }, [element.kind]);

  const onPickFile = (file: File | undefined) => {
    if (!file) {
      return;
    }
    const problem = validateImageFile(file, 'UPLOAD');
    if (problem) {
      toast.error(problem);
      return;
    }
    upload.mutate(file);
  };

  const submitLink = (event: FormEvent) => {
    event.preventDefault();
    const next = toStoredHref(href, siteBase);
    if (!href.trim() || UNSAFE_HREF.test(next)) {
      toast.error('Enter a web address, phone (tel:) or email (mailto:) link.');
      return;
    }
    if (next === (element.href ?? '')) {
      setField(null);
      return;
    }
    save.mutate({
      op: {
        kind: 'link',
        before: element.href ?? '',
        after: next,
        occurrence: element.hrefOccurrence ?? 0,
        source: element.source,
      },
      summary: `Changed where the ${label.toLowerCase()} links to in the ${element.sectionLabel.toLowerCase()}`,
    });
  };

  const busy = save.isPending || upload.isPending || remove.isPending || fromLink.isPending;

  return (
    <div
      ref={ref}
      role="toolbar"
      aria-label={`${label} actions`}
      style={position ?? undefined}
      className={cn(
        'absolute z-20 flex max-w-[calc(100%-1rem)] flex-col gap-1.5 rounded-2xl p-1 transition-[top,left] duration-150 ease-out',
        GLASS,
        position ? 'animate-in zoom-in-95 fade-in' : 'invisible',
      )}
    >
      <div className="flex items-center gap-0.5">
        <span className="hidden max-w-40 truncate px-2 text-xs font-medium text-muted-foreground sm:block">
          {label}
        </span>
        {builderChat && (
          <PopoverButton label="Ask AI" onClick={onAskAi} showLabel>
            <Sparkles aria-hidden />
          </PopoverButton>
        )}
        {isImage && (
          <>
            <PopoverButton
              label={element.kind === 'image' ? 'Replace image' : 'Add image'}
              onClick={() => fileInput.current?.click()}
              disabled={busy}
              showLabel
            >
              {upload.isPending ? (
                <LoaderCircle aria-hidden className="animate-spin" />
              ) : (
                <ImagePlus aria-hidden />
              )}
            </PopoverButton>
            <PopoverButton
              label="Use an image link"
              pressed={field === 'image-link'}
              onClick={() => setField(field === 'image-link' ? null : 'image-link')}
            >
              <Link2 aria-hidden />
            </PopoverButton>
          </>
        )}
        {element.kind === 'link' && (
          <PopoverButton
            label="Change where it goes"
            pressed={field === 'link'}
            onClick={() => setField(field === 'link' ? null : 'link')}
            showLabel
          >
            <Link2 aria-hidden />
          </PopoverButton>
        )}
        {hasParent && (
          <PopoverButton
            label="Select the box around it"
            onClick={() => onPreviewCommand('preview:select-parent')}
          >
            <ChevronsUp aria-hidden />
          </PopoverButton>
        )}
        {(canRemove || builderChat) && (
          <PopoverButton
            label={canRemove ? `Remove ${what}` : 'Ask the AI to remove this'}
            onClick={requestRemove}
            disabled={busy}
            destructive
          >
            {remove.isPending ? (
              <LoaderCircle aria-hidden className="animate-spin" />
            ) : (
              <Trash2 aria-hidden />
            )}
          </PopoverButton>
        )}
        <PopoverButton label="Done" onClick={onClose}>
          <X aria-hidden />
        </PopoverButton>
      </div>

      {field === 'link' && (
        <form onSubmit={submitLink} className="flex items-center gap-1.5 px-1 pb-1">
          <Input
            aria-label="Goes to"
            inputMode="url"
            value={href}
            placeholder="e.g. google.com"
            // oxlint-disable-next-line jsx-a11y/no-autofocus -- opened by the owner to type here
            autoFocus
            onChange={(event) => setHref(event.target.value)}
            className="h-8 min-w-60 text-sm"
          />
          <SubmitChip busy={save.isPending} disabled={busy}>
            Save
          </SubmitChip>
        </form>
      )}
      {field === 'image-link' && (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            if (imageLink.trim()) {
              fromLink.mutate(imageLink.trim());
            }
          }}
          className="flex items-center gap-1.5 px-1 pb-1"
        >
          <Input
            aria-label="Image link"
            inputMode="url"
            value={imageLink}
            placeholder="Paste a Pexels or image link"
            // oxlint-disable-next-line jsx-a11y/no-autofocus -- opened by the owner to type here
            autoFocus
            onChange={(event) => setImageLink(event.target.value)}
            className="h-8 min-w-60 text-sm"
          />
          <SubmitChip
            busy={fromLink.isPending || save.isPending}
            disabled={busy || !imageLink.trim()}
          >
            Use
          </SubmitChip>
        </form>
      )}

      <input
        ref={fileInput}
        type="file"
        accept="image/png,image/jpeg,image/webp"
        className="sr-only"
        tabIndex={-1}
        aria-hidden
        onChange={(event) => {
          onPickFile(event.target.files?.[0]);
          event.target.value = '';
        }}
      />
      <ConfirmDialog
        open={confirmRemove}
        onOpenChange={setConfirmRemove}
        title={`Remove ${what}?`}
        description={
          <>
            {isSection && 'It comes off this page (from every page if it’s your menu or footer). '}
            {element.containsLeadForm &&
              'This holds your contact form. Without one your project can’t collect leads, and publishing needs one. '}
            You can undo this.
          </>
        }
        confirmLabel="Remove"
        destructive
        onConfirm={async () => {
          await remove.mutateAsync();
        }}
      />
    </div>
  );
}

function PopoverButton({
  label,
  onClick,
  disabled,
  pressed,
  destructive,
  showLabel,
  children,
}: {
  label: string;
  onClick: () => void;
  disabled?: boolean;
  pressed?: boolean;
  destructive?: boolean;
  /** Icon and words (the main actions); otherwise the icon alone, named by its tooltip. */
  showLabel?: boolean;
  children: ReactNode;
}) {
  const button = (
    <button
      type="button"
      aria-label={showLabel ? undefined : label}
      aria-pressed={pressed}
      disabled={disabled}
      onClick={onClick}
      className={cn(
        'flex h-8 shrink-0 pressable items-center justify-center gap-1.5 rounded-full text-xs font-medium whitespace-nowrap transition-colors disabled:opacity-50 [&_svg]:size-4',
        showLabel ? 'px-2.5' : 'w-8',
        pressed ? 'bg-foreground/[0.08] text-foreground' : 'hover:bg-foreground/[0.07]',
        destructive ? 'text-destructive hover:bg-destructive/10' : 'text-foreground',
      )}
    >
      {children}
      {showLabel && label}
    </button>
  );
  if (showLabel) {
    return button;
  }
  return (
    <Tooltip>
      <TooltipTrigger asChild>{button}</TooltipTrigger>
      <TooltipContent side="top">{label}</TooltipContent>
    </Tooltip>
  );
}

function SubmitChip({
  busy,
  disabled,
  children,
}: {
  busy: boolean;
  disabled: boolean;
  children: ReactNode;
}) {
  return (
    <button
      type="submit"
      disabled={disabled}
      className="flex h-8 shrink-0 pressable items-center gap-1.5 rounded-full bg-ink px-3 text-xs font-medium text-paper disabled:opacity-50"
    >
      {busy && <LoaderCircle aria-hidden className="size-3.5 animate-spin" />}
      {children}
    </button>
  );
}
