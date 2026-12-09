import {
  getIndentUnit,
  HighlightStyle,
  syntaxHighlighting,
  type TagStyle,
} from '@codemirror/language';
import { type Extension, RangeSetBuilder } from '@codemirror/state';
import {
  Decoration,
  type DecorationSet,
  EditorView,
  ViewPlugin,
  type ViewUpdate,
} from '@codemirror/view';
import { tags as t } from '@lezer/highlight';

/**
 * VS Code's "Dark Modern" and "Light Modern" editor themes for CodeMirror 6, so the Code view reads like VS Code.
 *
 * Colours come from microsoft/vscode: extensions/theme-defaults/themes/dark_modern.json (with dark_plus.json and
 * dark_vs.json), light_modern.json (with light_plus.json and light_vs.json), and, for keys those files leave out,
 * the registry defaults in src/vs/platform/theme/common/colors/*.ts and src/vs/editor/common/core/editorColorRegistry.ts.
 */

/** Which grammar a file uses: VS Code colours the same Lezer tag differently in CSS, JSON and TypeScript. */
export type CodeKind = 'script' | 'css' | 'json' | 'markdown' | 'plain';

interface Palette {
  dark: boolean;
  // Editor chrome
  background: string; // editor.background
  foreground: string; // editor.foreground
  lineNumber: string; // editorLineNumber.foreground
  lineNumberActive: string; // editorLineNumber.activeForeground
  cursor: string; // editorCursor.foreground
  selection: string; // editor.selectionBackground
  selectionInactive: string; // editor.inactiveSelectionBackground
  selectionMatch: string; // editor.selectionHighlightBackground
  lineHighlightBorder: string; // editor.lineHighlightBorder
  indentGuide: string; // editorIndentGuide.background1
  bracketMatch: string; // editorBracketMatch.background
  bracketMatchBorder: string; // editorBracketMatch.border
  findMatch: string; // editor.findMatchBackground
  findMatchOther: string; // editor.findMatchHighlightBackground
  foldControl: string; // editorGutter.foldingControlForeground (icon.foreground)
  widget: string; // editorWidget.background
  widgetBorder: string; // editorWidget.border
  widgetShadow: string; // widget.shadow
  input: string; // input.background
  inputBorder: string; // input.border
  focusBorder: string; // focusBorder
  description: string; // descriptionForeground
  button: string; // button.background
  buttonForeground: string; // button.foreground
  buttonHover: string; // button.hoverBackground
  buttonSecondary: string; // button.secondaryBackground
  buttonSecondaryHover: string; // button.secondaryHoverBackground
  buttonBorder: string; // button.border
  listActive: string; // list.activeSelectionBackground (suggest widget selection)
  listActiveForeground: string; // list.activeSelectionForeground
  listHighlight: string; // list.highlightForeground (suggest match)
  unchangedRegion: string; // diffEditor.unchangedRegionBackground (sideBar.background)
  // Diff
  insertedLine: string; // diffEditor.insertedLineBackground
  insertedText: string; // diffEditor.insertedTextBackground
  removedLine: string; // diffEditor.removedLineBackground
  removedText: string; // diffEditor.removedTextBackground
  gutterAdded: string; // editorGutter.addedBackground
  gutterDeleted: string; // editorGutter.deletedBackground
  gutterModified: string; // editorGutter.modifiedBackground
  // Tokens (Dark+ / Light+ token colours)
  keyword: string; // keyword, storage, storage.type, constant.language
  control: string; // keyword.control
  string: string;
  func: string; // entity.name.function
  type: string; // entity.name.type, support.class
  variable: string; // variable, meta.object-literal.key
  number: string; // constant.numeric
  comment: string;
  regexp: string; // string.regexp
  escape: string; // constant.character.escape
  operator: string; // keyword.operator
  invalid: string;
  label: string; // entity.name.label
  tag: string; // entity.name.tag (JSX built-in tags)
  tagPunctuation: string; // punctuation.definition.tag
  attribute: string; // entity.other.attribute-name
  cssSelector: string; // entity.name.tag.css, entity.other.attribute-name.class.css
  cssProperty: string; // support.type.property-name
  cssValue: string; // support.constant.property-value
  jsonKey: string; // support.type.property-name.json
  heading: string; // markup.heading
  bold: string; // markup.bold
  italic: string; // markup.italic
  inlineCode: string; // markup.inline.raw
}

