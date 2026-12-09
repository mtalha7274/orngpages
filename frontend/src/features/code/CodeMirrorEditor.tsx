import { css } from '@codemirror/lang-css';
import { javascript } from '@codemirror/lang-javascript';
import { json } from '@codemirror/lang-json';
import { markdown } from '@codemirror/lang-markdown';
import { unifiedMergeView } from '@codemirror/merge';
import CodeMirror, { EditorView, type Extension } from '@uiw/react-codemirror';
import { useEffect, useMemo, useState } from 'react';
import { useTheme } from '@/lib/theme';
import { type CodeKind, vscodeTheme } from './vscode-theme';

interface CodeMirrorEditorProps {
  path: string;
  value: string;
  onChange?: (value: string) => void;
  readOnly?: boolean;
  /** CE1.9: what a screen reader hears ("src/pages/Home.tsx, read-only"). */
  label: string;
  /** 1-based line to reveal (a diagnostic the owner clicked); `nonce` re-reveals the same line. */
  reveal?: { line: number; nonce: number } | null;
  /** CE1.6 / CE1.14: show the changes from this text to `value` inline (`unifiedMergeView`). */
  original?: string;
  /** With `original`: per-change buttons that take the original's lines back (a review of the AI's version). */
  mergeControls?: boolean;
}

function kindOf(path: string): CodeKind {
  return path.endsWith('.css')
    ? 'css'
    : path.endsWith('.json')
      ? 'json'
      : path.endsWith('.md')
        ? 'markdown'
        : path.endsWith('.html')
          ? 'plain'
          : 'script';
}

const LANGUAGES: Record<CodeKind, () => Extension[]> = {
  script: () => [javascript({ jsx: true, typescript: true })],
  css: () => [css()],
  json: () => [json()],
  markdown: () => [markdown(), EditorView.lineWrapping],
  plain: () => [],
};

/** Loaded lazily (its own chunk): only owners who open the Code view download the editor. */
export default function CodeMirrorEditor({
  path,
  value,
  onChange,
  readOnly = false,
  label,
  reveal = null,
  original,
  mergeControls = false,
}: CodeMirrorEditorProps) {
  const mode = useTheme((state) => state.resolved);
  const kind = kindOf(path);
  // VS Code's Dark Modern in dark mode, Light Modern in light mode: the editor follows the app's theme.
  const theme = vscodeTheme(mode, kind);
  const [view, setView] = useState<EditorView | null>(null);
  const extensions = useMemo(() => {
    return [
      ...LANGUAGES[kind](),
      EditorView.contentAttributes.of({ 'aria-label': label }),
      ...(original === undefined
        ? []
        : [unifiedMergeView({ original, mergeControls, highlightChanges: true, gutter: true })]),
    ];
  }, [kind, label, original, mergeControls]);

  useEffect(() => {
    if (!view || !reveal) {
      return;
    }
    const line = view.state.doc.line(Math.min(Math.max(reveal.line, 1), view.state.doc.lines));
    view.dispatch({
      selection: { anchor: line.from },
      effects: EditorView.scrollIntoView(line.from, { y: 'center' }),
    });
    view.focus();
    // Re-run for each click, even on the same line.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view, reveal?.nonce]);

  return (
    <CodeMirror
      value={value}
      onChange={onChange}
      extensions={extensions}
      theme={theme}
      editable={!readOnly}
      readOnly={readOnly}
      onCreateEditor={setView}
      height="100%"
      className="h-full"
      basicSetup={{ foldGutter: true, highlightActiveLine: !readOnly, autocompletion: !readOnly }}
    />
  );
}
