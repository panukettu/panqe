import {
  acceptCompletion,
  autocompletion,
  closeBrackets,
  closeBracketsKeymap,
} from "@codemirror/autocomplete";
import {
  copyLineDown,
  copyLineUp,
  cursorMatchingBracket,
  defaultKeymap,
  deleteLine,
  deleteTrailingWhitespace,
  history,
  historyKeymap,
  indentLess,
  indentMore,
  invertedEffects,
  isolateHistory,
  moveLineDown,
  moveLineUp,
  redo,
  redoDepth,
  selectAll,
  selectLine,
  toggleBlockComment,
  toggleComment,
  undo,
  undoDepth,
} from "@codemirror/commands";
import {
  bracketMatching,
  codeFolding,
  foldAll,
  foldCode,
  foldGutter,
  indentOnInput,
  indentUnit,
  syntaxHighlighting,
  toggleFold,
  unfoldAll,
  unfoldCode,
} from "@codemirror/language";
import {
  findNext,
  findPrevious,
  gotoLine,
  highlightSelectionMatches,
  openSearchPanel,
  search,
  searchKeymap,
  selectNextOccurrence,
  selectSelectionMatches,
} from "@codemirror/search";
import {
  Annotation,
  Compartment,
  countColumn,
  EditorSelection,
  EditorState,
  Prec,
  StateEffect,
  StateField,
  type Extension,
  type StateCommand,
  type Text,
  Transaction,
} from "@codemirror/state";
import {
  crosshairCursor,
  Decoration,
  type DecorationSet,
  drawSelection,
  dropCursor,
  EditorView,
  highlightActiveLine,
  highlightActiveLineGutter,
  highlightSpecialChars,
  keymap,
  type KeyBinding,
  lineNumbers,
  MatchDecorator,
  rectangularSelection,
  scrollPastEnd,
  ViewPlugin,
  type ViewUpdate,
} from "@codemirror/view";
import { isConfigDocKind } from "../shared/close-action";
import { defaultJsonSchemaRegistry, type JsonSchemaRegistry } from "../shared/json-schema";
import type { JumpDirection } from "../shared/jump";
import { KEYBINDING_IDS, type KeybindingId } from "../shared/keybindings";
import { languageForPath } from "../shared/languages";
import { deduplicateLinesText, sortLinesText } from "../shared/lines";
import { findUrlAt } from "../shared/links";
import {
  computeInlineFormatRange,
  computeToggleCheckboxEdits,
  type InlineFormatMarker,
} from "../shared/markdown-edit";
import { matchesShortcut, parseChord, toCodeMirrorKey } from "../shared/shortcut";
import { writeSketch, type SketchDocument } from "../shared/sketch-format";
import { findAdjacentPlaceholder, PLACEHOLDER_RE } from "../shared/templates";
import type {
  DocKind,
  EditorOptions,
  Keybindings,
  Shortcut,
  SnipsMap,
  ThemeId,
} from "../shared/types";
import { jsonSchemaExtension } from "./json-schema";
import { jumpMotion, startJumpMotion, type JumpStatus } from "./jump-motion";
import { jsonLanguage, shellLanguage, support } from "./languages";
import { liveMarkdown, withCheckboxParents, type PreviewActions } from "./markdown-live-preview";
import type { TextSource } from "./saver";
import { snipsExtension } from "./snips";
import { codemirrorTheme, type VSCodeTheme } from "./themes/codemirror";
import { loadThemeJson } from "./themes/loader";

export type { JumpStatus };

/** CSS variables for the app chrome, taken from the theme so the UI follows it. */
const uiColors: Record<string, string> = {
  "--bg": "editor.background",
  "--fg": "editor.foreground",
  "--muted": "descriptionForeground",
  "--panel": "editorWidget.background",
  "--border": "editorWidget.border",
  "--accent": "button.background",
  "--focus": "focusBorder",
  "--error": "errorForeground",
  "--success": "charts.green",
};

/** Extract only the 9 UI chrome colors so raw theme JSON can be garbage-collected immediately. */
const extractUiColors = (colors: Record<string, string> | undefined): Record<string, string> => {
  const picked: Record<string, string> = {};
  if (!colors) return picked;
  for (const [cssVar, key] of Object.entries(uiColors)) {
    const value = colors[key];
    if (value) picked[cssVar] = value;
  }
  return picked;
};

/** A colour the theme doesn't set falls back to the :root value in index.css. */
const applyUiColors = (picked: Record<string, string>) => {
  const { style } = document.documentElement;
  for (const cssVar of Object.keys(uiColors)) {
    const value = picked[cssVar];
    if (value) style.setProperty(cssVar, value);
    else style.removeProperty(cssVar);
  }
};

type CompiledTheme = { uiColors: Record<string, string>; extension: Extension };

// style-mod permanently mounts a theme's CSS in the document. Reuse each
// bundled theme's extensions so revisiting it never appends duplicate rules.
// Only the 25 built-in IDs are possible. Raw theme JSON is still discarded.
const themeCache = new Map<ThemeId, CompiledTheme>();
const themeInFlight = new Map<ThemeId, Promise<CompiledTheme>>();

const resolveTheme = (
  id: ThemeId,
  fetchTheme: (id: ThemeId) => Promise<VSCodeTheme>,
): Promise<CompiledTheme> => {
  const cached = themeCache.get(id);
  if (cached) return Promise.resolve(cached);
  const existing = themeInFlight.get(id);
  if (existing) return existing;
  const task = fetchTheme(id)
    .then((raw) => {
      const { chrome, styles } = codemirrorTheme(raw, {
        json: jsonLanguage,
        shell: shellLanguage,
      });
      const compiled: CompiledTheme = {
        uiColors: extractUiColors(raw.colors),
        extension: [chrome, ...styles.map((style) => syntaxHighlighting(style))],
      };
      themeCache.set(id, compiled);
      return compiled;
    })
    .finally(() => {
      if (themeInFlight.get(id) === task) themeInFlight.delete(id);
    });
  themeInFlight.set(id, task);
  return task;
};

const px = (value: number) => `${value}px`;

/** Single static EditorView theme driven by CSS custom properties & data attributes (no StyleModule leak on zoom/edits). */
const baseEditorTheme = EditorView.theme({
  "&": { height: "100%" },
  "&.cm-focused": { outline: "none" },
  ".cm-scroller": {
    fontFamily: "var(--cm-font-family)",
    fontSize: "var(--cm-font-size)",
    fontWeight: "var(--cm-font-weight)",
    "--panqe-font-weight": "var(--cm-font-weight)",
    lineHeight: "var(--cm-line-height)",
    letterSpacing: "var(--cm-letter-spacing)",
    fontVariantLigatures: "var(--cm-ligatures)",
    fontFeatureSettings: "var(--cm-features)",
    "-webkit-font-smoothing": "var(--cm-smoothing)",
  },
  ".cm-content": { padding: "var(--cm-pad-top) 0 var(--cm-pad-bottom)" },
  ".cm-line": { padding: "0 6px" },
  ".cm-gutters": { paddingTop: "0" },
  ".cm-lineNumbers .cm-gutterElement": { minWidth: "2ch", padding: "0 2px 0 8px" },
  ".cm-cursor, .cm-dropCursor": { borderLeftWidth: "var(--cm-cursor-width)" },
  "&[data-cursor-style='underline'] .cm-cursor": {
    borderLeftWidth: "0",
    width: "calc(1ch + var(--cm-letter-spacing, 0px))",
    borderBottom: "var(--cm-cursor-width) solid var(--panqe-cursor)",
  },
  "&[data-cursor-style='block'] .cm-cursor": {
    borderLeftWidth: "0",
    width: "calc(1ch + var(--cm-letter-spacing, 0px))",
    // Translucent, so the character under it stays readable.
    backgroundColor: "color-mix(in srgb, var(--panqe-cursor) 55%, transparent)",
  },
  "&[data-smooth-caret='true'] .cm-cursor": {
    // The cursor element is moved, not redrawn, so a transition makes it glide.
    transition: "left 80ms ease-out, top 80ms ease-out",
  },
  ".cm-scroller::-webkit-scrollbar": {
    width: "var(--cm-scrollbar-size)",
    height: "var(--cm-scrollbar-size)",
    background: "transparent",
  },
  "&[data-scrollbar='hide'] .cm-scroller::-webkit-scrollbar": {
    display: "none",
  },
  ".cm-scroller::-webkit-scrollbar-thumb": {
    borderRadius: "var(--cm-scrollbar-radius)",
  },
  ".cm-scroller::-webkit-scrollbar-corner": { background: "transparent" },
});