const DARK_MODERN: Palette = {
  dark: true,
  background: '#1F1F1F',
  foreground: '#CCCCCC',
  lineNumber: '#6E7681',
  lineNumberActive: '#CCCCCC',
  cursor: '#AEAFAD',
  selection: '#264F78',
  selectionInactive: '#3A3D41',
  selectionMatch: '#ADD6FF26',
  lineHighlightBorder: '#282828',
  indentGuide: '#404040',
  bracketMatch: '#0064001A',
  bracketMatchBorder: '#888888',
  findMatch: '#9E6A03',
  findMatchOther: '#EA5C0055',
  foldControl: '#CCCCCC',
  widget: '#202020',
  widgetBorder: '#CCCCCC33',
  widgetShadow: '#0000005C',
  input: '#313131',
  inputBorder: '#3C3C3C',
  focusBorder: '#0078D4',
  description: '#9D9D9D',
  button: '#0078D4',
  buttonForeground: '#FFFFFF',
  buttonHover: '#026EC1',
  buttonSecondary: '#00000000',
  buttonSecondaryHover: '#2B2B2B',
  buttonBorder: '#FFFFFF1A',
  listActive: '#04395E',
  listActiveForeground: '#FFFFFF',
  listHighlight: '#2AAAFF',
  unchangedRegion: '#181818',
  insertedLine: '#9BB95533',
  insertedText: '#9CCC2C33',
  removedLine: '#FF000033',
  removedText: '#FF000033',
  gutterAdded: '#2EA043',
  gutterDeleted: '#F85149',
  gutterModified: '#0078D4',
  keyword: '#569CD6',
  control: '#C586C0',
  string: '#CE9178',
  func: '#DCDCAA',
  type: '#4EC9B0',
  variable: '#9CDCFE',
  number: '#B5CEA8',
  comment: '#6A9955',
  regexp: '#D16969',
  escape: '#D7BA7D',
  operator: '#D4D4D4',
  invalid: '#F44747',
  label: '#C8C8C8',
  tag: '#569CD6',
  tagPunctuation: '#808080',
  attribute: '#9CDCFE',
  cssSelector: '#D7BA7D',
  cssProperty: '#9CDCFE',
  cssValue: '#CE9178',
  jsonKey: '#9CDCFE',
  heading: '#569CD6',
  bold: '#569CD6',
  italic: '#C586C0',
  inlineCode: '#CE9178',
};

const LIGHT_MODERN: Palette = {
  dark: false,
  background: '#FFFFFF',
  foreground: '#3B3B3B',
  lineNumber: '#6E7681',
  lineNumberActive: '#171184',
  cursor: '#000000',
  selection: '#ADD6FF',
  selectionInactive: '#E5EBF1',
  selectionMatch: '#ADD6FF80',
  lineHighlightBorder: '#EEEEEE',
  indentGuide: '#D3D3D3',
  bracketMatch: '#0064001A',
  bracketMatchBorder: '#B9B9B9',
  findMatch: '#A8AC94',
  findMatchOther: '#EA5C0055',
  foldControl: '#424242',
  widget: '#F8F8F8',
  widgetBorder: '#3B3B3B33',
  widgetShadow: '#00000029',
  input: '#FFFFFF',
  inputBorder: '#CECECE',
  focusBorder: '#005FB8',
  description: '#3B3B3B',
  button: '#005FB8',
  buttonForeground: '#FFFFFF',
  buttonHover: '#0258A8',
  buttonSecondary: '#E5E5E5',
  buttonSecondaryHover: '#CCCCCC',
  buttonBorder: '#0000001A',
  listActive: '#E8E8E8',
  listActiveForeground: '#000000',
  listHighlight: '#0066BF',
  unchangedRegion: '#F8F8F8',
  insertedLine: '#9BB95533',
  insertedText: '#9CCC2C40',
  removedLine: '#FF000033',
  removedText: '#FF000033',
  gutterAdded: '#2EA043',
  gutterDeleted: '#F85149',
  gutterModified: '#005FB8',
  keyword: '#0000FF',
  control: '#AF00DB',
  string: '#A31515',
  func: '#795E26',
  type: '#267F99',
  variable: '#001080',
  number: '#098658',
  comment: '#008000',
  regexp: '#811F3F',
  escape: '#EE0000',
  operator: '#000000',
  invalid: '#CD3131',
  label: '#000000',
  tag: '#800000',
  tagPunctuation: '#800000',
  attribute: '#E50000',
  cssSelector: '#800000',
  cssProperty: '#E50000',
  cssValue: '#0451A5',
  jsonKey: '#0451A5',
  heading: '#800000',
  bold: '#000080',
  italic: '#800080',
  inlineCode: '#800000',
};

