import type { BackendChange } from '@repo/shared/backend';
import { ChevronDown, Loader2 } from 'lucide-react';
import { useId, useState } from 'react';
import { Button } from '@/components/ui/button';
import { formatRelativeTime } from '@/features/agent/format-time';
import { toast } from '@/lib/toast';
import { cn } from '@/lib/utils';
import { backendErrorMessage, useAnswerChange } from './api';

const YES: Record<BackendChange['kind'], string> = {
  migration: 'Yes, change it',
  function: 'Yes, put it live',
  sign_in: 'Yes, change it',
};

/**
 * EXTERNAL-BACKEND-PLAN EB4.3: a change the owner's AI wants to make and can't without them: what it does, why it's
 * asked, and the exact SQL or code. A yes counts for what's shown and nothing else.
 */
export function ChangeRequest({
  projectId,
  change,
  canAnswer,
}: {
  projectId: string;
  change: BackendChange;
  canAnswer: boolean;
}) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const answer = useAnswerChange(projectId);
  const running = change.status === 'running';
  const send = (approve: boolean) =>
    answer.mutate(
      { id: change.id, approve, sha256: change.sha256 },
      {
        onSuccess: (row) => {
          if (row.status === 'applied') toast('Done');
          else if (row.status === 'declined')
            toast('Left as it was. Your AI will see your answer.');
          else if (row.status === 'failed')
            toast.error(row.error ?? 'It didn’t work. Nothing changed.');
        },
        onError: (error) => toast.error(backendErrorMessage(error)),
      },
    );
  const pieces = change.sql
    ? [{ path: null, content: change.sql }]
    : (change.code ?? []).map(({ path, content }) => ({ path, content }));

  return (
    <div className="flex flex-col gap-3 px-4 py-4">
      <div className="flex flex-col gap-1">
        <p className="text-[13px] font-medium text-pretty">{change.summary}</p>
        <p className="text-xs text-muted-foreground">
          {change.clientName ?? 'Your AI'} asked{' '}
          {formatRelativeTime(change.createdAt).toLowerCase()}
        </p>
      </div>
      {change.risks.length > 0 && (
        <ul className="flex list-disc flex-col gap-1 pl-4 text-[13px] text-pretty marker:text-warning">
          {change.risks.map((risk) => (
            <li key={risk}>{risk}</li>
          ))}
        </ul>
      )}
      {pieces.length > 0 && (
        <div>
          <button
            type="button"
            aria-expanded={open}
            aria-controls={id}
            onClick={() => setOpen((before) => !before)}
            className="flex items-center gap-1 text-xs text-muted-foreground transition-colors hover:text-foreground"
          >
            See exactly what runs
            <ChevronDown
              aria-hidden
              className={cn(
                'size-3.5 transition-transform duration-200 motion-reduce:transition-none',
                open && 'rotate-180',
              )}
            />
          </button>
          <div
            id={id}
            inert={!open}
            className={cn(
              'grid transition-[grid-template-rows,opacity] duration-300 ease-out motion-reduce:transition-none',
              open ? 'grid-rows-[1fr] opacity-100' : 'grid-rows-[0fr] opacity-0',
            )}
          >
            <div className="min-h-0 overflow-hidden">
              {pieces.map(({ path, content }) => (
                <figure key={path ?? 'sql'} className="pt-2">
                  {path && (
                    <figcaption className="pb-1 font-mono text-[11px] text-muted-foreground">
                      {path}
                    </figcaption>
                  )}
                  <pre className="max-h-80 overflow-auto rounded-lg bg-foreground/[0.04] p-3 font-mono text-xs leading-relaxed">
                    {content}
                  </pre>
                </figure>
              ))}
            </div>
          </div>
        </div>
      )}
      {running ? (
        <p className="flex items-center gap-2 text-xs text-muted-foreground">
          <Loader2 aria-hidden className="size-3.5 motion-safe:animate-spin" /> Running on Supabase
        </p>
      ) : canAnswer ? (
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={answer.isPending}
            onClick={() => send(false)}
          >
            No
          </Button>
          <Button type="button" size="sm" disabled={answer.isPending} onClick={() => send(true)}>
            {answer.isPending && answer.variables?.approve && (
              <Loader2 aria-hidden className="animate-spin" />
            )}
            {YES[change.kind]}
          </Button>
        </div>
      ) : (
        <p className="text-xs text-muted-foreground">Only the project’s owner can answer.</p>
      )}
    </div>
  );
}
