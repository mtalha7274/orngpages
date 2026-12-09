import { cn } from '@/lib/utils';

/** The tab row across the top of a project panel page (Database tables, Users, Secrets, Store): compact, underlined. */
export const PANEL_TAB_ROW =
  'flex items-center gap-0.5 overflow-x-auto border-b border-separator px-1.5';

export function panelTabClass(active: boolean): string {
  return cn(
    'flex shrink-0 items-center gap-1.5 border-b-2 px-2.5 py-1.5 text-[13px] font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-ring',
    active
      ? 'border-foreground/60 text-foreground'
      : 'border-transparent text-muted-foreground hover:text-foreground',
  );
}