/**
 * VS Code's default editor font (fontInfo.ts): Menlo on macOS, Consolas on Windows, Droid Sans Mono on Linux, in one
 * stack. 13px with a 20px line, which is VS Code's own rounding of 13px x 1.5 on macOS.
 */
const MONO_FONT = "Menlo, Monaco, Consolas, 'Droid Sans Mono', 'Courier New', monospace";

/** How many indent levels a line shows guides for. Blank lines carry the guides of the code around them. */
function guideLevels(view: EditorView, unit: number): (lineNumber: number) => number {
  const { doc } = view.state;
  const levels = new Map<number, number>();
  const indentOf = (n: number): number | null => {
    const text = doc.line(n).text;
    if (text.trim() === '') {
      return null;
    }
    return Math.floor((text.length - text.trimStart().length) / unit);
  };
  const nearest = (n: number, step: 1 | -1): number => {
    for (let i = n + step, seen = 0; i >= 1 && i <= doc.lines && seen < 200; i += step, seen++) {
      const level = indentOf(i);
      if (level !== null) {
        return level;
      }
    }
    return 0;
  };
  return (n) => {
    let level = levels.get(n);
    if (level === undefined) {
      level = indentOf(n) ?? Math.min(nearest(n, -1), nearest(n, 1));
      levels.set(n, level);
    }
    return level;
  };
}

function buildGuides(view: EditorView): DecorationSet {
  const builder = new RangeSetBuilder<Decoration>();
  const unit = getIndentUnit(view.state);
  const levelOf = guideLevels(view, unit);
  for (const { from, to } of view.visibleRanges) {
    for (let pos = from; pos <= to;) {
      const line = view.state.doc.lineAt(pos);
      const level = levelOf(line.number);
      if (level > 0) {
        builder.add(
          line.from,
          line.from,
          Decoration.line({
            class: 'cm-indentGuides',
            attributes: {
              style: `background-size: ${level * unit}ch 100%; --cm-indent-unit: ${unit}ch`,
            },
          }),
        );
      }
      pos = line.to + 1;
    }
  }
  return builder.finish();
}

/** VS Code's indent guides: a thin line at each indent level (CodeMirror has none built in). */
const indentGuides = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;
    constructor(view: EditorView) {
      this.decorations = buildGuides(view);
    }
    update(update: ViewUpdate) {
      if (update.docChanged || update.viewportChanged) {
        this.decorations = buildGuides(update.view);
      }
    }
  },
  { decorations: (plugin) => plugin.decorations },
);

