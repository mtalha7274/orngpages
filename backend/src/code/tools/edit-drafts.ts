import { applyEdit, type FileEdit } from '../code-store.service';

/**
 * A batch the build gate rejected, kept for the rest of the run, so the model sends only the files it fixes instead
 * of every file again: a rejected 15-file rebuild cost ~6k output tokens and ~90 s per retry. Nothing here is
 * saved; the draft is replayed under the next edit, and only the whole result is built and saved (or rejected)
 * as one change. In memory: a run lives in one worker process.
 */
const DRAFT_TTL_MS = 30 * 60_000;
const drafts = new Map<string, { edits: FileEdit[]; at: number; error: string | null }>();

function sweep(now: number): void {
  for (const [runId, draft] of drafts) {
    if (now - draft.at > DRAFT_TTL_MS) {
      drafts.delete(runId);
    }
  }
}

export function draftFor(runId: string | undefined): FileEdit[] {
  if (!runId) {
    return [];
  }
  sweep(Date.now());
  return drafts.get(runId)?.edits ?? [];
}

/** `error`: why the build refused it, so a run that carries the draft over (agent-runner) can say what to fix. */
export function keepDraft(
  runId: string | undefined,
  edits: FileEdit[],
  error: string | null = null,
): void {
  if (runId) {
    drafts.set(runId, { edits, at: Date.now(), error });
  }
}

export function draftErrorFor(runId: string | undefined): string | null {
  return runId ? (drafts.get(runId)?.error ?? null) : null;
}

export function dropDraft(runId: string | undefined): void {
  if (runId) {
    drafts.delete(runId);
  }
}

/** The saved files with the draft applied: what the model's next edit is made against. */
export function withDraft(saved: Map<string, string>, draft: FileEdit[]): Map<string, string> {
  const files = new Map(saved);
  for (const edit of draft) {
    try {
      applyEdit(files, edit);
    } catch {
      // It applied when the draft was kept; the saved files changed since. The build gate has the final say.
    }
  }
  return files;
}

/** The files a list of edits touches, in order, once each. */
export function editedPaths(edits: FileEdit[]): string[] {
  return [...new Set(edits.map((edit) => (edit.kind === 'rename' ? edit.to : edit.path)))];
}