const applyEditorStyle = (dom: HTMLElement, o: EditorOptions) => {
  const { style } = dom;
  style.setProperty("--cm-font-family", o.fontFamily);
  style.setProperty("--cm-font-size", px(o.fontSize));
  style.setProperty("--cm-font-weight", String(o.fontWeight));
  style.setProperty("--cm-line-height", px(o.lineHeight));
  style.setProperty("--cm-letter-spacing", px(o.letterSpacing));
  style.setProperty("--cm-ligatures", o.fontLigatures ? "normal" : "none");
  style.setProperty("--cm-features", o.fontLigatures ? "normal" : '"calt" 0, "liga" 0');
  style.setProperty("--cm-smoothing", o.fontSmoothing);
  style.setProperty("--cm-pad-top", px(o.padding.top));
  style.setProperty("--cm-pad-bottom", px(o.padding.bottom));
  style.setProperty("--cm-cursor-width", px(o.cursorWidth));
  style.setProperty("--cm-scrollbar-size", px(o.scrollbarSize));
  style.setProperty("--cm-scrollbar-radius", px(o.scrollbarSize / 2));
  dom.dataset["cursorStyle"] = o.cursorStyle;
  dom.dataset["smoothCaret"] = o.smoothCaret ? "true" : "false";
  dom.dataset["scrollbar"] = o.scrollbarSize ? "show" : "hide";
};

/** Structural settings.editor extensions (visual CSS options live on `baseEditorTheme` + CSS vars). */
const buildOptionExtensions = (o: EditorOptions): Extension => [
  o.lineNumbers ? [lineNumbers(), highlightActiveLineGutter()] : [],
  o.wordWrap ? EditorView.lineWrapping : [],
  o.highlightActiveLine ? highlightActiveLine() : [],
  o.scrollPastEnd ? scrollPastEnd() : [],
  // Above the default keymap, whose Backspace would otherwise leave the closing bracket.
  o.closeBrackets ? [closeBrackets(), Prec.high(keymap.of(closeBracketsKeymap))] : [],
  o.autocomplete
    ? [autocompletion(), Prec.highest(keymap.of([{ key: "Tab", run: acceptCompletion }]))]
    : [],
  EditorState.tabSize.of(o.tabSize),
  indentUnit.of(o.insertSpaces ? " ".repeat(o.tabSize) : "\t"),
  drawSelection({ cursorBlinkRate: o.cursorBlinkRate }),
];

const structuralOptionsKey = (o: EditorOptions): string =>
  `${o.lineNumbers ? 1 : 0}|${o.wordWrap ? 1 : 0}|${o.highlightActiveLine ? 1 : 0}|${o.scrollPastEnd ? 1 : 0}|${o.closeBrackets ? 1 : 0}|${o.autocomplete ? 1 : 0}|${o.tabSize}|${o.insertSpaces ? 1 : 0}|${o.cursorBlinkRate}`;

/** Reuse structural option extensions when only visual options (e.g. zoom, padding) changed. */
let lastOptions: { key: string; extension: Extension } | undefined;
const optionExtensions = (o: EditorOptions): Extension => {
  const key = structuralOptionsKey(o);
  if (lastOptions?.key !== key) lastOptions = { key, extension: buildOptionExtensions(o) };
  return lastOptions.extension;
};

const readOnly = EditorState.readOnly.of(true);
const editable = EditorState.readOnly.of(false);
const lockExtension = (locked: boolean) => (locked ? readOnly : editable);

/** Subtle pill highlight for `{{placeholder}}` tokens in Markdown and plaintext templates. */
const placeholderDecorator = new MatchDecorator({
  regexp: PLACEHOLDER_RE,
  decoration: Decoration.mark({ class: "cm-placeholder-token" }),
});
const placeholderHighlight = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;
    constructor(view: EditorView) {
      this.decorations = placeholderDecorator.createDeco(view);
    }
    update(update: ViewUpdate) {
      this.decorations = placeholderDecorator.updateDeco(update, this.decorations);
    }
  },
  { decorations: (plugin) => plugin.decorations },
);

/** Jump to and select the next (or previous) `{{placeholder}}` token in `view`. */
export const jumpToPlaceholder = (view: EditorView, forward = true): boolean => {
  const { from, to } = view.state.selection.main;
  const target = findAdjacentPlaceholder(view.state.doc.toString(), from, to, forward);
  if (!target) return false;
  view.dispatch({
    selection: { anchor: target.from, head: target.to },
    scrollIntoView: true,
    userEvent: "select",
  });
  return true;
};

/** Wrap the main selection in a fenced Markdown code block (or insert an empty one). */
export const wrapInCodeBlock = (view: EditorView): boolean => {
  const { state } = view;
  const { from, to, empty } = state.selection.main;
  const doc = state.doc;
  const before = from > 0 && doc.sliceString(from - 1, from) !== "\n" ? "\n" : "";
  const after = to < doc.length && doc.sliceString(to, to + 1) !== "\n" ? "\n" : "";
  if (empty) {
    const insert = `${before}\`\`\`\n\n\`\`\`${after}`;
    const cursor = from + before.length + 3;
    view.dispatch({
      changes: { from, to, insert },
      selection: { anchor: cursor },
      scrollIntoView: true,
      userEvent: "input",
    });
    return true;
  }
  const selected = doc.sliceString(from, to);
  const body = selected.endsWith("\n") ? selected : `${selected}\n`;
  const insert = `${before}\`\`\`\n${body}\`\`\`${after}`;
  const cursor = from + before.length + 3;
  view.dispatch({
    changes: { from, to, insert },
    selection: { anchor: cursor },
    scrollIntoView: true,
    userEvent: "input",
  });
  return true;
};

/** Pretty-print selected JSON (or the entire document when no text is selected). */
export const formatJsonInView = (
  view: EditorView,
  indent: string | number,
): { ok: true } | { ok: false; error: string } => {
  const { state } = view;
  const { from, to, empty } = state.selection.main;
  const raw = empty ? state.doc.toString() : state.doc.sliceString(from, to);
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    return {
      ok: false,
      error: `Format JSON: ${error instanceof Error ? error.message : String(error)}`,
    };
  }
  const formatted = `${JSON.stringify(parsed, null, indent)}${empty ? "\n" : ""}`;
  const rangeFrom = empty ? 0 : from;
  const rangeTo = empty ? state.doc.length : to;
  if (raw === formatted) return { ok: true };
  view.dispatch({
    changes: { from: rangeFrom, to: rangeTo, insert: formatted },
    annotations: isolateHistory.of("full"),
    userEvent: "input.format",
  });
  return { ok: true };
};

/**
 * A version number per document text, as Monaco's alternative version id:
 * every edit gets a new one, and undo or redo gets back the number the text
 * had at that point in the history, so "unsaved" clears when undoing to the
 * save. The number before each edit travels with it in the undo history.
 */
const restoreVersion = StateEffect.define<number>();
let lastVersion = 0;
export const versions = StateField.define<number>({
  create: () => ++lastVersion,
  update: (id, tr) => {
    if (!tr.docChanged) return id;
    // An undo of edits joined into one event carries each edit's number, newest
    // first: the last is the number from before the first edit.
    let restored: number | undefined;
    for (const effect of tr.effects) if (effect.is(restoreVersion)) restored = effect.value;
    return restored ?? ++lastVersion;
  },
});
/** With history(): what undo and redo restore the version to. */
export const versionHistory = invertedEffects.of((tr) =>
  tr.docChanged ? [restoreVersion.of(tr.startState.field(versions))] : [],
);

