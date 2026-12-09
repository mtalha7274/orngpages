import {
  Check,
  ChevronLeft,
  ChevronRight,
  LoaderCircle,
  SquareDashedMousePointer,
  Type,
} from 'lucide-react';
import { type ReactNode, useState } from 'react';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import type { PreviewTool } from '@/features/preview/preview-types';
import { GLASS } from '@/lib/glass';
import { cn } from '@/lib/utils';
import { CoachMark, completeCoachMark } from './CoachMark';

const TOOLS: {
  value: Exclude<PreviewTool, null>;
  label: string;
  hint: string;
  Icon: typeof Type;
}[] = [
  {
    value: 'select',
    label: 'Select',
    hint: 'Select anything to change it',
    Icon: SquareDashedMousePointer,
  },
  { value: 'text', label: 'Edit text', hint: 'Click any text to edit it', Icon: Type },
];

/** A dark, frosted tooltip to sit with the glass toolbar (the arrow is the tooltip's own svg). */
const DARK_TOOLTIP =
  'bg-[rgb(24_24_23/0.88)] text-white backdrop-blur-xl [&_svg]:bg-[rgb(24_24_23/0.88)] [&_svg]:fill-[rgb(24_24_23/0.88)]';

/** iOS-like spring: quick to start, soft to land. */
const GLIDE = 'duration-500 ease-[cubic-bezier(0.32,0.72,0,1)]';

const TUCKED_KEY = 'orngpages:preview-dock-tucked';

function readTucked(): boolean {
  try {
    return localStorage.getItem(TUCKED_KEY) === '1';
  } catch {
    return false;
  }
}

function saveTucked(tucked: boolean): void {
  try {
    if (tucked) localStorage.setItem(TUCKED_KEY, '1');
    else localStorage.removeItem(TUCKED_KEY);
  } catch {
    // A private window: it just isn't remembered.
  }
}

export type TextSaveState = 'idle' | 'saving' | 'saved';

interface PreviewToolbarProps {
  tool: PreviewTool;
  onToggle: (tool: Exclude<PreviewTool, null>) => void;
  saveState: TextSaveState;
  /** Extra buttons after the tools (the page picker on phones). */
  children?: ReactNode;
}

/**
 * The floating glass toolbar over the preview: Select and Edit text, one at a time. Hovering it reveals an arrow on
 * its right (the tools stay put: only the glass grows); the arrow tucks the dock against the right edge as a small
 * tab, and the tab brings it back.
 */
export function PreviewToolbar({ tool, onToggle, saveState, children }: PreviewToolbarProps) {
  const [tucked, setTucked] = useState(readTucked);
  const tuck = (next: boolean) => {
    setTucked(next);
    saveTucked(next);
  };

  return (
    <div
      className={cn(
        'pointer-events-none absolute bottom-4 z-20 transition-[left,translate]',
        GLIDE,
        tucked ? 'left-full -translate-x-[62%]' : 'left-1/2 -translate-x-1/2',
      )}
    >
      {tucked ? (
        <button
          type="button"
          aria-label="Show the edit tools"
          onClick={() => tuck(false)}
          className={cn(
            'pointer-events-auto flex size-11 animate-in items-center justify-center rounded-full pr-3 text-foreground duration-300 zoom-in-90 fade-in hover:text-foreground/80',
            GLASS,
          )}
        >
          <ChevronLeft aria-hidden className="size-[18px]" />
        </button>
      ) : (
        <CoachMark
          id="edit"
          message="Select anything on your page to change it, or click Edit text and type"
          placement="top"
        >
          <div className="group/dock pointer-events-auto relative animate-in duration-300 zoom-in-95 fade-in">
            {/* The glass, a layer of its own so it can grow to the right without moving the tools. */}
            <span
              aria-hidden
              className={cn(
                'absolute inset-y-0 right-0 left-0 rounded-full transition-[right] duration-300 ease-out group-focus-within/dock:-right-8 group-hover/dock:-right-8',
                GLASS,
              )}
            />
            <div
              role="toolbar"
              aria-label="Edit your page"
              className="relative flex items-center gap-0.5 p-[3px]"
            >
              {TOOLS.map(({ value, label, hint, Icon }) => (
                <Tooltip key={value}>
                  <TooltipTrigger asChild>
                    <button
                      type="button"
                      aria-label={label}
                      aria-pressed={tool === value}
                      onClick={() => {
                        completeCoachMark('edit');
                        onToggle(value);
                      }}
                      className={cn(
                        'flex size-8 pressable items-center justify-center rounded-full transition-colors duration-300',
                        tool === value
                          ? 'bg-ink text-paper'
                          : 'text-foreground hover:bg-foreground/[0.08]',
                      )}
                    >
                      <Icon aria-hidden className="size-[15px]" />
                    </button>
                  </TooltipTrigger>
                  <TooltipContent side="top" className={DARK_TOOLTIP}>
                    {hint}
                  </TooltipContent>
                </Tooltip>
              ))}
              {children}
              {saveState !== 'idle' && (
                <output className="flex animate-in items-center gap-1 pr-2.5 pl-1 text-xs text-muted-foreground fade-in">
                  {saveState === 'saving' ? (
                    <LoaderCircle aria-hidden className="size-3.5 animate-spin" />
                  ) : (
                    <Check aria-hidden className="size-3.5 text-success" />
                  )}
                  {saveState === 'saving' ? 'Saving' : 'Saved'}
                </output>
              )}
            </div>
            <button
              type="button"
              aria-label="Move the edit tools aside"
              onClick={() => tuck(true)}
              className="absolute top-1/2 left-full flex size-7 -translate-x-0.5 -translate-y-1/2 items-center justify-center rounded-full text-muted-foreground opacity-0 transition-[opacity,color] duration-300 group-focus-within/dock:opacity-100 group-hover/dock:opacity-100 hover:text-foreground focus-visible:opacity-100"
            >
              <ChevronRight aria-hidden className="size-4" />
            </button>
          </div>
        </CoachMark>
      )}
    </div>
  );
}
