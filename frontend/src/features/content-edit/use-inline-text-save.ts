import type { EditableElement } from '@repo/shared';
import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import type { TextSaveState } from '@/features/builder/PreviewToolbar';
import type { PreviewCommand } from '@/features/preview/preview-types';
import { isApiError } from '@/lib/api/errors';
import { queryKeys } from '@/lib/api/query-keys';
import { toast } from '@/lib/toast';
import { saveContentEdit } from './api';

const SAVED_SHOWN_MS = 1_800;

interface TextCommit {
  id: number;
  element: EditableElement;
  after: string;
  sourceChain?: string[];
  pagePath?: string;
}

/**
 * Saves what the owner typed with the Text tool, in the background. The words are already on the page, so nothing
 * reloads: the save runs the build check, the preview is told the new version holds words it already shows (an app
 * isn't re-rendered for it while the owner keeps editing), and a failed save puts the old words back. Saves run one
 * at a time, so a second edit always finds the first one in the code.
 */
export function useInlineTextSave(
  projectId: string,
  sendToPreview: (type: PreviewCommand['type'], payload: Record<string, unknown>) => void,
) {
  const queryClient = useQueryClient();
  const queue = useRef<Promise<void>>(Promise.resolve());
  const [pending, setPending] = useState(0);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    if (!saved) {
      return undefined;
    }
    const timer = setTimeout(() => setSaved(false), SAVED_SHOWN_MS);
    return () => clearTimeout(timer);
  }, [saved]);

  const save = async ({ id, element, after, sourceChain, pagePath }: TextCommit) => {
    let ok = false;
    let contentVersion: number | undefined;
    try {
      const result = await saveContentEdit(projectId, {
        sectionId: element.sectionId,
        ops: [
          {
            kind: 'text',
            before: element.text,
            after,
            occurrence: element.textOccurrence,
            source: element.source,
            ...(sourceChain?.length ? { sourceChain } : {}),
            ...(pagePath ? { pagePath } : {}),
          },
        ],
        summary: `Changed the text in the ${element.sectionLabel.toLowerCase()}`,
      });
      ok = result.ok;
      if (result.ok) {
        contentVersion = result.contentVersion;
      } else {
        toast.error(result.message);
      }
    } catch (error) {
      toast.error(
        isApiError(error) && error.status === 409
          ? 'The AI just changed this section. Try your edit again.'
          : isApiError(error) && error.status === 422 && error.message
            ? error.message
            : "That text didn't save, so it's back to how it was.",
      );
    }
    // BU6.8: first tell the preview which version holds these words (already on screen), so it doesn't re-render the
    // page for it; only then fetch the new code.
    sendToPreview('preview:text-result', { id, ok, contentVersion });
    if (ok) {
      void queryClient.invalidateQueries({ queryKey: queryKeys.code(projectId) });
    }
    setPending((count) => count - 1);
    setSaved(ok);
  };

  const commit = (input: TextCommit) => {
    setPending((count) => count + 1);
    setSaved(false);
    queue.current = queue.current.then(() => save(input));
  };

  const saveState: TextSaveState = pending > 0 ? 'saving' : saved ? 'saved' : 'idle';
  return { commit, saveState };
}
