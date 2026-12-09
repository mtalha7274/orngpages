import type { EditableElement } from '@repo/shared';
import type { SectionRef } from '@repo/shared/agent';
import { useRef, useState } from 'react';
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
    selectElement: (element: EditableElement, rect: PreviewRect | null, additive = false) => {
      setSelectedElement(element);
      setSelectionRect(rect);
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
    /** Moves to the composer with the selection attached ("Ask AI"); on phones that also switches to the chat. */
    focusComposer: () => setFocusNonce((value) => value + 1),
    focusNonce,
  };
}
