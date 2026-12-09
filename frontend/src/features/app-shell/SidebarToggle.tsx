import { PanelLeft, PanelLeftClose } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { useMediaQuery } from '@/hooks/use-media-query';
import { cn } from '@/lib/utils';
import { SIDEBAR_INLINE_QUERY, useSidebarStore } from './sidebar-store';

/** Opens the sidebar. Shown only while it's closed: on wide screens once it's been tucked away, on narrower ones always
 * (there it opens as a drawer). */
export function SidebarOpenButton({ className }: { className?: string }) {
  const inline = useMediaQuery(SIDEBAR_INLINE_QUERY);
  const open = useSidebarStore((state) => state.open);
  const setOpen = useSidebarStore((state) => state.setOpen);
  const setDrawerOpen = useSidebarStore((state) => state.setDrawerOpen);
  if (inline && open) {
    return null;
  }
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          aria-label="Open sidebar"
          onClick={() => (inline ? setOpen(true) : setDrawerOpen(true))}
          className={cn('size-7 shrink-0 animate-in duration-300 fade-in-0', className)}
        >
          <PanelLeft aria-hidden />
        </Button>
      </TooltipTrigger>
      <TooltipContent>Open sidebar</TooltipContent>
    </Tooltip>
  );
}

/** The builder's toggle, before the project name: always there, it opens or closes the sidebar (BU7). */
export function SidebarToggleButton({ className }: { className?: string }) {
  const inline = useMediaQuery(SIDEBAR_INLINE_QUERY);
  const open = useSidebarStore((state) => state.open);
  const setOpen = useSidebarStore((state) => state.setOpen);
  const setDrawerOpen = useSidebarStore((state) => state.setDrawerOpen);
  const shown = inline && open;
  const label = shown ? 'Close sidebar' : 'Open sidebar';
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          aria-label={label}
          aria-pressed={shown}
          onClick={() => (inline ? setOpen(!open) : setDrawerOpen(true))}
          className={cn('size-7 shrink-0 text-muted-foreground hover:text-foreground', className)}
        >
          {shown ? <PanelLeftClose aria-hidden /> : <PanelLeft aria-hidden />}
        </Button>
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  );
}

/** The sidebar's own close button, in its top row. Beside the builder it's left out: the builder's own toggle sits
 * right next to it. The drawer always has it. */
export function SidebarCloseButton({ inline }: { inline: boolean }) {
  const setOpen = useSidebarStore((state) => state.setOpen);
  const setDrawerOpen = useSidebarStore((state) => state.setDrawerOpen);
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          aria-label="Close sidebar"
          onClick={() => (inline ? setOpen(false) : setDrawerOpen(false))}
          className={cn(
            'size-7 shrink-0 text-muted-foreground hover:text-foreground',
            inline && 'group-has-[[data-layout=builder]]/shell:hidden',
          )}
        >
          <PanelLeftClose aria-hidden />
        </Button>
      </TooltipTrigger>
      <TooltipContent>Close sidebar</TooltipContent>
    </Tooltip>
  );
}
