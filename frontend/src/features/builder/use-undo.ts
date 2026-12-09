import { toast } from '@/lib/toast';
import { useProjectLive } from '@/features/agent/live-store';
import { useUndoChangeSet } from '@/features/agent/use-undo-change-set';

/** Top bar Undo (F6.2.3, F6.2.4): reverts the last change set and offers a Redo toast action. */
export function useUndo(projectId: string) {
  const { lastChangeSet } = useProjectLive(projectId);
  const { undo, redo, pending } = useUndoChangeSet(projectId);

  const canUndo = Boolean(lastChangeSet && !lastChangeSet.undone);

  const runUndo = async () => {
    if (!lastChangeSet || lastChangeSet.undone) {
      return;
    }
    const changeSetId = lastChangeSet.id;
    const summary = lastChangeSet.summary;
    const result = await undo(changeSetId);
    if (result === 'ok') {
      toast(`Undid: ${summary}`, {
        action: {
          label: 'Redo',
          onClick: () => void redo(changeSetId),
        },
      });
    } else if (result === 'conflict') {
      toast.error('This was changed again later. Ask in the chat to change it back');
    } else {
      toast.error("We couldn't undo that. Please try again.");
    }
  };

  return { canUndo, pending, summary: lastChangeSet?.summary ?? null, runUndo };
}