function chrome(p: Palette): Extension {
  const button = {
    backgroundImage: 'none',
    backgroundColor: p.buttonSecondary,
    color: p.foreground,
    border: `1px solid ${p.buttonBorder}`,
    borderRadius: '4px',
    padding: '2px 8px',
    cursor: 'pointer',
    '&:hover': { backgroundColor: p.buttonSecondaryHover },
    '&:active': { backgroundImage: 'none' },
  };
  return EditorView.theme(
    {
      '&': { backgroundColor: p.background, color: p.foreground, height: '100%', fontSize: '13px' },
      '&.cm-focused': { outline: 'none' },
      '.cm-scroller': { fontFamily: MONO_FONT, lineHeight: '20px' },
      '.cm-indentGuides': {
        backgroundImage: `repeating-linear-gradient(to right, ${p.indentGuide} 0 1px, transparent 1px var(--cm-indent-unit))`,
        backgroundRepeat: 'no-repeat',
        backgroundOrigin: 'content-box',
      },
      '.cm-content': { caretColor: p.cursor },
      '.cm-cursor, .cm-dropCursor': { borderLeftColor: p.cursor, borderLeftWidth: '2px' },

      // Selection: focused, then unfocused (VS Code's inactive selection), then other occurrences.
      '&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground': {
        backgroundColor: p.selection,
      },
      '.cm-selectionBackground': { backgroundColor: p.selectionInactive },
      '.cm-selectionMatch': { backgroundColor: p.selectionMatch },

      // The current line is a 2px border box in VS Code, not a fill.
      '.cm-activeLine': {
        backgroundColor: 'transparent',
        boxShadow: `inset 0 0 0 2px ${p.lineHighlightBorder}`,
      },
      '&.cm-focused .cm-matchingBracket': {
        backgroundColor: p.bracketMatch,
        outline: `1px solid ${p.bracketMatchBorder}`,
      },
      '.cm-searchMatch': { backgroundColor: p.findMatchOther, outline: 'none' },
      '.cm-searchMatch.cm-searchMatch-selected': { backgroundColor: p.findMatch },

      // Gutter: the editor's own background, no rule, dim numbers with the current one lit.
      '.cm-gutters': { backgroundColor: p.background, color: p.lineNumber, border: 'none' },
      '.cm-lineNumbers .cm-gutterElement': { padding: '0 6px 0 16px' },
      '.cm-activeLineGutter': { backgroundColor: 'transparent', color: p.lineNumberActive },
      // Folding arrows show when the pointer is over the gutter, like VS Code's default ("mouseover").
      '.cm-foldGutter .cm-gutterElement': {
        color: p.foldControl,
        padding: '0 4px',
        opacity: '0',
        transition: 'opacity 120ms',
      },
      '.cm-gutters:hover .cm-foldGutter .cm-gutterElement': { opacity: '1' },
      '.cm-foldPlaceholder': {
        backgroundColor: 'transparent',
        border: 'none',
        color: p.lineNumber,
        padding: '0 4px',
      },

      // Find and replace, as VS Code's find widget.
      '.cm-panels': { backgroundColor: p.widget, color: p.foreground },
      '.cm-panels.cm-panels-top': { borderBottom: `1px solid ${p.widgetBorder}` },
      '.cm-panels.cm-panels-bottom': { borderTop: `1px solid ${p.widgetBorder}` },
      '.cm-panel.cm-search': { padding: '6px 28px 6px 8px', fontSize: '12px' },
      '.cm-panel.cm-search label': { color: p.description, fontSize: '12px' },
      '.cm-panel.cm-search input[type=checkbox]': { accentColor: p.focusBorder },
      '.cm-panel.cm-search [name=close]': { color: p.foreground, top: '6px', right: '8px' },
      '.cm-textfield': {
        backgroundColor: p.input,
        color: p.foreground,
        border: `1px solid ${p.inputBorder}`,
        borderRadius: '4px',
        padding: '2px 6px',
        fontSize: '12px',
        '&:focus': { outline: 'none', borderColor: p.focusBorder },
      },
      '.cm-button': button,

      // Hovers and suggestions, as VS Code's editor widgets.
      '.cm-tooltip': {
        backgroundColor: p.widget,
        color: p.foreground,
        border: `1px solid ${p.widgetBorder}`,
        borderRadius: '4px',
        boxShadow: `0 0 8px 2px ${p.widgetShadow}`,
      },
      '.cm-tooltip .cm-tooltip-arrow:before': {
        borderTopColor: p.widgetBorder,
        borderBottomColor: p.widgetBorder,
      },
      '.cm-tooltip .cm-tooltip-arrow:after': {
        borderTopColor: p.widget,
        borderBottomColor: p.widget,
      },
      '.cm-tooltip.cm-tooltip-autocomplete > ul': { fontFamily: MONO_FONT, padding: '2px' },
      '.cm-tooltip.cm-tooltip-autocomplete > ul > li': { borderRadius: '3px', padding: '1px 6px' },
      '.cm-tooltip.cm-tooltip-autocomplete > ul > li[aria-selected]': {
        backgroundColor: p.listActive,
        color: p.listActiveForeground,
      },
      '.cm-completionMatchedText': {
        textDecoration: 'none',
        fontWeight: '600',
        color: p.listHighlight,
      },
      '.cm-completionDetail': { color: p.description, fontStyle: 'normal' },
      '.cm-completionInfo': { backgroundColor: p.widget, border: `1px solid ${p.widgetBorder}` },

      // "Show changes" and reviews (@codemirror/merge, unified): VS Code's inline diff colours.
      '&.cm-merge-b .cm-changedLine, .cm-inlineChangedLine': { backgroundColor: p.insertedLine },
      '&.cm-merge-b .cm-changedText': { background: p.insertedText },
      '.cm-deletedChunk': { backgroundColor: p.removedLine },
      '.cm-deletedChunk .cm-deletedText, &.cm-merge-b .cm-deletedText': {
        background: p.removedText,
      },
      '&.cm-merge-b .cm-changedLineGutter': { background: p.gutterAdded },
      '.cm-deletedLineGutter': { background: p.gutterDeleted },
      '.cm-inlineChangedLineGutter': { background: p.gutterModified },
      '.cm-collapsedLines': { background: p.unchangedRegion, color: p.description },
      '.cm-deletedChunk button': {
        ...button,
        fontSize: '11px',
        padding: '0 8px',
        '&[name=accept]': {
          backgroundColor: p.button,
          color: p.buttonForeground,
          borderColor: p.buttonBorder,
        },
        '&[name=accept]:hover': { backgroundColor: p.buttonHover },
      },
    },
    { dark: p.dark },
  );
}