export type SketchHistory = { actions: string[]; position: number };
type SketchEdit = { doc: SketchDocument; action: string };
const sketchEdit = Annotation.define<SketchEdit>();
const sketchActions = StateField.define<string[]>({
  create: () => [],
  update(actions, tr) {
    if (
      !tr.docChanged ||
      tr.isUserEvent("undo") ||
      tr.isUserEvent("redo") ||
      tr.annotation(Transaction.addToHistory) === false
    )
      return actions;
    const edit = tr.annotation(sketchEdit);
    if (!edit && !actions.length) return actions;
    const position = undoDepth(tr.startState);
    const next = actions.slice(0, position);
    next[position] = edit?.action ?? "edit";
    return next.slice(-undoDepth(tr.state));
  },
});

function sketchHistory(state: EditorState): SketchHistory {
  const position = undoDepth(state);
  const labels = state.field(sketchActions);
  const actions = Array.from(
    { length: position + redoDepth(state) },
    (_, i) => labels[i] ?? "edit",
  );
  return { actions, position };
}

/** The common start and end of two texts: the one change that turns `from` into `to`. */
const diff = (from: string, to: string) => {
  const max = Math.min(from.length, to.length);
  let start = 0;
  while (start < max && from.charCodeAt(start) === to.charCodeAt(start)) start++;
  let end = 0;
  while (
    end < max - start &&
    from.charCodeAt(from.length - 1 - end) === to.charCodeAt(to.length - 1 - end)
  ) {
    end++;
  }
  return { from: start, to: from.length - end, insert: to.slice(start, to.length - end) };
};

export type EditorCommandDef = {
  id: string;
  label: string;
  keybinding: KeybindingId;
  /** Shown in the Command Palette when `keybinding` is unbound (e.g. Tab for indent). */
  fallbackShortcut?: string;
  scope?: string;
  preventDefault?: boolean;
  run: (view: EditorView) => boolean;
};

export const insertLineAbove: StateCommand = ({ state, dispatch }) => {
  if (state.readOnly) return false;
  const starts = state.selection.ranges.map((range) => state.doc.lineAt(range.head).from);
  const changes = state.changes(
    Array.from(new Set(starts), (from) => {
      const indent = /^[\t ]*/.exec(state.doc.lineAt(from).text)![0];
      return { from, insert: indent + state.lineBreak };
    }),
  );
  const selection = EditorSelection.create(
    starts.map((from) => EditorSelection.cursor(changes.mapPos(from, 1) - 1)),
    state.selection.mainIndex,
  );
  dispatch(state.update({ changes, selection, scrollIntoView: true, userEvent: "input" }));
  return true;
};

/** CodeMirror editing, search, selection, and folding actions exposed in the Command Palette and keybindings.json. */
export const EDITOR_COMMANDS: readonly EditorCommandDef[] = [
  {
    id: "cm:find",
    label: "editor: find & replace",
    keybinding: "edit.find",
    scope: "editor search-panel",
    run: openSearchPanel,
  },
  {
    id: "cm:find-next",
    label: "editor: find next",
    keybinding: "edit.findNext",
    scope: "editor search-panel",
    preventDefault: true,
    run: findNext,
  },
  {
    id: "cm:find-prev",
    label: "editor: find previous",
    keybinding: "edit.findPrev",
    scope: "editor search-panel",
    preventDefault: true,
    run: findPrevious,
  },
  {
    id: "cm:goto-line",
    label: "editor: go to line",
    keybinding: "edit.gotoLine",
    run: gotoLine,
  },
  {
    id: "cm:select-next",
    label: "editor: select next occurrence",
    keybinding: "edit.selectNext",
    preventDefault: true,
    run: selectNextOccurrence,
  },
  {
    id: "cm:select-matches",
    label: "editor: select all occurrences",
    keybinding: "edit.selectMatches",
    run: selectSelectionMatches,
  },
  {
    id: "cm:toggle-comment",
    label: "editor: toggle line comment",
    keybinding: "edit.toggleComment",
    run: toggleComment,
  },
  {
    id: "cm:toggle-block-comment",
    label: "editor: toggle block comment",
    keybinding: "edit.toggleBlockComment",
    run: toggleBlockComment,
  },
  { id: "cm:fold", label: "editor: fold region", keybinding: "edit.fold", run: foldCode },
  { id: "cm:unfold", label: "editor: unfold region", keybinding: "edit.unfold", run: unfoldCode },
  {
    id: "cm:toggle-fold",
    label: "editor: toggle fold",
    keybinding: "edit.toggleFold",
    run: toggleFold,
  },
  { id: "cm:fold-all", label: "editor: fold all", keybinding: "edit.foldAll", run: foldAll },
  {
    id: "cm:unfold-all",
    label: "editor: unfold all",
    keybinding: "edit.unfoldAll",
    run: unfoldAll,
  },
  {
    id: "cm:insert-line-above",
    label: "editor: insert line above",
    keybinding: "edit.insertLineAbove",
    run: insertLineAbove,
  },
  {
    id: "cm:move-line-up",
    label: "editor: move line up",
    keybinding: "edit.moveLineUp",
    run: moveLineUp,
  },
  {
    id: "cm:move-line-down",
    label: "editor: move line down",
    keybinding: "edit.moveLineDown",
    run: moveLineDown,
  },
  {
    id: "cm:copy-line-up",
    label: "editor: duplicate line up",
    keybinding: "edit.copyLineUp",
    run: copyLineUp,
  },
  {
    id: "cm:copy-line-down",
    label: "editor: duplicate line down",
    keybinding: "edit.copyLineDown",
    run: copyLineDown,
  },
  {
    id: "cm:delete-line",
    label: "editor: delete line",
    keybinding: "edit.deleteLine",
    run: deleteLine,
  },
  {
    id: "cm:indent",
    label: "editor: indent line",
    keybinding: "edit.indent",
    fallbackShortcut: "⇥",
    run: indentMore,
  },
  {
    id: "cm:outdent",
    label: "editor: outdent line",
    keybinding: "edit.outdent",
    fallbackShortcut: "⇧⇥",
    run: indentLess,
  },
  {
    id: "cm:matching-bracket",
    label: "editor: jump to matching bracket",
    keybinding: "edit.matchingBracket",
    run: cursorMatchingBracket,
  },
  {
    id: "cm:trim-whitespace",
    label: "editor: delete trailing whitespace",
    keybinding: "edit.trimWhitespace",
    run: deleteTrailingWhitespace,
  },
  {
    id: "cm:select-line",
    label: "editor: select line",
    keybinding: "edit.selectLine",
    run: selectLine,
  },
  {
    id: "cm:select-all",
    label: "editor: select all",
    keybinding: "edit.selectAll",
    run: selectAll,
  },
  {
    id: "cm:undo",
    label: "editor: undo",
    keybinding: "edit.undo",
    preventDefault: true,
    run: undo,
  },
  {
    id: "cm:redo",
    label: "editor: redo",
    keybinding: "edit.redo",
    preventDefault: true,
    run: redo,
  },
];

const EDITOR_COMMAND_MAP = new Map(EDITOR_COMMANDS.map((cmd) => [cmd.id, cmd.run]));
const MANAGED_CM_COMMANDS = new Set<unknown>(EDITOR_COMMANDS.map((cmd) => cmd.run));
const filterManagedKeymap = (bindings: readonly KeyBinding[]): KeyBinding[] =>
  bindings.filter((binding) => !MANAGED_CM_COMMANDS.has(binding.run));

