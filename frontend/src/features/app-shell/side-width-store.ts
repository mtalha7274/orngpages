import { create } from 'zustand';

/** The side panels a person can widen: the app's sidebar, the project panel's menu and the Code view's files. */
export type SidePanel = 'app' | 'project' | 'code';

/** Their width as a share of `--spacing-side-panel`: the usual width is the least, a quarter more the most. */
export const SIDE_SCALE_MIN = 1;
export const SIDE_SCALE_MAX = 1.25;

const KEY = 'orngpages-side-widths';

const clamp = (scale: number) =>
  Number.isFinite(scale)
    ? Math.min(SIDE_SCALE_MAX, Math.max(SIDE_SCALE_MIN, scale))
    : SIDE_SCALE_MIN;

/** Remembered per browser; storage may be blocked, which only means the default width. */
function read(): Record<SidePanel, number> {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<
      Record<SidePanel, number>
    >;
    return {
      app: clamp(saved.app ?? 1),
      project: clamp(saved.project ?? 1),
      code: clamp(saved.code ?? 1),
    };
  } catch {
    return { app: 1, project: 1, code: 1 };
  }
}

interface SideWidthState {
  scales: Record<SidePanel, number>;
  /** Set while a handle is dragged, so the panel follows the pointer without its width transition. */
  dragging: SidePanel | null;
  setScale: (panel: SidePanel, scale: number) => void;
  setDragging: (panel: SidePanel | null) => void;
}

export const useSideWidthStore = create<SideWidthState>((set, get) => ({
  scales: read(),
  dragging: null,
  setScale: (panel, scale) => {
    const scales = { ...get().scales, [panel]: clamp(scale) };
    set({ scales });
    try {
      localStorage.setItem(KEY, JSON.stringify(scales));
    } catch {
      // Not remembered this time.
    }
  },
  setDragging: (dragging) => set({ dragging }),
}));

/** The panel's width for a `style` prop: `--side-scale` feeds the `w-side-panel-scaled` width. */
export function sideScaleStyle(scale: number): React.CSSProperties {
  return { '--side-scale': String(scale) } as React.CSSProperties;
}
