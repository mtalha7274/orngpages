import type { ApprovalData, ApprovalKind } from '@repo/shared/agent';

const PUBLISH_RE =
  /\b(publish|go live|goes live|going live|put (?:it|my site|the site|this) (?:live|online|up)|make (?:it|my site|the site) live|launch (?:it|my site|the site))\b/i;
const NEGATED_PUBLISH_RE =
  /\b(?:don'?t|do not|not yet|never|no need to|hold off(?: on)?|wait (?:to|before))\b[^.!?]{0,25}\b(?:publish|go live|launch)/i;

/** A4.6: the owner's own words asked to publish ("publish it", "go live"), so no confirmation card is needed. */
export function hasExplicitPublishIntent(texts: string[]): boolean {
  return texts.some((text) => PUBLISH_RE.test(text) && !NEGATED_PUBLISH_RE.test(text));
}

export interface ApprovalState {
  explicitPublishIntent: boolean;
  /** Section mutations already applied in this run. */
  sectionMutations: number;
  themeChanged: boolean;
  /** The first build isn't finished: the files are the AI's own work in progress, not the owner's site yet. */
  firstBuild?: boolean;
}

/** Tools that change the site's code (CODE-SITE-PLAN §5); counted towards a "big redesign". */
const SECTION_MUTATING_TOOLS = new Set([
  'edit_files',
  'write_files',
  'delete_file',
  'rename_file',
  'add_page',
  'add_block',
]);

/** DY2.3: deleting more records than this in one call asks the owner first. */
export const BULK_DELETE_RECORDS = 3;

/** Deleting a section file or a page file takes something off the site: ask first. */
export const REMOVES_CONTENT_RE = /^src\/(?:sections|pages)\//;

export function isSectionMutation(toolName: string): boolean {
  return SECTION_MUTATING_TOOLS.has(toolName);
}

/**
 * A4.6: which tool calls pause for the owner's go-ahead. Only genuinely risky ones, so the chat never turns
 * into a stream of "are you sure?" cards: publishing (unless the owner asked in their own words) and removing a
 * section or page. Everything else, a full redesign included, applies live with an Undo: the owner asked for it,
 * so the AI just does it (the `big_redesign` card is no longer raised; its copy stays for old chats).
 */
export function approvalKindFor(
  toolName: string,
  state: ApprovalState,
  input?: unknown,
): ApprovalKind | null {
  if (toolName === 'publish_site') {
    return state.explicitPublishIntent ? null : 'publish';
  }
  if (toolName === 'remove_page') {
    return 'remove_page';
  }
  // DYNAMIC-SITES-PLAN DY2.3: one record or a few is an ordinary change with an Undo; more asks first.
  if (toolName === 'delete_records') {
    const ids = (input as { ids?: unknown } | undefined)?.ids;
    return Array.isArray(ids) && ids.length > BULK_DELETE_RECORDS ? 'remove_records' : null;
  }
  if (toolName === 'update_schema') {
    const remove = (input as { removeFields?: unknown } | undefined)?.removeFields;
    return Array.isArray(remove) && remove.length > 0 ? 'remove_fields' : null;
  }
  if (toolName === 'delete_file') {
    // A first build replacing the starter's Home page asked "Remove this section from your page?" and ended the turn
    // waiting for an answer (Kindred, 2026-10-16). Nothing there is the owner's yet; Undo still works.
    if (state.firstBuild) {
      return null;
    }
    const path = (input as { path?: unknown } | undefined)?.path;
    return typeof path === 'string' && REMOVES_CONTENT_RE.test(path)
      ? path.startsWith('src/pages/')
        ? 'remove_page'
        : 'remove_section'
      : null;
  }
  return null;
}

/** Plain-words confirmation copy for a card (§2.4). `detail` is the step label, e.g. "Removing the gallery…". */
export function approvalCard(
  kind: ApprovalKind,
  toolCallId: string,
  context: { liveUrl: string | null; detail: string },
): ApprovalData {
  const copy: Record<
    ApprovalKind,
    Pick<ApprovalData, 'title' | 'body' | 'confirmLabel' | 'cancelLabel'>
  > = {
    publish: {
      title: context.liveUrl
        ? `Ready to put your site live at ${context.liveUrl}?`
        : 'Ready to put your site live?',
      body: 'Anyone with the link will be able to see it. You can keep editing afterwards.',
      confirmLabel: 'Publish',
      cancelLabel: 'Not yet',
    },
    remove_section: {
      title: 'Remove this section from your page?',
      body: context.detail.replace(/…$/, ''),
      confirmLabel: 'Remove',
      cancelLabel: 'Keep it',
    },
    remove_page: {
      title: 'Remove this page from your site?',
      body: context.detail.replace(/…$/, ''),
      confirmLabel: 'Remove page',
      cancelLabel: 'Keep it',
    },
    remove_records: {
      title: 'Remove these from your site?',
      body: `${context.detail.replace(/…$/, '')}. You can undo it for 30 days.`,
      confirmLabel: 'Remove',
      cancelLabel: 'Keep them',
    },
    remove_fields: {
      title: 'Remove these details from every record?',
      body: `${context.detail.replace(/…$/, '')}. What's filled in stays hidden for 30 days in case you change your mind.`,
      confirmLabel: 'Remove',
      cancelLabel: 'Keep them',
    },
    big_redesign: {
      title: 'This is a bigger redesign. Go ahead?',
      body: 'The AI will keep changing colors and several sections together. You can undo each change afterwards.',
      confirmLabel: 'Go ahead',
      cancelLabel: 'Stop here',
    },
  };
  return { toolCallId, kind, ...copy[kind], answer: null };
}
