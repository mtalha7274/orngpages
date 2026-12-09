import { useEffect } from 'react';

interface BuilderShortcutsOptions {
  onFocusComposer: () => void;
  onStop: () => void;
  canStop: boolean;
  onUndo: () => void;
  canUndo: boolean;
  /** The preview tools' own Esc lives inside the preview iframe; this covers Esc pressed before focus ever moves
   * there, e.g. right after clicking Select in the toolbar. */
  onExitTool: () => void;
  toolActive: boolean;
  /** CODE-EXPORT-PLAN CE1.10: Alt/Option+C switches between the preview and the Code view. */
  onToggleCode?: () => void;
}

function isTextInput(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) {
    return false;
  }
  return target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable;
}

/** `/` focuses the composer, Esc stops a running turn, Ctrl/Cmd+Z outside inputs triggers Undo (F6.6.1), Alt+C opens
 * Code (CE1.10). */
export function useBuilderShortcuts({
  onFocusComposer,
  onStop,
  canStop,
  onUndo,
  canUndo,
  onExitTool,
  toolActive,
  onToggleCode,
}: BuilderShortcutsOptions) {
  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      // `code`, not `key`: Option+C types a letter on a Mac (so not inside text fields, where it types `ç`).
      if (
        event.altKey &&
        !event.metaKey &&
        !event.ctrlKey &&
        event.code === 'KeyC' &&
        onToggleCode &&
        !isTextInput(event.target)
      ) {
        event.preventDefault();
        onToggleCode();
        return;
      }
      if (event.key === '/' && !isTextInput(event.target)) {
        event.preventDefault();
        onFocusComposer();
        return;
      }
      if (event.key === 'Escape' && toolActive && !isTextInput(event.target)) {
        onExitTool();
        return;
      }
      if (event.key === 'Escape' && canStop) {
        onStop();
        return;
      }
      if (
        (event.metaKey || event.ctrlKey) &&
        event.key.toLowerCase() === 'z' &&
        !isTextInput(event.target)
      ) {
        if (canUndo) {
          event.preventDefault();
          onUndo();
        }
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [onFocusComposer, onStop, canStop, onUndo, canUndo, onExitTool, toolActive, onToggleCode]);
}