export type ScratchEditor = {
  mountPreview: (
    parent: HTMLElement,
    full: boolean,
    mdx: boolean,
    actions: PreviewActions,
  ) => () => void;
  /** Show another file; one it showed before keeps its unsaved text and undo history. */
  open: (path: string, content: string, kind?: DocKind) => void;
  /** Re-key the currently open document after a rename, preserving text, undo history, and scroll. */
  rename: (oldPath: string, newPath: string) => void;
  /** New text for the shown file from elsewhere: one undoable edit, cursor and scroll kept. */
  replace: (content: string | SketchEdit) => void;
  sketchHistory: () => SketchHistory;
  /** The shown file's text, unsaved edits included. */
  text: () => string;
  /** Caret offset of the main selection head. */
  cursorOffset: () => number;
  /** Selected text of the main range, or "" when collapsed. */
  selectionText: () => string;
  /** Jump to and select the next/previous `{{placeholder}}` token. */
  jumpPlaceholder: (forward?: boolean) => boolean;
  /** Wrap selection (or insert at cursor) in a fenced code block. */
  wrapCodeBlock: () => void;
  /** Toggle inline Markdown formatting (`**`, `*`, `~~`) in Markdown/plaintext documents. */
  toggleInlineFormat: (marker: InlineFormatMarker) => boolean;
  /** Toggle Markdown task checkboxes (`- [ ]` / `- [x]`) on the current or selected lines. */
  toggleCheckbox: () => boolean;
  /** Pretty-print selected JSON or the whole document. */
  formatJson: () => { ok: true } | { ok: false; error: string };
  /** Sort selected lines (or entire document) ascending or descending. */
  sortLines: (direction?: "asc" | "desc") => boolean;
  /** Remove duplicate lines in selection (or entire document); returns count removed. */
  deduplicateLines: () => number;
  /** Start Vim `t`-style multi-char jump motion in `direction`. */
  startJump: (direction: JumpDirection) => void;
  /** Formatting preserves the mapped selection. A paste leaves the caret after the insert. */
  replaceSelection: (text: string, mode?: "format" | "paste") => void;
  /** Move cursor to a 1-based line number and scroll it into view. */
  gotoLine: (line: number) => void;
  /** Execute a registered CodeMirror command by id. */
  runCommand: (id: string) => boolean;
  focus: () => void;
  source: () => TextSource;
  /** Forget the other files' unsaved text and history, except these paths. */
  retain: (paths: Iterable<string>) => void;
  /** Drop cached editor states matching `match` (e.g. deleted task files/folders). */
  forget: (match: (path: string) => boolean) => void;
  setLocked: (locked: boolean) => void;
  dispose: () => void;
  /** Apply new settings.json editor options. */
  setOptions: (options: EditorOptions) => Promise<void>;
  /** Apply updated keybindings.json shortcuts. */
  setKeybindings: (keybindings: Keybindings) => void;
  /** Apply updated merged snips from gdrive, r2, and local snips.json. */
  setSnips: (snips: SnipsMap) => void;
  /** Switch the editor and app colours to another theme. */
  setTheme: (theme: ThemeId) => void;
  /** Re-attach the shown file to the language server (after it restarted). */
  refreshLanguageServer: () => void;
};

export type EditorEvents = {
  change: (path: string, source: TextSource, content: Text | SketchDocument) => void;
  save: () => void;
  selection?: (selected: string) => void;
  cursorLine?: (line: number) => void;
  formatError?: (message: string) => void;
  jumpStatus?: (status: JumpStatus | null) => void;
  openLink?: (url: string) => void;
  /** Language server support for a file (src/mainview/lsp.ts); none when absent. */
  /** `text`: the file's text, for a Markdown file's JS/TS fences. */
  languageServer?: (path: string, kind: DocKind | undefined, text: () => string) => Extension;
};

const redrawHoveredLink = StateEffect.define<null>();
const cmdLinkMark = Decoration.mark({ class: "cm-cmd-link" });
const MODIFIER_KEYS = new Set(["Meta", "Shift", "Alt", "Control"]);

const urlAtCoords = (
  view: EditorView,
  x: number,
  y: number,
): { url: string; from: number; to: number } | undefined => {
  const hit = view.posAndSideAtCoords({ x, y });
  if (!hit) return undefined;
  const charPos = hit.assoc < 0 ? hit.pos - 1 : hit.pos;
  if (charPos < 0 || charPos >= view.state.doc.length) return undefined;
  // posAndSideAtCoords clamps past line ends and above/below the document; verify glyph bounds.
  const left = view.coordsAtPos(charPos, 1);
  const right = view.coordsAtPos(charPos + 1, -1);
  if (!left || !right) return undefined;
  if (
    y < Math.min(left.top, right.top) ||
    y > Math.max(left.bottom, right.bottom) ||
    x < Math.min(left.left, right.left) ||
    x > Math.max(left.right, right.right)
  ) {
    return undefined;
  }
  const line = view.state.doc.lineAt(charPos);
  const match = findUrlAt(line.text, charPos - line.from);
  if (!match) return undefined;
  return { url: match.url, from: line.from + match.from, to: line.from + match.to };
};

/** Cmd+Hover underlines HTTP(S) URLs and Cmd+Click opens them in the default browser. */
const cmdLinkExtension = (onOpenLink?: (url: string) => void): Extension => {
  if (!onOpenLink) return [];
  return ViewPlugin.fromClass(
    class {
      lastMouse: { x: number; y: number } | null = null;
      range: { from: number; to: number } | null = null;
      deco: DecorationSet = Decoration.none;
      readonly view: EditorView;

      constructor(view: EditorView) {
        this.view = view;
        window.addEventListener("keydown", this.onModifierKey);
        window.addEventListener("keyup", this.onModifierKey);
        window.addEventListener("blur", this.onBlur);
      }

      update(update: ViewUpdate) {
        if (update.docChanged && this.range) {
          this.range = null;
          this.deco = Decoration.none;
        }
      }

      setRange(next: { from: number; to: number } | null) {
        if (
          (this.range?.from ?? -1) === (next?.from ?? -1) &&
          (this.range?.to ?? -1) === (next?.to ?? -1)
        ) {
          return;
        }
        const docLen = this.view.state.doc.length;
        if (!next || next.from < 0 || next.to > docLen || next.from >= next.to) {
          this.range = null;
          this.deco = Decoration.none;
        } else {
          this.range = next;
          this.deco = Decoration.set([cmdLinkMark.range(next.from, next.to)]);
        }
        // View-local decorations never leak into saved EditorStates; dispatch a no-op effect to repaint.
        this.view.dispatch({ effects: redrawHoveredLink.of(null) });
      }

      updateAt(x: number, y: number, metaOnly: boolean) {
        if (!metaOnly) {
          this.setRange(null);
          return;
        }
        const hit = urlAtCoords(this.view, x, y);
        this.setRange(hit ? { from: hit.from, to: hit.to } : null);
      }

      readonly onModifierKey = (e: KeyboardEvent) => {
        if (!MODIFIER_KEYS.has(e.key) || !this.view.dom.isConnected) return;
        const metaOnly = e.metaKey && !e.shiftKey && !e.altKey && !e.ctrlKey;
        if (!metaOnly || !this.lastMouse) {
          this.setRange(null);
          return;
        }
        this.updateAt(this.lastMouse.x, this.lastMouse.y, true);
      };

      readonly onBlur = () => {
        this.lastMouse = null;
        this.setRange(null);
      };

      destroy() {
        window.removeEventListener("keydown", this.onModifierKey);
        window.removeEventListener("keyup", this.onModifierKey);
        window.removeEventListener("blur", this.onBlur);
      }
    },
    {
      decorations: (plugin) => plugin.deco,
      eventHandlers: {
        mousemove(e) {
          this.lastMouse = { x: e.clientX, y: e.clientY };
          this.updateAt(e.clientX, e.clientY, e.metaKey && !e.shiftKey && !e.altKey && !e.ctrlKey);
        },
        mouseleave() {
          this.lastMouse = null;
          this.setRange(null);
        },
        mousedown(e) {
          if (!e.metaKey || e.button !== 0 || e.shiftKey || e.altKey || e.ctrlKey) return false;
          const hit = urlAtCoords(this.view, e.clientX, e.clientY);
          if (!hit) return false;
          e.preventDefault();
          e.stopPropagation();
          this.setRange(null);
          onOpenLink(hit.url);
          return true;
        },
      },
    },
  );
};

