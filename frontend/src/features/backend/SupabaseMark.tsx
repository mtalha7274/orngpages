import supabaseIcon from 'material-icon-theme/icons/supabase.svg';
import { cn } from '@/lib/utils';

export const SUPABASE_ICON = supabaseIcon;

/** Supabase's icon from the set the panel's other icons are from (VS Code's Material Icon Theme, MIT). */
export function SupabaseMark({ className }: { className?: string }) {
  return (
    <img
      src={supabaseIcon}
      alt=""
      aria-hidden
      draggable={false}
      className={cn('size-6 shrink-0 select-none', className)}
    />
  );
}
