import { useQueryClient } from '@tanstack/react-query';
import { Check, LoaderCircle, Lock } from 'lucide-react';
import { useState } from 'react';
import { useParams } from 'react-router';
import { Button } from '@/components/ui/button';
import { codeTreeQuery, setCodeLocks } from '@/features/code/api';
import { toast } from '@/lib/toast';
import { lockLabel, locksWithout, unlockFollowUp } from '../../unlock';

interface CodeLockedCardProps {
  /** The locks the run ran into (a folder ends with `/`). */
  paths: string[];
  /** Already pressed: the next message is this card's follow-up. */
  used: boolean;
  /** Sends the follow-up; only on the latest reply. */
  onSendText?: (text: string) => void;
}

/**
 * CODE-EXPORT-PLAN CE1.13.5: the AI needed files the owner locked. Unlock lifts those locks (always allowed, on any
 * plan) and tells the AI to go ahead, as a new message.
 */
export function CodeLockedCard({ paths, used, onSendText }: CodeLockedCardProps) {
  const { projectId = '' } = useParams();
  const queryClient = useQueryClient();
  const [state, setState] = useState<'idle' | 'busy' | 'done'>(used ? 'done' : 'idle');
  const done = used || state === 'done';

  const unlock = async () => {
    if (!onSendText || !projectId) {
      return;
    }
    setState('busy');
    try {
      const tree = await queryClient.fetchQuery({ ...codeTreeQuery(projectId), staleTime: 0 });
      const next = locksWithout(tree.lockedPaths, paths);
      // Already unlocked meanwhile: just carry on.
      if (next) {
        const result = await setCodeLocks(projectId, next);
        queryClient.setQueryData(codeTreeQuery(projectId).queryKey, (previous) =>
          previous ? { ...previous, lockedPaths: result.paths } : previous,
        );
      }
      setState('done');
      onSendText(unlockFollowUp(paths));
    } catch {
      setState('idle');
      toast.error("We couldn't unlock that. Please try again.");
    }
  };

  return (
    <div className="flex w-full max-w-sm animate-rise items-center gap-3 rounded-2xl bg-card p-3.5 ring-1 ring-border">
      <span className="inline-flex size-8 shrink-0 items-center justify-center rounded-xl bg-mist text-slate">
        <Lock aria-hidden className="size-4" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-xs font-medium text-muted-foreground">
          {done ? 'Unlocked for the AI' : 'Locked from the AI'}
        </span>
        <span className="line-clamp-2 text-sm font-medium [overflow-wrap:anywhere]">
          {paths.map(lockLabel).join(', ')}
        </span>
      </span>
      {done ? (
        <span className="flex shrink-0 items-center gap-1 text-xs font-medium text-muted-foreground">
          <Check aria-hidden className="size-3.5 text-success" />
          Unlocked
        </span>
      ) : (
        onSendText && (
          <Button
            size="sm"
            variant="outline"
            disabled={state === 'busy'}
            onClick={() => void unlock()}
          >
            {state === 'busy' && <LoaderCircle aria-hidden className="size-3.5 animate-spin" />}
            Unlock
          </Button>
        )
      )}
    </div>
  );
}
