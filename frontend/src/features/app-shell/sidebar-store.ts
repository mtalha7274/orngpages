import { create } from 'zustand';

const KEY = 'orngpages-sidebar-open';

/** Wide screens remember whether the sidebar was open; it starts open. Storage may be blocked, which is fine. */
function readOpen(): boolean {
  try {
    return localStorage.getItem(KEY) !== 'false';
  } catch {
    return true;
  }
}

interface SidebarState {
  /** Wide screens (lg and up): the sidebar sits beside the page. */
  open: boolean;
  /** Narrower screens: the sidebar slides over the page as a drawer. */
  drawerOpen: boolean;
  setOpen: (open: boolean) => void;
  setDrawerOpen: (open: boolean) => void;
}

export const useSidebarStore = create<SidebarState>((set) => ({
  open: readOpen(),
  drawerOpen: false,
  setOpen: (open) => {
    try {
      localStorage.setItem(KEY, String(open));
    } catch {
      // Not remembered this time.
    }
    set({ open });
  },
  setDrawerOpen: (drawerOpen) => set({ drawerOpen }),
}));

/** Where the sidebar sits beside the page instead of sliding over it. */
export const SIDEBAR_INLINE_QUERY = '(min-width: 1024px)';
