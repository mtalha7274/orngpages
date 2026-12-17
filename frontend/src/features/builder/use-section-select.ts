import type { EditableElement } from '@repo/shared';
import type { SectionRef } from '@repo/shared/agent';
import { LOG_REFS_MAX, type LogRef, sameLogRef } from '@repo/shared/mcp';
import { useRef, useState } from 'react';
import { toast } from '@/lib/toast';
import type { PreviewCommand, PreviewRect, PreviewTool } from '@/features/preview/preview-types';

/** What the chat calls a selected element: the section, plus the exact element when it isn't the whole section. */
function refFor(element: EditableElement): SectionRef {
  const isSection = element.kind === 'section';
  return {
    sectionId: element.sectionId,
    label: isSection ? `${element.sectionLabel} section` : (element.label ?? element.sectionLabel),
    ...(!isSection && element.source ? { source: element.source } : {}),
  };
}

const sameRef = (a: SectionRef, b: SectionRef) =>
  a.sectionId === b.sectionId && a.source === b.source;

const cut = (value: string | undefined, max: number) =>
  value ? (value.length > max ? `${value.slice(0, max - 1)}…` : value) : undefined;

/**
 * YOUR-AI-PLAN YA1.1: the same pick as a message to the owner's own AI reads it: the page, where its code is, its text
 * and the code version the preview showed (so the AI can tell when it changed since).
 */
export function logRefFor(
  element: EditableElement,
  pagePath: string,
  versionId: string | null,
): LogRef {
  const { label } = refFor(element);
  const where = {
    pagePath: cut(pagePath, 300) ?? '/',
    sectionId: element.sectionId,
    label: cut(label, 120)!,
    ...(element.source ? { source: element.source } : {}),
    versionId,
  };
  if (element.kind === 'section') return { type: 'section', ...where };
  return {
    type: 'element',
    ...where,
    kind: element.kind,
    tag: cut(element.tag, 20),
    ...(element.iteration !== undefined ? { iteration: element.iteration } : {}),
    ...(element.text ? { text: cut(element.text, 300) } : {}),
    ...(element.href ? { href: cut(element.href, 500) } : {}),
    ...(element.src ? { src: cut(element.src, 500) } : {}),
  };
}

/** YA3.4: adds references, one of each, at most `LOG_REFS_MAX` (saying so past it). */
export function addLogRefs(current: LogRef[], added: LogRef[]): LogRef[] {
  const next = [...current];
  for (const ref of added) {
    if (next.some((entry) => sameLogRef(entry, ref))) continue;
    if (next.length >= LOG_REFS_MAX) {
      toast(`Up to ${LOG_REFS_MAX} at a time`);
      break;
    }
    next.push(ref);
  }
  return next;
}

/**
 * The preview's tools (the floating toolbar): Select picks an element, attaches it to the chat and opens its
 * actions beside it; Text edits words in place. One instance is hoisted to the route so the preview, the toolbar
 * and the chat share it.
 */
export function useSectionSelect() {
  const [tool, setToolState] = useState<PreviewTool>(null);
  const [selectedElement, setSelectedElement] = useState<EditableElement | null>(null);
  /** Where the selected element is, in the preview panel's own coordinates (for the popover). */
  const [selectionRect, setSelectionRect] = useState<PreviewRect | null>(null);
  const [sectionRefs, setSectionRefs] = useState<SectionRef[]>([]);
  // YA3.4: the same picks for a message to the owner's own AI. They join the message only on "Ask AI" (you,
  // 2026-12-17): until then they wait here, with the selection.
  const [pickedLogRefs, setPickedLogRefs] = useState<LogRef[]>([]);
  const [logRefs, setLogRefs] = useState<LogRef[]>([]);
  const [focusNonce, setFocusNonce] = useState(0);
  // A side channel into the preview: navigate, select the parent, re-select after a save. A short queue, so two
  // commands sent in the same moment both arrive.
  const [previewCommands, setPreviewCommands] = useState<PreviewCommand[]>([]);
  const commandNonce = useRef(0);
  const [pagePath, setPagePath] = useState('/');
  /** Bumped when Delete is pressed in the preview with something selected (E3.3). */
  const [removeNonce, setRemoveNonce] = useState(0);

  const clearSelection = () => {
    setSelectedElement(null);
    setSelectionRect(null);
    setPickedLogRefs([]);
  };
  const setTool = (next: PreviewTool) => {
    setToolState(next);
    if (next !== 'select') {
      clearSelection();
    }
  };

  return {
    tool,
    setTool,
    toggleTool: (next: Exclude<PreviewTool, null>) => setTool(tool === next ? null : next),
    selectedElement,
    selectionRect,
    setSelectionRect,
    /** A click with the Select tool: it becomes the chat's subject (Shift-click adds to it). */
    selectElement: (
      element: EditableElement,
      rect: PreviewRect | null,
      additive = false,
      versionId: string | null = null,
    ) => {
      setSelectedElement(element);
      setSelectionRect(rect);
      const logRef = logRefFor(element, pagePath, versionId);
      setPickedLogRefs((current) => (additive ? addLogRefs(current, [logRef]) : [logRef]));
      const ref = refFor(element);
      setSectionRefs((current) =>
        additive
          ? current.some((entry) => sameRef(entry, ref))
            ? current
            : [...current, ref]
          : [ref],
      );
    },
    /** After a save the same element comes back with its new text or link. */
    updateSelectedElement: setSelectedElement,
    clearSelection,
    previewCommands,
    sendToPreview: (type: PreviewCommand['type'], payload: Record<string, unknown> = {}) => {
      commandNonce.current += 1;
      const command = { type, payload, nonce: commandNonce.current };
      setPreviewCommands((current) => [...current.slice(-9), command]);
    },
    pagePath,
    setPagePath,
    removeNonce,
    requestRemove: () => setRemoveNonce((value) => value + 1),
    sectionRefs,
    removeSectionRef: (ref: SectionRef) =>
      setSectionRefs((current) => current.filter((entry) => !sameRef(entry, ref))),
    clearSectionRefs: () => setSectionRefs([]),
    logRefs,
    addLogRefs: (added: LogRef[]) => setLogRefs((current) => addLogRefs(current, added)),
    removeLogRef: (ref: LogRef) =>
      setLogRefs((current) => current.filter((entry) => !sameLogRef(entry, ref))),
    clearLogRefs: () => setLogRefs([]),
    /** Moves to the composer with the selection attached ("Ask AI"); on phones that also switches to the chat. */
    focusComposer: () => {
      setLogRefs((current) => addLogRefs(current, pickedLogRefs));
      setFocusNonce((value) => value + 1);
    },
    focusNonce,
  };
}