/** Toggle Markdown task checkboxes (`- [ ]` / `- [x]`) on the current or selected lines. */
export const toggleCheckboxInState: StateCommand = ({ state, dispatch }) => {
  if (state.readOnly) return false;
  const lineNumbers = new Set<number>();
  for (const range of state.selection.ranges) {
    const startLine = state.doc.lineAt(range.from).number;
    const endPos =
      range.to > range.from && state.doc.lineAt(range.to).from === range.to
        ? range.to - 1
        : range.to;
    const endLine = state.doc.lineAt(endPos).number;
    for (let n = startLine; n <= endLine; n++) lineNumbers.add(n);
  }
  const lines = [...lineNumbers]
    .sort((a, b) => a - b)
    .map((n) => {
      const line = state.doc.line(n);
      return { from: line.from, text: line.text };
    });
  const edits = computeToggleCheckboxEdits(lines);
  if (edits.length === 0) return false;
  const changes = withCheckboxParents(state, edits, [...lineNumbers]);
  const selection = EditorSelection.create(
    state.selection.ranges.map((r) =>
      EditorSelection.range(changes.mapPos(r.anchor, 1), changes.mapPos(r.head, 1)),
    ),
    state.selection.mainIndex,
  );
  dispatch(state.update({ changes, selection, scrollIntoView: true, userEvent: "input" }));
  return true;
};

/** Toggle inline Markdown formatting (`**`, `*`, `~~`) around selection(s) or word(s) under cursor. */
export const toggleInlineFormatInState =
  (marker: InlineFormatMarker): StateCommand =>
  ({ state, dispatch }) => {
    if (state.readOnly) return false;
    const doc = state.doc;
    let lastEditEnd = -1;
    const planned: Array<{
      range: (typeof state.selection.ranges)[number];
      changes: Array<{ from: number; to: number; insert: string }>;
      selectionFrom: number;
      selectionTo: number;
      skipped: boolean;
      prevEditEnd: number;
    }> = [];

    for (const range of state.selection.ranges) {
      const startLine = doc.lineAt(range.from);
      const endLine = doc.lineAt(range.to);
      const slice =
        startLine.number === endLine.number
          ? startLine.text
          : doc.sliceString(startLine.from, endLine.to);
      const res = computeInlineFormatRange(
        slice,
        startLine.from,
        range.from - startLine.from,
        range.to - startLine.from,
        marker,
      );
      const minFrom = Math.min(...res.changes.map((c) => c.from));
      const maxTo = Math.max(...res.changes.map((c) => c.to));
      if (minFrom < lastEditEnd) {
        planned.push({
          range,
          changes: [],
          selectionFrom: range.from,
          selectionTo: range.to,
          skipped: true,
          prevEditEnd: lastEditEnd,
        });
        continue;
      }
      lastEditEnd = maxTo;
      planned.push({
        range,
        changes: res.changes,
        selectionFrom: res.selectionFrom,
        selectionTo: res.selectionTo,
        skipped: false,
        prevEditEnd: maxTo,
      });
    }

    const changes = state.changes(planned.flatMap((entry) => entry.changes));
    let cumulativeDelta = 0;
    const nextRanges = planned.map((entry) => {
      const { range } = entry;
      if (entry.skipped) {
        if (range.empty) {
          const assoc = range.from === entry.prevEditEnd ? -1 : 1;
          return EditorSelection.cursor(changes.mapPos(range.from, assoc));
        }
        const from = changes.mapPos(range.from, 1);
        const to = changes.mapPos(range.to, -1);
        return range.anchor <= range.head
          ? EditorSelection.range(from, to)
          : EditorSelection.range(to, from);
      }
      const from = entry.selectionFrom + cumulativeDelta;
      const to = entry.selectionTo + cumulativeDelta;
      for (const c of entry.changes) cumulativeDelta += c.insert.length - (c.to - c.from);
      return range.anchor <= range.head
        ? EditorSelection.range(from, to)
        : EditorSelection.range(to, from);
    });

    const selection = EditorSelection.create(nextRanges, state.selection.mainIndex);
    dispatch(state.update({ changes, selection, scrollIntoView: true, userEvent: "input" }));
    return true;
  };

export type OptionBinding<V = EditorView> = {
  shortcut: Shortcut;
  run: (view: V) => boolean;
  preventDefault?: boolean;
};

/**
 * CodeMirror skips `event.code` fallback on macOS for Option-only letter/digit
 * bindings (`Opt+D` reports `event.key === "∂"`). Match explicitly configured
 * `Opt+<letter/digit>` editor bindings via `matchesShortcut` (`event.code`).
 */
export const runOptionKeyFallback = <V>(
  optBindings: readonly OptionBinding<V>[],
  event: Pick<KeyboardEvent, "metaKey" | "ctrlKey" | "altKey" | "shiftKey" | "key" | "code"> & {
    preventDefault: () => void;
  },
  view: V,
): boolean => {
  if (!event.altKey || event.metaKey || event.ctrlKey) return false;
  for (const binding of optBindings) {
    if (!matchesShortcut(binding.shortcut, event)) continue;
    if (binding.run(view) || binding.preventDefault) {
      event.preventDefault();
      return true;
    }
  }
  return false;
};

/**
 * Tab key handler: indents selected lines when any selection is non-empty,
 * otherwise inserts a tab or spaces aligned to the next tab stop at each cursor.
 */
export const insertTabAtCursor: StateCommand = ({ state, dispatch }) => {
  if (state.readOnly) return false;
  if (state.selection.ranges.some((r) => !r.empty)) return indentMore({ state, dispatch });
  const useTabs = state.facet(indentUnit) === "\t";
  dispatch(
    state.update(
      state.changeByRange((range) => {
        let insert: string;
        if (useTabs) {
          insert = "\t";
        } else {
          const line = state.doc.lineAt(range.from);
          const col = countColumn(line.text.slice(0, range.from - line.from), state.tabSize);
          insert = " ".repeat(state.tabSize - (col % state.tabSize));
        }
        return {
          changes: { from: range.from, to: range.to, insert },
          range: EditorSelection.cursor(range.from + insert.length),
        };
      }),
      { scrollIntoView: true, userEvent: "input" },
    ),
  );
  return true;
};

const tabKeyBinding: KeyBinding = {
  key: "Tab",
  run: insertTabAtCursor,
  shift: indentLess,
};

/**
 * Preload only the editor's active normal weight so CodeMirror measures monospace
 * cell width accurately without eagerly decoding italic/bold WOFF2 binaries into CoreText.
 */
const loadFonts = ({ fontFamily, fontSize, fontWeight }: EditorOptions) =>
  document.fonts.load(`${fontWeight} ${fontSize}px ${fontFamily}`).catch(() => {});

declare global {
  interface Window {
    /** For the app check (benchmark/check-native.ts): the view and the shown path. */
    panqeEditor?: { view: EditorView; path: () => string };
  }
}

/** Expand the main selection to full line bounds, or select the entire doc if collapsed. */
const targetLineRange = (state: EditorState): { from: number; to: number } => {
  const { from, to, empty } = state.selection.main;
  if (empty) return { from: 0, to: state.doc.length };
  const startLine = state.doc.lineAt(from);
  const endPos = to > from && state.doc.lineAt(to).from === to ? to - 1 : to;
  const endLine = state.doc.lineAt(endPos);
  return { from: startLine.from, to: endLine.to };
};

export const sortLinesInView = (view: EditorView, direction: "asc" | "desc" = "asc"): boolean => {
  const { from, to } = targetLineRange(view.state);
  const raw = view.state.doc.sliceString(from, to);
  const sorted = sortLinesText(raw, direction);
  if (sorted === raw) return false;
  view.dispatch({
    changes: { from, to, insert: sorted },
    annotations: isolateHistory.of("full"),
    userEvent: "input.sort",
  });
  return true;
};

