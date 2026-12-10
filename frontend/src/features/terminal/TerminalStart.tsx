import { useQueryClient } from '@tanstack/react-query';
import { ChevronRight, Loader2, SquareTerminal } from 'lucide-react';
import { type FormEvent, useId, useState } from 'react';
import { useNavigate } from 'react-router';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useHasTerminal } from '@/features/auth/hooks';
import { createNewProject, limitReached } from '@/features/onboarding/loaders';
import { isApiError } from '@/lib/api/errors';
import { cn } from '@/lib/utils';

/**
 * OS5 (2026-12-10): a new project that starts in the Terminal, for the owner's own Claude Code or Codex. Named first,
 * so its folder and address follow the name. Shown only on an install with the Terminal (self-hosted).
 */
export function TerminalStart({ onStarted }: { onStarted?: () => void }) {
  const hasTerminal = useHasTerminal();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inputId = useId();
  if (!hasTerminal) return null;

  const start = async (event: FormEvent) => {
    event.preventDefault();
    setStarting(true);
    setError(null);
    try {
      const project = await createNewProject(queryClient, {
        ...(name.trim() ? { name: name.trim() } : {}),
        startIn: 'terminal',
      });
      onStarted?.();
      void navigate(`/projects/${project.id}/terminal`);
    } catch (caught) {
      setStarting(false);
      if (limitReached(caught)) {
        void navigate('/projects?limit=reached');
        return;
      }
      setError(isApiError(caught) ? caught.message : "The project wasn't made. Try again.");
    }
  };

  return (
    <div className="rounded-xl border border-separator">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
        className="group flex w-full items-center gap-3 rounded-xl px-4 py-3 text-left transition-colors hover:bg-muted/60"
      >
        <SquareTerminal aria-hidden className="size-5 shrink-0 text-muted-foreground" />
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-medium">Build in the terminal</span>
          <span className="block text-xs text-muted-foreground">
            Claude Code or Codex, in a terminal here, in the project&apos;s folder.
          </span>
        </span>
        <ChevronRight
          aria-hidden
          className={cn(
            'size-4 shrink-0 text-muted-foreground transition-transform duration-200 motion-reduce:transition-none',
            open && 'rotate-90',
          )}
        />
      </button>
      <div
        className={cn(
          'grid transition-[grid-template-rows] duration-300 ease-out motion-reduce:transition-none',
          open ? 'grid-rows-[1fr]' : 'grid-rows-[0fr]',
        )}
      >
        <div className="min-h-0 overflow-hidden">
          <form
            onSubmit={(event) => void start(event)}
            className="flex flex-col gap-2 px-4 pt-1 pb-4"
          >
            <label htmlFor={inputId} className="text-xs text-muted-foreground">
              Project name
            </label>
            <div className="flex gap-2">
              <Input
                id={inputId}
                value={name}
                maxLength={80}
                placeholder="Petal & Field"
                onChange={(event) => setName(event.target.value)}
                disabled={starting}
                tabIndex={open ? 0 : -1}
              />
              <Button type="submit" disabled={starting} tabIndex={open ? 0 : -1}>
                {starting && <Loader2 data-icon="inline-start" className="animate-spin" />}
                Open terminal
              </Button>
            </div>
            {error && (
              <p role="alert" className="animate-rise text-xs text-destructive">
                {error}
              </p>
            )}
          </form>
        </div>
      </div>
    </div>
  );
}
