import { useQuery } from '@tanstack/react-query';
import { Check, ChevronDown, ExternalLink, FileText, QrCode, RotateCw } from 'lucide-react';
import { QRCodeSVG } from 'qrcode.react';
import { type KeyboardEvent, useId, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Popover, PopoverAnchor, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { codePreviewQuery } from '@/features/code/api';
import { GLASS } from '@/lib/glass';
import { cn } from '@/lib/utils';

interface PreviewAddressBarProps {
  projectId: string;
  /** The page the preview is on now (`/services`). */
  path: string;
  onNavigate: (path: string) => void;
  onReload: () => void;
  /** Phones: just a page button for the floating toolbar, no address or reload. */
  compact?: boolean;
}

/** The draft link is signed and expires (`previewUrlFor` in the backend), so the button says so. */
const OPEN_DRAFT_LABEL = 'Open preview in a new tab (the link works for 12 hours)';

interface Suggestion {
  path: string;
  label: string;
}

/** A path typed into the field: `services`, `/services/` and `/services` all mean `/services`. */
function normalizePath(value: string): string {
  const path = `/${value
    .trim()
    .replace(/^https?:\/\/[^/]+/, '')
    .replace(/^\/+/, '')}`.replace(/\/+$/, '');
  return path || '/';
}

/**
 * The preview's address: reload, then the page's path in a field you can type in. Focusing it lists every page
 * underneath, and typing narrows the list; Enter goes to the highlighted page (or the typed path).
 */
export function PreviewAddressBar({
  projectId,
  path,
  onNavigate,
  onReload,
  compact = false,
}: PreviewAddressBarProps) {
  const preview = useQuery(codePreviewQuery(projectId)).data;
  const pages: Suggestion[] = (preview?.manifest.pages ?? []).map((page) => ({
    path: page.path,
    label: page.navLabel ?? page.title,
  }));
  const [open, setOpen] = useState(false);
  /** What's typed; null shows the page the preview is on. */
  const [draft, setDraft] = useState<string | null>(null);
  const [active, setActive] = useState(0);
  const anchorRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const listId = useId();
  const draftUrl = `${(preview?.previewUrl ?? '').replace(/\/+$/, '')}${path}`;

  const query = draft?.trim().toLowerCase() ?? '';
  const filtering = draft !== null && draft !== path && query !== '';
  const matches = filtering
    ? pages.filter(
        (page) =>
          page.path.toLowerCase().includes(query) || page.label.toLowerCase().includes(query),
      )
    : pages;
  const typed = filtering ? normalizePath(draft) : null;
  const suggestions: Suggestion[] =
    typed && !pages.some((page) => page.path === typed)
      ? [...matches, { path: typed, label: 'Go to this page' }]
      : matches;

  const close = () => {
    setOpen(false);
    setDraft(null);
  };
  const go = (next: string) => {
    close();
    inputRef.current?.blur();
    if (next !== path) {
      onNavigate(next);
    }
  };
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      setOpen(true);
      const step = event.key === 'ArrowDown' ? 1 : -1;
      setActive((index) => (index + step + suggestions.length) % Math.max(1, suggestions.length));
    } else if (event.key === 'Enter') {
      event.preventDefault();
      const choice = open ? suggestions[active] : undefined;
      go(choice?.path ?? normalizePath(draft ?? path));
    } else if (event.key === 'Escape') {
      close();
      inputRef.current?.blur();
    }
  };

  const list = (
    <ul id={listId} aria-label="Pages" className="flex flex-col gap-0.5">
      {suggestions.map((page, index) => (
        <li key={`${page.path}:${page.label}`}>
          <button
            type="button"
            tabIndex={-1}
            aria-current={page.path === path ? 'page' : undefined}
            onMouseEnter={() => setActive(index)}
            // Before the field loses focus, so the list doesn't close under the pointer.
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => go(page.path)}
            className={cn(
              'flex w-full items-center gap-2 rounded-xl px-2.5 py-1.5 text-left text-sm',
              index === active && 'bg-mist',
            )}
          >
            <span className="shrink-0 font-mono text-xs">{page.path}</span>
            <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">
              {page.label}
            </span>
            {page.path === path && <Check aria-hidden className="size-3.5 shrink-0" />}
          </button>
        </li>
      ))}
      {suggestions.length === 0 && (
        <li className="px-2.5 py-2 text-xs text-muted-foreground">No page like that.</li>
      )}
    </ul>
  );

  if (compact) {
    return (
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <button
            type="button"
            aria-label={`Pages (on ${path})`}
            className="flex size-9 pressable items-center justify-center rounded-full text-foreground transition-colors hover:bg-foreground/[0.08]"
          >
            <FileText aria-hidden className="size-4" />
          </button>
        </PopoverTrigger>
        <PopoverContent side="top" className="w-60 p-1">
          {list}
        </PopoverContent>
      </Popover>
    );
  }

  return (
    // A set width, not a share of the bar: centered over the preview, it's the part that narrows when space runs out.
    <div className="flex w-96 min-w-0 items-center gap-1">
      <Popover open={open} onOpenChange={(next) => (next ? setOpen(true) : close())}>
        <PopoverAnchor asChild>
          <div
            ref={anchorRef}
            className="flex h-7 min-w-0 flex-1 items-center rounded-full bg-mist pl-0.5 text-sm focus-within:ring-2 focus-within:ring-ring/40"
          >
            <Tooltip>
              <TooltipTrigger asChild>
                <button
                  type="button"
                  aria-label="Reload"
                  onClick={onReload}
                  className="relative flex size-6 shrink-0 pressable items-center justify-center rounded-full text-muted-foreground hover:bg-raised hover:text-foreground pointer-coarse:after:absolute pointer-coarse:after:-inset-2"
                >
                  <RotateCw aria-hidden className="size-3.5" />
                </button>
              </TooltipTrigger>
              <TooltipContent>Reload</TooltipContent>
            </Tooltip>
            <input
              ref={inputRef}
              // Not "address": Chrome reads that as a street address and offers saved ones over the page list.
              aria-label="Page path"
              name="preview-path"
              type="text"
              inputMode="url"
              aria-controls={listId}
              data-1p-ignore
              data-lpignore="true"
              data-form-type="other"
              value={draft ?? path}
              spellCheck={false}
              autoComplete="off"
              onFocus={(event) => {
                setDraft(path);
                setActive(
                  Math.max(
                    0,
                    pages.findIndex((page) => page.path === path),
                  ),
                );
                setOpen(true);
                event.target.select();
              }}
              onChange={(event) => {
                setDraft(event.target.value);
                setActive(0);
                setOpen(true);
              }}
              onBlur={close}
              onKeyDown={onKeyDown}
              className="h-full min-w-0 flex-1 bg-transparent px-2 font-mono text-xs text-foreground outline-none"
            />
            <button
              type="button"
              tabIndex={-1}
              aria-label="Show all pages"
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => (open ? close() : inputRef.current?.focus())}
              className="flex h-full shrink-0 items-center pr-2.5 pl-1 text-muted-foreground hover:text-foreground"
            >
              <ChevronDown
                aria-hidden
                className={cn('size-3.5 transition-transform', open && 'rotate-180')}
              />
            </button>
          </div>
        </PopoverAnchor>
        <PopoverContent
          align="start"
          sideOffset={6}
          // The field keeps focus while the list is open.
          onOpenAutoFocus={(event) => event.preventDefault()}
          onInteractOutside={(event) => {
            if (anchorRef.current?.contains(event.target as Node)) {
              event.preventDefault();
            }
          }}
          className="w-(--radix-popper-anchor-width) p-1"
        >
          {list}
        </PopoverContent>
      </Popover>
      {preview?.previewUrl && (
        <>
          {/* Always the signed draft link (even once published), so the tooltip says it expires. */}
          <Tooltip>
            <TooltipTrigger asChild>
              <Button asChild variant="ghost" size="icon-sm" className="size-7">
                <a
                  href={draftUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  aria-label={OPEN_DRAFT_LABEL}
                >
                  <ExternalLink aria-hidden />
                </a>
              </Button>
            </TooltipTrigger>
            <TooltipContent>{OPEN_DRAFT_LABEL}</TooltipContent>
          </Tooltip>
          <Popover>
            <Tooltip>
              <TooltipTrigger asChild>
                <PopoverTrigger asChild>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    className="size-7"
                    aria-label="Open on your phone"
                  >
                    <QrCode aria-hidden />
                  </Button>
                </PopoverTrigger>
              </TooltipTrigger>
              <TooltipContent>Open on your phone</TooltipContent>
            </Tooltip>
            <PopoverContent
              align="end"
              className={cn('flex w-60 flex-col items-center gap-3 p-4 text-center', GLASS)}
            >
              <div className="rounded-xl bg-white p-3">
                <QRCodeSVG value={draftUrl} size={168} />
              </div>
              <p className="text-sm font-semibold">Valid for 12 hours</p>
            </PopoverContent>
          </Popover>
        </>
      )}
    </div>
  );
}
