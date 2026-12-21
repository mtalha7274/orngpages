import type { PublishReadiness } from '@repo/shared/publish';
import { ChevronDown } from 'lucide-react';
import { useId, useState } from 'react';
import { AccessList } from '@/features/backend/AccessList';
import { cn } from '@/lib/utils';

/**
 * EXTERNAL-BACKEND-PLAN EB4.7: a project on the owner's own Supabase: what to know before it goes live, and who can
 * see what. Nothing for any other project.
 */
export function BackendNotes({ readiness }: { readiness: PublishReadiness | undefined }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const notes = (readiness?.warnings ?? []).filter((row) => row.code.startsWith('SUPABASE_'));
  const access = readiness?.whoCanSeeWhat ?? [];
  if (notes.length === 0 && access.length === 0) return null;
  return (
    <div className="flex flex-col gap-2 motion-safe:animate-in motion-safe:duration-200 motion-safe:fade-in">
      {notes.length > 0 && (
        <ul className="flex max-h-40 flex-col gap-1.5 overflow-y-auto text-xs text-muted-foreground">
          {notes.map((row) => (
            <li key={row.message}>{row.message}</li>
          ))}
        </ul>
      )}
      {access.length > 0 && (
        <div>
          <button
            type="button"
            aria-expanded={open}
            aria-controls={id}
            className="flex w-full items-center gap-1 text-xs font-medium"
            onClick={() => setOpen((before) => !before)}
          >
            Who can see your visitors’ data
            <ChevronDown
              aria-hidden
              className={cn(
                'ml-auto size-3.5 text-muted-foreground transition-transform duration-200 motion-reduce:transition-none',
                open && 'rotate-180',
              )}
            />
          </button>
          <div
            id={id}
            inert={!open}
            className={cn(
              'grid transition-[grid-template-rows,opacity] duration-200 ease-out motion-reduce:transition-none',
              open ? 'grid-rows-[1fr] opacity-100' : 'grid-rows-[0fr] opacity-0',
            )}
          >
            <div className="overflow-hidden">
              <div className="max-h-56 overflow-y-auto pt-2">
                <AccessList access={access} />
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