export const deduplicateLinesInView = (view: EditorView): number => {
  const { from, to } = targetLineRange(view.state);
  const raw = view.state.doc.sliceString(from, to);
  const { text, removed } = deduplicateLinesText(raw);
  if (removed === 0 || text === raw) return 0;
  view.dispatch({
    changes: { from, to, insert: text },
    annotations: isolateHistory.of("full"),
    userEvent: "input.dedupe",
  });
  return removed;
};

export const createEditor = async (
  el: HTMLElement,
  doc: { path: string; content: string; kind?: DocKind },
  initialOptions: EditorOptions,
  initialTheme: ThemeId,
  initialKeybindings: Keybindings,
  on: EditorEvents,
  schemaRegistry: JsonSchemaRegistry = defaultJsonSchemaRegistry,
  initialSnips: SnipsMap = {},
  fetchTheme: (id: ThemeId) => Promise<VSCodeTheme> = loadThemeJson,
): Promise<ScratchEditor> => {
  let theme: ThemeId | undefined = initialTheme;
  let appliedTheme: ThemeId | undefined;
  let themeLoadSeq = 0;
  let options = initialOptions;
  let locked = false;
  let path = doc.path;
  let docKind = doc.kind;
  let currentSnips: SnipsMap = initialSnips;
  const [loadedTheme] = await Promise.all([
    resolveTheme(initialTheme, fetchTheme)
      .then((loaded) => {
        appliedTheme = initialTheme;
        return loaded;
      })
      .catch((): CompiledTheme => {
        theme = undefined;
        return { uiColors: {}, extension: [] };
      }),
    loadFonts(options),
  ]);
  let currentThemeExt: Extension = loadedTheme.extension;
  applyUiColors(loadedTheme.uiColors);

  const previewSlot = new Compartment();
  let splitView: EditorView | undefined;
  let closePreview: (() => void) | undefined;
  let previewWasActive = false;
  const activeView = () => (splitView && previewWasActive ? splitView : view);
  const themeSlot = new Compartment();
  const optionSlot = new Compartment();
  const lockSlot = new Compartment();
  const languageSlot = new Compartment();
  const schemaSlot = new Compartment();
  const placeholderSlot = new Compartment();
  const keymapSlot = new Compartment();
  const lspSlot = new Compartment();
  const lspExt = (filePath: string, kind: DocKind | undefined, text: () => string): Extension =>
    on.languageServer?.(filePath, kind, text) ?? [];

  const runFormatJson = () => {
    const result = formatJsonInView(view, options.insertSpaces ? options.tabSize : "\t");
    if (!result.ok) on.formatError?.(result.error);
    return result;
  };

  const isMarkdownOrPlain = () => {
    if (docKind && isConfigDocKind(docKind)) return false;
    const lang = languageForPath(path);
    return lang === "markdown" || lang === "plaintext";
  };
  const runToggleInline = (v: EditorView, marker: InlineFormatMarker) =>
    isMarkdownOrPlain() ? toggleInlineFormatInState(marker)(v) : false;
  const runToggleCheckbox = (v: EditorView) =>
    isMarkdownOrPlain() ? toggleCheckboxInState(v) : false;

  const buildKeymapExtension = (kb: Keybindings): Extension => {
    const bindings: KeyBinding[] = [];
    const optBindings: OptionBinding[] = [];
    const explicitKeys = new Set<string>();
    const addBinding = (
      raw: string,
      run: (view: EditorView) => boolean,
      extra?: { scope?: string; preventDefault?: boolean },
    ) => {
      const key = toCodeMirrorKey(raw);
      if (!key) return;
      explicitKeys.add(key);
      bindings.push({
        key,
        ...(extra?.scope && { scope: extra.scope }),
        ...(extra?.preventDefault && { preventDefault: true }),
        run,
      });
      try {
        const strokes = parseChord(raw);
        if (
          strokes.length === 1 &&
          strokes[0]!.alt &&
          !strokes[0]!.cmd &&
          !strokes[0]!.ctrl &&
          /^[a-z0-9]$/i.test(strokes[0]!.key)
        ) {
          optBindings.push({
            shortcut: strokes[0]!,
            run,
            preventDefault: extra?.preventDefault,
          });
        }
      } catch {
        // Invalid binding already skipped by toCodeMirrorKey.
      }
    };

    addBinding(
      kb["file.save"],
      () => {
        on.save();
        return true;
      },
      { scope: "editor search-panel" },
    );

    for (const cmd of EDITOR_COMMANDS) {
      addBinding(
        kb[cmd.keybinding],
        cmd.run === undo || cmd.run === redo ? () => cmd.run(view) : cmd.run,
        {
          scope: cmd.scope,
          preventDefault: cmd.preventDefault,
        },
      );
    }

    addBinding(kb["edit.nextPlaceholder"], (v) => jumpToPlaceholder(v, true));
    addBinding(kb["edit.prevPlaceholder"], (v) => jumpToPlaceholder(v, false));
    bindings.push(
      { key: "Alt-Tab", run: (v) => jumpToPlaceholder(v, true) },
      { key: "Alt-Shift-Tab", run: (v) => jumpToPlaceholder(v, false) },
    );

    addBinding(kb["edit.wrapCodeBlock"], wrapInCodeBlock);
    addBinding(kb["edit.toggleBold"], (v) => runToggleInline(v, "**"));
    addBinding(kb["edit.toggleItalic"], (v) => runToggleInline(v, "*"));
    addBinding(kb["edit.toggleStrikethrough"], (v) => runToggleInline(v, "~~"));
    addBinding(kb["edit.toggleCheckbox"], runToggleCheckbox);
    addBinding(kb["edit.jumpForward"], (v) => startJumpMotion(v, "forward", options.jumpMode));
    addBinding(kb["edit.jumpBackward"], (v) => startJumpMotion(v, "backward", options.jumpMode));
    addBinding(kb["edit.sortLines"], (v) => sortLinesInView(v, "asc"));
    addBinding(kb["edit.sortLinesDesc"], (v) => sortLinesInView(v, "desc"));
    addBinding(kb["edit.deduplicateLines"], (v) => deduplicateLinesInView(v) > 0);

    // Allow releasing Cmd on the second stroke for Cmd+K chords (e.g. "Cmd+K Cmd+L" also accepts "Cmd+K L").
    const relaxedBindings: KeyBinding[] = [];
    for (const binding of bindings) {
      const match = binding.key?.match(/^Mod-k Mod-([a-z0-9])$/);
      if (!match) continue;
      const relaxed = `Mod-k ${match[1]}`;
      if (!explicitKeys.has(relaxed)) {
        explicitKeys.add(relaxed);
        relaxedBindings.push({ ...binding, key: relaxed });
      }
    }
    bindings.push(...relaxedBindings);

    return Prec.highest([
      ...(optBindings.length
        ? [
            EditorView.domEventHandlers({
              keydown: (event, view) => runOptionKeyFallback(optBindings, event, view),
            }),
          ]
        : []),
      keymap.of(bindings),
    ]);
  };

  let currentKeybindings = initialKeybindings;
  let currentKeymapExt = buildKeymapExtension(initialKeybindings);

  let lastCursorLine = -1;
  const emitSelection = (state: EditorState) => {
    if (on.selection) {
      const { from, to, empty } = state.selection.main;
      on.selection(empty ? "" : state.doc.sliceString(from, to));
    }
    if (on.cursorLine) {
      const line = state.doc.lineAt(state.selection.main.head).number;
      if (line !== lastCursorLine) {
        lastCursorLine = line;
        on.cursorLine(line);
      }
    }
  };

  const base: Extension = [
    baseEditorTheme,
    cmdLinkExtension(on.openLink),
    jumpMotion(() => options.jumpMode, on.jumpStatus),
    highlightSpecialChars(),
    dropCursor(),
    EditorState.allowMultipleSelections.of(true),
    indentOnInput(),
    bracketMatching(),
    codeFolding(),
    foldGutter({
      openText: "▾",
      closedText: "▸",
    }),
    rectangularSelection(),
    crosshairCursor(),
    highlightSelectionMatches(),
    search({ top: true }),
    snipsExtension({
      getSnips: () => currentSnips,
      getPath: () => path,
    }),
    keymap.of([
      ...filterManagedKeymap(defaultKeymap),
      ...filterManagedKeymap(searchKeymap),
      ...filterManagedKeymap(historyKeymap).map((binding) => ({
        ...binding,
        run: () => binding.run!(view),
      })),
      tabKeyBinding,
    ]),
  ];

  const modelExtensions = [
    history(),
    versions,
    versionHistory,
    sketchActions,
    EditorView.domEventHandlers({
      focus() {
        previewWasActive = false;
      },
    }),
    EditorView.updateListener.of((update) => {
      if (update.docChanged) {
        const edit = update.transactions.at(-1)?.annotation(sketchEdit);
        on.change(path, source(), edit?.doc ?? update.state.doc);
      }
      if (update.selectionSet || update.docChanged) emitSelection(update.state);
    }),
  ];

  const placeholderExt = (lang: ReturnType<typeof languageForPath>): Extension =>
    lang === "markdown" || lang === "plaintext" ? placeholderHighlight : [];

  const schemaExt = (
    filePath: string,
    lang: ReturnType<typeof languageForPath>,
    kind?: DocKind,
  ): Extension => (lang === "json" ? jsonSchemaExtension(filePath, kind, schemaRegistry) : []);

  /** The extensions for a file's state, from the current settings. */
  const extensionsFor = (filePath: string, kind: DocKind | undefined, text: string): Extension => {
    const lang = languageForPath(filePath);
    return [
      base,
      modelExtensions,
      previewSlot.of([]),
      keymapSlot.of(currentKeymapExt),
      languageSlot.of(support(lang)),
      schemaSlot.of(schemaExt(filePath, lang, kind)),
      placeholderSlot.of(placeholderExt(lang)),
      themeSlot.of(currentThemeExt),
      optionSlot.of(optionExtensions(options)),
      lockSlot.of(lockExtension(locked)),
      lspSlot.of(lspExt(filePath, kind, () => text)),
    ];
  };

  /** Files shown before, with their text and history; the shown one's state is the view's. */
  const states = new Map<string, EditorState>();
  const sources = new Map<string, { ref: { path: string }; source: TextSource }>();
  const stateOf = (filePath: string) => {
    const state = filePath === path ? view.state : states.get(filePath);
    if (!state) throw new Error(`${filePath} isn't open in the editor`);
    return state;
  };
  const sourceFor = (filePath: string): TextSource => {
    let found = sources.get(filePath);
    if (!found) {
      const ref = { path: filePath };
      found = {
        ref,
        source: {
          text: () => stateOf(ref.path).doc.toString(),
          version: () => stateOf(ref.path).field(versions),
        },
      };
      sources.set(filePath, found);
    }
    return found.source;
  };
  const source = () => sourceFor(path);

  const view: EditorView = new EditorView({
    parent: el,
    state: EditorState.create({
      doc: doc.content,
      extensions: extensionsFor(doc.path, doc.kind, doc.content),
    }),
  });
  applyEditorStyle(view.dom, options);
  // Only the app check's build has it (electrobun.config.ts defines this).
  if (process.env.PANQE_CHECK_HOOK === "1") window.panqeEditor = { view, path: () => path };
  void document.fonts.ready.then(() => view.requestMeasure());

  /** A stored state brought up to the current settings, before it is shown. */
  const withSettings = (state: EditorState, filePath: string, kind?: DocKind) => {
    const effects = (
      [
        [keymapSlot, currentKeymapExt],
        [themeSlot, currentThemeExt],
        [optionSlot, optionExtensions(options)],
        [lockSlot, lockExtension(locked)],
        [lspSlot, lspExt(filePath, kind, () => state.doc.toString())],
      ] as const
    )
      .filter(([slot, extension]) => slot.get(state) !== extension)
      .map(([slot, extension]) => slot.reconfigure(extension));
    return effects.length ? state.update({ effects }).state : state;
  };
  /** Where each stored file was scrolled to. */
  const scrolls = new Map<string, StateEffect<unknown>>();

  const open = (nextPath: string, content: string, nextKind?: DocKind) => {
    if (nextPath === path && view.state.doc.toString() === content) {
      if (nextKind !== docKind) {
        docKind = nextKind;
        const lang = languageForPath(nextPath);
        if (lang === "json") {
          view.dispatch({ effects: schemaSlot.reconfigure(schemaExt(nextPath, lang, nextKind)) });
        }
      }
      return;
    }
    closePreview?.();
    states.set(path, view.state);
    scrolls.set(path, view.scrollSnapshot());
    let state = states.get(nextPath);
    let scroll = scrolls.get(nextPath);
    if (state && state.doc.toString() !== content) {
      // Different text to show (the file changed on disk): start that file over.
      state = undefined;
      scroll = undefined;
      sources.delete(nextPath);
    }
    states.delete(nextPath);
    scrolls.delete(nextPath);
    path = nextPath;
    docKind = nextKind;
    view.setState(
      state
        ? withSettings(state, nextPath, nextKind)
        : EditorState.create({
            doc: content,
            extensions: extensionsFor(nextPath, nextKind, content),
          }),
    );
    // setState keeps the scroller where the previous file had it.
    view.dispatch({ effects: scroll ?? EditorView.scrollIntoView(0, { y: "start" }) });
    lastCursorLine = -1;
    emitSelection(view.state);
  };

  const replace = (value: string | SketchEdit) => {
    const content = typeof value === "string" ? value : writeSketch(value.doc);
    const current = view.state.doc.toString();
    if (current === content) return;
    const changes = view.state.changes(diff(current, content));
    // A transaction's own effects aren't mapped through its changes.
    const scroll = view.scrollSnapshot().map(changes);
    view.dispatch({
      changes,
      annotations:
        typeof value === "string"
          ? isolateHistory.of("full")
          : [isolateHistory.of("full"), sketchEdit.of(value)],
      userEvent: "input.replace",
      effects: scroll ? [scroll] : [],
    });
  };

  const rename = (oldPath: string, newPath: string) => {
    if (oldPath === newPath) return;
    const savedSource = sources.get(oldPath);
    if (savedSource) {
      savedSource.ref.path = newPath;
      sources.delete(oldPath);
      sources.set(newPath, savedSource);
    }
    if (path === oldPath) {
      path = newPath;
      const oldLang = languageForPath(oldPath);
      const newLang = languageForPath(newPath);
      const effects: StateEffect<unknown>[] = [];
      if (oldLang !== newLang) {
        effects.push(
          languageSlot.reconfigure(support(newLang)),
          placeholderSlot.reconfigure(placeholderExt(newLang)),
        );
      }
      if (oldLang === "json" || newLang === "json") {
        effects.push(schemaSlot.reconfigure(schemaExt(newPath, newLang, docKind)));
      }
      // The language server knows files by path.
      effects.push(lspSlot.reconfigure(lspExt(newPath, docKind, () => view.state.doc.toString())));
      view.dispatch({ effects });
      return;
    }
    const savedState = states.get(oldPath);
    if (savedState) {
      states.delete(oldPath);
      states.set(newPath, savedState);
    }
    const savedScroll = scrolls.get(oldPath);
    if (savedScroll) {
      scrolls.delete(oldPath);
      scrolls.set(newPath, savedScroll);
    }
  };

  const mountPreview: ScratchEditor["mountPreview"] = (parent, full, mdx, actions) => {
    closePreview?.();
    const decorations = liveMarkdown(actions, mdx);
    if (full) {
      parent.append(view.dom);
      view.dispatch({ effects: previewSlot.reconfigure(decorations) });
      view.focus();
    } else {
      // Only the primary editor owns document history, save notifications and LSP.
      // Keep local effects (search panels, hover, scroll) in the pane that issued them.
      const fromSplit = Annotation.define<boolean>();
      const pane = new EditorView({
        parent,
        doc: view.state.doc,
        selection: view.state.selection,
        extensions: [
          base,
          support("markdown"),
          placeholderHighlight,
          decorations,
          keymapSlot.of(currentKeymapExt),
          optionSlot.of(optionExtensions(options)),
          lockSlot.of(lockExtension(locked)),
          themeSlot.of(currentThemeExt),
          EditorView.domEventHandlers({
            focus() {
              previewWasActive = true;
            },
            beforeinput(e) {
              if (e.inputType !== "historyUndo" && e.inputType !== "historyRedo") return false;
              e.preventDefault();
              return (e.inputType === "historyUndo" ? undo : redo)(view);
            },
          }),
        ],
        dispatchTransactions(transactions, pane) {
          pane.update(transactions);
          for (const tr of transactions) {
            if (!tr.docChanged && !tr.selection) continue;
            const annotations: Annotation<unknown>[] = [fromSplit.of(true)];
            const isolate = tr.annotation(isolateHistory);
            if (isolate) annotations.push(isolateHistory.of(isolate));
            if (tr.annotation(Transaction.addToHistory) === false)
              annotations.push(Transaction.addToHistory.of(false));
            view.dispatch({
              changes: tr.changes,
              selection: tr.selection,
              filter: false,
              userEvent: tr.annotation(Transaction.userEvent),
              annotations,
            });
          }
        },
      });
      const syncSplit = EditorView.updateListener.of((update) => {
        for (const tr of update.transactions) {
          if (tr.annotation(fromSplit)) continue;
          const effects = [];
          if (tr.reconfigured) {
            for (const slot of [themeSlot, keymapSlot, optionSlot, lockSlot]) {
              const extension = slot.get(tr.state);
              if (extension && extension !== slot.get(pane.state))
                effects.push(slot.reconfigure(extension));
            }
          }
          if (tr.docChanged || tr.selection || effects.length) {
            pane.update([
              pane.state.update({
                changes: tr.changes,
                selection: tr.selection,
                effects,
                filter: false,
                scrollIntoView: tr.scrollIntoView && previewWasActive,
              }),
            ]);
          }
        }
      });
      splitView = pane;
      view.dispatch({ effects: previewSlot.reconfigure(syncSplit) });
      applyEditorStyle(splitView.dom, options);
      previewWasActive = true;
      splitView.focus();
    }
    const pane = splitView ?? view;
    pane.dispatch({ effects: EditorView.scrollIntoView(pane.state.selection.main.head) });
    const close = () => {
      if (closePreview !== close) return;
      closePreview = undefined;
      previewWasActive = false;
      view.dispatch({ effects: previewSlot.reconfigure([]) });
      if (full) {
        el.append(view.dom);
      } else {
        splitView?.destroy();
        splitView = undefined;
      }
      view.requestMeasure();
      view.focus();
    };
    closePreview = close;
    return close;
  };

  view.focus();
  emitSelection(view.state);

  return {
    mountPreview,
    sketchHistory: () => sketchHistory(view.state),
    open,
    rename,
    replace,
    text: () => view.state.doc.toString(),
    cursorOffset: () => view.state.selection.main.head,
    selectionText: () => {
      const { from, to, empty } = view.state.selection.main;
      return empty ? "" : view.state.doc.sliceString(from, to);
    },
    jumpPlaceholder: (forward = true) => jumpToPlaceholder(view, forward),
    wrapCodeBlock: () => void wrapInCodeBlock(view),
    toggleInlineFormat: (marker) => runToggleInline(view, marker),
    toggleCheckbox: () => runToggleCheckbox(view),
    formatJson: runFormatJson,
    sortLines: (direction = "asc") => sortLinesInView(view, direction),
    deduplicateLines: () => deduplicateLinesInView(view),
    startJump: (direction) => {
      activeView().focus();
      emitSelection(view.state);
      startJumpMotion(activeView(), direction, options.jumpMode);
    },
    replaceSelection: (text, mode = "format") => {
      const { from, to } = view.state.selection.main;
      if (view.state.doc.sliceString(from, to) === text) return;
      view.dispatch({
        changes: { from, to, insert: text },
        selection: mode === "paste" ? { anchor: from + text.length } : undefined,
        annotations: isolateHistory.of("full"),
        userEvent: "input." + mode,
      });
    },
    gotoLine: (lineNumber) => {
      const target = activeView();
      const clamped = Math.max(1, Math.min(view.state.doc.lines, lineNumber));
      const line = view.state.doc.line(clamped);
      target.dispatch({
        selection: { anchor: line.from },
        effects: EditorView.scrollIntoView(line.from, { y: "center" }),
        userEvent: "select",
      });
      target.focus();
      emitSelection(view.state);
    },
    runCommand: (id) => {
      const cmd = EDITOR_COMMAND_MAP.get(id);
      if (!cmd) return false;
      const target = cmd === undo || cmd === redo ? view : activeView();
      activeView().focus();
      emitSelection(view.state);
      return cmd(target);
    },
    focus: () => activeView().focus(),
    source,
    retain: (paths) => {
      const keep = new Set(paths);
      for (const name of states.keys()) {
        if (!keep.has(name)) {
          states.delete(name);
          scrolls.delete(name);
          sources.delete(name);
        }
      }
    },
    forget: (match) => {
      for (const name of states.keys()) {
        if (match(name)) {
          states.delete(name);
          scrolls.delete(name);
          sources.delete(name);
        }
      }
    },
    setLocked: (value) => {
      if (value === locked) return;
      locked = value;
      view.dispatch({ effects: lockSlot.reconfigure(lockExtension(locked)) });
    },
    setOptions: async (next) => {
      const fontChanged =
        options.fontFamily !== next.fontFamily ||
        options.fontSize !== next.fontSize ||
        options.fontWeight !== next.fontWeight;
      options = next;
      if (fontChanged) await loadFonts(next);
      if (options !== next || !view.dom.isConnected) return;
      applyEditorStyle(view.dom, next);
      if (splitView) {
        applyEditorStyle(splitView.dom, next);
        splitView.requestMeasure();
      }
      const extension = optionExtensions(next);
      if (optionSlot.get(view.state) !== extension) {
        view.dispatch({ effects: optionSlot.reconfigure(extension) });
      } else {
        view.requestMeasure();
      }
    },
    setKeybindings: (next) => {
      // Each open RPC returns a fresh object, usually with identical shortcuts.
      if (KEYBINDING_IDS.every((id) => next[id] === currentKeybindings[id])) return;
      currentKeybindings = next;
      currentKeymapExt = buildKeymapExtension(next);
      view.dispatch({ effects: keymapSlot.reconfigure(currentKeymapExt) });
    },
    setSnips: (next) => {
      currentSnips = next;
    },
    setTheme: (next) => {
      if (next === theme) return;
      theme = next;
      const seq = ++themeLoadSeq;
      const cached = themeCache.get(next);
      if (cached) {
        appliedTheme = next;
        currentThemeExt = cached.extension;
        applyUiColors(cached.uiColors);
        if (view.dom.isConnected) {
          view.dispatch({ effects: themeSlot.reconfigure(cached.extension) });
        }
        return;
      }
      void resolveTheme(next, fetchTheme)
        .then((loaded) => {
          if (seq !== themeLoadSeq || !view.dom.isConnected) return;
          appliedTheme = next;
          currentThemeExt = loaded.extension;
          applyUiColors(loaded.uiColors);
          view.dispatch({ effects: themeSlot.reconfigure(loaded.extension) });
        })
        .catch(() => {
          if (seq === themeLoadSeq) theme = appliedTheme;
        });
    },
    refreshLanguageServer: () => {
      view.dispatch({
        effects: lspSlot.reconfigure(lspExt(path, docKind, () => view.state.doc.toString())),
      });
    },
    dispose: () => {
      closePreview?.();
      view.destroy();
      states.clear();
      scrolls.clear();
      sources.clear();
      if (window.panqeEditor?.view === view) delete window.panqeEditor;
    },
  };
};
