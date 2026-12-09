import { type KeyboardEvent, type PointerEvent, useRef } from 'react';
import { cn } from '@/lib/utils';
import {
  SIDE_SCALE_MAX,
  SIDE_SCALE_MIN,
  type SidePanel,
  useSideWidthStore,
} from './side-width-store';

const KEY_STEP = 0.05;

/**
 * Drags a side panel wider, from its usual width up to a quarter more (`side-width-store`). Sits on the panel's right
 * edge, inside it; looks like the builder's chat handle. Double-click puts it back; arrow keys work too.
 */
export function SideResizeHandle({ panel, className }: { panel: SidePanel; className?: string }) {
  const scale = useSideWidthStore((state) => state.scales[panel]);
  const setScale = useSideWidthStore((state) => state.setScale);
  const setDragging = useSideWidthStore((state) => state.setDragging);
  const dragging = useSideWidthStore((state) => state.dragging === panel);
  const start = useRef<{ x: number; width: number; scale: number } | null>(null);

  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    const side = event.currentTarget.parentElement;
    if (!side) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    start.current = { x: event.clientX, width: side.getBoundingClientRect().width, scale };
    setDragging(panel);
    document.body.style.cursor = 'col-resize';
    document.body.style.userSelect = 'none';
  };

  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const from = start.current;
    if (!from) return;
    // The width at scale 1, from what the panel measured when the drag began.
    const base = from.width / from.scale;
    setScale(panel, (from.width + event.clientX - from.x) / base);
  };

  const end = (event: PointerEvent<HTMLDivElement>) => {
    if (!start.current) return;
    start.current = null;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    setDragging(null);
    document.body.style.cursor = '';
    document.body.style.userSelect = '';
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') {
      event.preventDefault();
      setScale(panel, scale + (event.key === 'ArrowRight' ? KEY_STEP : -KEY_STEP));
    } else if (event.key === 'Home' || event.key === 'End') {
      event.preventDefault();
      setScale(panel, event.key === 'Home' ? SIDE_SCALE_MIN : SIDE_SCALE_MAX);
    }
  };

  return (
    <div
      // A focusable, draggable separator is the ARIA resizer; an <hr> can't take focus or hold the grip.
      // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role
      role="separator"
      aria-orientation="vertical"
      aria-label="Resize the sidebar"
      aria-valuemin={Math.round(SIDE_SCALE_MIN * 100)}
      aria-valuemax={Math.round(SIDE_SCALE_MAX * 100)}
      aria-valuenow={Math.round(scale * 100)}
      tabIndex={0}
      title="Drag to resize, double-click to reset"
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={end}
      onPointerCancel={end}
      onDoubleClick={() => setScale(panel, SIDE_SCALE_MIN)}
      onKeyDown={onKeyDown}
      className={cn(
        // A few pixels to grab, over the panel's own edge line.
        'group/side-handle absolute inset-y-0 -right-[3px] z-10 w-[7px] cursor-col-resize touch-none outline-none',
        className,
      )}
    >
      <span
        aria-hidden
        className={cn(
          'absolute inset-y-0 left-1/2 w-px -translate-x-1/2 bg-transparent transition-colors duration-300 group-hover/side-handle:bg-pebble group-focus-visible/side-handle:bg-slate',
          dragging && 'bg-slate group-hover/side-handle:bg-slate',
        )}
      />
      <span
        aria-hidden
        className={cn(
          'absolute top-1/2 left-1/2 h-10 w-1.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-pebble opacity-0 transition-[opacity,height] duration-500 ease-spring group-hover/side-handle:h-14 group-hover/side-handle:opacity-100 group-focus-visible/side-handle:opacity-100',
          dragging && 'h-16 bg-slate opacity-100',
        )}
      />
    </div>
  );
}