/** Dark+ / Light+ token colours. CSS and JSON reuse Lezer tags that VS Code colours differently, hence `kind`. */
function tokenStyles(p: Palette, kind: CodeKind): TagStyle[] {
  const common: TagStyle[] = [
    { tag: t.comment, color: p.comment },
    { tag: [t.string, t.special(t.string), t.attributeValue], color: p.string },
    { tag: t.number, color: p.number },
    { tag: t.regexp, color: p.regexp },
    { tag: t.escape, color: p.escape },
    { tag: [t.bool, t.null, t.self], color: p.keyword },
    { tag: t.invalid, color: p.invalid },
    // Markdown
    { tag: t.heading, color: p.heading, fontWeight: 'bold' },
    { tag: t.strong, color: p.bold, fontWeight: 'bold' },
    { tag: t.emphasis, color: p.italic, fontStyle: 'italic' },
    { tag: t.strikethrough, textDecoration: 'line-through' },
    { tag: t.monospace, color: p.inlineCode },
    { tag: t.url, textDecoration: 'underline' },
  ];
  if (kind === 'css') {
    return [
      ...common,
      {
        tag: [t.tagName, t.className, t.constant(t.className), t.labelName, t.definitionOperator],
        color: p.cssSelector,
      },
      { tag: [t.propertyName, t.variableName, t.attributeName], color: p.cssProperty },
      { tag: [t.atom, t.color], color: p.cssValue },
      { tag: t.unit, color: p.number },
      { tag: t.definitionKeyword, color: p.control }, // @media, @import: keyword.control.at-rule
      { tag: t.operatorKeyword, color: p.func }, // var(), calc(): support.function
      { tag: [t.keyword, t.modifier], color: p.keyword }, // from / to, !important
    ];
  }
  if (kind === 'json') {
    return [...common, { tag: t.propertyName, color: p.jsonKey }];
  }
  return [
    ...common,
    {
      tag: [t.keyword, t.definitionKeyword, t.modifier, t.operatorKeyword, t.atom],
      color: p.keyword,
    },
    { tag: [t.controlKeyword, t.moduleKeyword], color: p.control },
    // `=>` is storage.type.function.arrow and `${ }` is punctuation.definition.template-expression: keyword blue.
    { tag: [t.function(t.punctuation), t.special(t.brace)], color: p.keyword },
    {
      tag: [
        t.function(t.variableName),
        t.function(t.propertyName),
        t.function(t.definition(t.variableName)),
      ],
      color: p.func,
    },
    { tag: [t.typeName, t.className, t.namespace, t.definition(t.typeName)], color: p.type },
    { tag: [t.variableName, t.propertyName, t.special(t.propertyName)], color: p.variable },
    { tag: t.labelName, color: p.label },
    { tag: t.operator, color: p.operator },
    { tag: t.derefOperator, color: p.foreground }, // `.` is punctuation.accessor
    // JSX: `<div>` is entity.name.tag, `<Hero>` is support.class.component, `<` `/>` are punctuation.definition.tag.
    { tag: t.standard(t.tagName), color: p.tag },
    { tag: t.tagName, color: p.type },
    { tag: t.attributeName, color: p.attribute },
    { tag: t.angleBracket, color: p.tagPunctuation },
  ];
}

const chromes = new Map<'light' | 'dark', Extension>();
const cache = new Map<string, Extension>();

/** The editor theme for the app's mode: Dark Modern in dark mode, Light Modern in light mode, like VS Code. */
export function vscodeTheme(mode: 'light' | 'dark', kind: CodeKind): Extension {
  const key = `${mode}:${kind}`;
  let theme = cache.get(key);
  if (!theme) {
    const palette = mode === 'dark' ? DARK_MODERN : LIGHT_MODERN;
    let base = chromes.get(mode);
    if (!base) {
      base = chrome(palette);
      chromes.set(mode, base);
    }
    theme = [
      base,
      indentGuides,
      syntaxHighlighting(HighlightStyle.define(tokenStyles(palette, kind), { themeType: mode })),
    ];
    cache.set(key, theme);
  }
  return theme;
}
