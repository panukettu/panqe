import { autocompletion, closeBrackets, closeBracketsKeymap } from "@codemirror/autocomplete";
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
  indentWithTab,
  invertedEffects,
  isolateHistory,
  moveLineDown,
  moveLineUp,
  redo,
  selectAll,
  selectLine,
  toggleBlockComment,
  toggleComment,
  undo,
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
  Compartment,
  EditorState,
  Prec,
  StateEffect,
  StateField,
  type Extension,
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
import { defaultJsonSchemaRegistry, type JsonSchemaRegistry } from "../shared/json-schema";
import type { JumpDirection } from "../shared/jump";
import type { KeybindingId } from "../shared/keybindings";
import { languageForPath } from "../shared/languages";
import { deduplicateLinesText, sortLinesText } from "../shared/lines";
import { toCodeMirrorKey } from "../shared/shortcut";
import { findAdjacentPlaceholder, PLACEHOLDER_RE } from "../shared/templates";
import type { DocKind, EditorOptions, Keybindings, SnipsMap, ThemeId } from "../shared/types";
import { jsonSchemaExtension } from "./json-schema";
import { jumpMotion, startJumpMotion, type JumpStatus } from "./jump-motion";
import { jsonLanguage, shellLanguage, support } from "./languages";
import type { TextSource } from "./saver";
import { snipsExtension } from "./snips";
import { THEMES } from "./themes";
import { codemirrorTheme } from "./themes/codemirror";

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

/** A colour the theme doesn't set falls back to the :root value in index.css. */
const applyUiColors = (colors: Record<string, string>) => {
  const { style } = document.documentElement;
  for (const [cssVar, key] of Object.entries(uiColors)) {
    const value = colors[key];
    if (value) style.setProperty(cssVar, value);
    else style.removeProperty(cssVar);
  }
};

/** Each theme's extensions, built on first use. */
const themeCache = new Map<ThemeId, Extension>();
const themeExtension = (id: ThemeId): Extension => {
  let found = themeCache.get(id);
  if (!found) {
    const { chrome, styles } = codemirrorTheme(THEMES[id], {
      json: jsonLanguage,
      shell: shellLanguage,
    });
    found = [chrome, ...styles.map((style) => syntaxHighlighting(style))];
    themeCache.set(id, found);
  }
  return found;
};

const px = (value: number) => `${value}px`;

/**
 * The .cm-cursor rules for settings.editor.cursorStyle. CodeMirror draws its
 * cursor as a left border on an element with the glyph's height and no width;
 * underline and block give it one character's width instead (exact for the
 * monospace font, not for tabs or wide characters).
 */
const cursorShape = (o: EditorOptions): Record<string, string> => {
  const width = `calc(1ch + ${px(o.letterSpacing)})`;
  if (o.cursorStyle === "underline") {
    return {
      borderLeftWidth: "0",
      width,
      borderBottom: `${px(o.cursorWidth)} solid var(--panqe-cursor)`,
    };
  }
  if (o.cursorStyle === "block") {
    return {
      borderLeftWidth: "0",
      width,
      // Translucent, so the character under it stays readable.
      backgroundColor: "color-mix(in srgb, var(--panqe-cursor) 55%, transparent)",
    };
  }
  return {};
};

/** settings.editor as extensions. */
const buildOptionExtensions = (o: EditorOptions): Extension => [
  o.lineNumbers ? [lineNumbers(), highlightActiveLineGutter()] : [],
  o.wordWrap ? EditorView.lineWrapping : [],
  o.highlightActiveLine ? highlightActiveLine() : [],
  o.scrollPastEnd ? scrollPastEnd() : [],
  // Above the default keymap, whose Backspace would otherwise leave the closing bracket.
  o.closeBrackets ? [closeBrackets(), Prec.high(keymap.of(closeBracketsKeymap))] : [],
  o.autocomplete ? autocompletion() : [],
  EditorState.tabSize.of(o.tabSize),
  indentUnit.of(o.insertSpaces ? " ".repeat(o.tabSize) : "\t"),
  drawSelection({ cursorBlinkRate: o.cursorBlinkRate }),
  EditorView.theme({
    "&": { height: "100%" },
    "&.cm-focused": { outline: "none" },
    ".cm-scroller": {
      fontFamily: o.fontFamily,
      fontSize: px(o.fontSize),
      fontWeight: String(o.fontWeight),
      "--panqe-font-weight": String(o.fontWeight),
      lineHeight: px(o.lineHeight),
      letterSpacing: px(o.letterSpacing),
      fontVariantLigatures: o.fontLigatures ? "normal" : "none",
      fontFeatureSettings: o.fontLigatures ? "normal" : '"calt" 0, "liga" 0',
      "-webkit-font-smoothing": o.fontSmoothing,
    },
    ".cm-content": { padding: `${px(o.padding.top)} 0 ${px(o.padding.bottom)}` },
    ".cm-line": { padding: "0 6px" },
    ".cm-gutters": { paddingTop: "0" },
    ".cm-lineNumbers .cm-gutterElement": { minWidth: "2ch", padding: "0 2px 0 8px" },
    ".cm-cursor, .cm-dropCursor": { borderLeftWidth: px(o.cursorWidth) },
    // One rule: a second ".cm-cursor" key in this object would replace the first.
    ".cm-cursor": {
      ...cursorShape(o),
      // The cursor element is moved, not redrawn, so a transition makes it glide.
      ...(o.smoothCaret && { transition: "left 80ms ease-out, top 80ms ease-out" }),
    },
    ".cm-scroller::-webkit-scrollbar": o.scrollbarSize
      ? { width: px(o.scrollbarSize), height: px(o.scrollbarSize), background: "transparent" }
      : { display: "none" },
    ".cm-scroller::-webkit-scrollbar-thumb": { borderRadius: px(o.scrollbarSize / 2) },
    ".cm-scroller::-webkit-scrollbar-corner": { background: "transparent" },
  }),
];

/**
 * The extensions for the last options seen. EditorView.theme makes a new
 * style module, whose CSS is never removed, and new plugins each call: equal
 * options (settings.json saved without editor changes) reuse the previous ones.
 */
let lastOptions: { key: string; extension: Extension } | undefined;
const optionExtensions = (o: EditorOptions): Extension => {
  const key = JSON.stringify(o);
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
  /** Show another file; one it showed before keeps its unsaved text and undo history. */
  open: (path: string, content: string, kind?: DocKind) => void;
  /** Re-key the currently open document after a rename, preserving text, undo history, and scroll. */
  rename: (oldPath: string, newPath: string) => void;
  /** New text for the shown file from elsewhere: one undoable edit, cursor and scroll kept. */
  replace: (content: string) => void;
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
  /** Pretty-print selected JSON or the whole document. */
  formatJson: () => { ok: true } | { ok: false; error: string };
  /** Sort selected lines (or entire document) ascending or descending. */
  sortLines: (direction?: "asc" | "desc") => boolean;
  /** Remove duplicate lines in selection (or entire document); returns count removed. */
  deduplicateLines: () => number;
  /** Start Vim `t`-style multi-char jump motion in `direction`. */
  startJump: (direction: JumpDirection) => void;
  /** Replace the current selection range with `text` as a single undoable format edit. */
  replaceSelection: (text: string) => void;
  /** Move cursor to a 1-based line number and scroll it into view. */
  gotoLine: (line: number) => void;
  /** Execute a registered CodeMirror command by id. */
  runCommand: (id: string) => boolean;
  focus: () => void;
  source: () => TextSource;
  /** Forget the other files' unsaved text and history, except these paths. */
  retain: (paths: Iterable<string>) => void;
  /** Drop cached editor states matching `match` (e.g. deleted todo files/folders). */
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
};

export type EditorEvents = {
  change: (path: string, source: TextSource) => void;
  save: () => void;
  selection?: (selected: string) => void;
  formatError?: (message: string) => void;
  jumpStatus?: (status: JumpStatus | null) => void;
};

/** The faces the editor draws with, at the set weight and bold; failures are ignored. */
const loadFonts = ({ fontFamily, fontSize, fontWeight }: EditorOptions) => {
  const weights = new Set([fontWeight, 700]);
  return Promise.allSettled(
    ["", "italic "].flatMap((style) =>
      [...weights].map((weight) =>
        document.fonts.load(`${style}${weight} ${fontSize}px ${fontFamily}`),
      ),
    ),
  );
};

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
): Promise<ScratchEditor> => {
  let theme = initialTheme;
  let options = initialOptions;
  let locked = false;
  let path = doc.path;
  let docKind = doc.kind;
  let currentSnips: SnipsMap = initialSnips;
  applyUiColors(THEMES[theme].colors ?? {});
  await loadFonts(options);

  const themeSlot = new Compartment();
  const optionSlot = new Compartment();
  const lockSlot = new Compartment();
  const languageSlot = new Compartment();
  const schemaSlot = new Compartment();
  const placeholderSlot = new Compartment();
  const keymapSlot = new Compartment();

  const runFormatJson = () => {
    const result = formatJsonInView(view, options.insertSpaces ? options.tabSize : "\t");
    if (!result.ok) on.formatError?.(result.error);
    return result;
  };

  const buildKeymapExtension = (kb: Keybindings): Extension => {
    const bindings: KeyBinding[] = [];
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
      addBinding(kb[cmd.keybinding], cmd.run, {
        scope: cmd.scope,
        preventDefault: cmd.preventDefault,
      });
    }

    addBinding(kb["edit.nextPlaceholder"], (v) => jumpToPlaceholder(v, true));
    addBinding(kb["edit.prevPlaceholder"], (v) => jumpToPlaceholder(v, false));
    bindings.push(
      { key: "Alt-Tab", run: (v) => jumpToPlaceholder(v, true) },
      { key: "Alt-Shift-Tab", run: (v) => jumpToPlaceholder(v, false) },
    );

    addBinding(kb["edit.wrapCodeBlock"], wrapInCodeBlock);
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

    return Prec.highest(keymap.of(bindings));
  };

  let currentKeymapExt = buildKeymapExtension(initialKeybindings);

  const emitSelection = (state: EditorState) => {
    if (!on.selection) return;
    const { from, to, empty } = state.selection.main;
    on.selection(empty ? "" : state.doc.sliceString(from, to));
  };

  const base: Extension = [
    jumpMotion(() => options.jumpMode, on.jumpStatus),
    history(),
    versions,
    versionHistory,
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
      ...filterManagedKeymap(historyKeymap),
      indentWithTab,
    ]),
    EditorView.updateListener.of((update) => {
      if (update.docChanged) on.change(path, source());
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
  const extensionsFor = (filePath: string, kind?: DocKind): Extension => {
    const lang = languageForPath(filePath);
    return [
      base,
      keymapSlot.of(currentKeymapExt),
      languageSlot.of(support(lang)),
      schemaSlot.of(schemaExt(filePath, lang, kind)),
      placeholderSlot.of(placeholderExt(lang)),
      themeSlot.of(themeExtension(theme)),
      optionSlot.of(optionExtensions(options)),
      lockSlot.of(lockExtension(locked)),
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

  const view = new EditorView({
    parent: el,
    state: EditorState.create({ doc: doc.content, extensions: extensionsFor(doc.path, doc.kind) }),
  });
  // Only the app check's build has it (electrobun.config.ts defines this).
  if (process.env.PANQE_CHECK_HOOK === "1") window.panqeEditor = { view, path: () => path };
  void document.fonts.ready.then(() => view.requestMeasure());

  /** A stored state brought up to the current settings, before it is shown. */
  const withSettings = (state: EditorState) => {
    const effects = (
      [
        [keymapSlot, currentKeymapExt],
        [themeSlot, themeExtension(theme)],
        [optionSlot, optionExtensions(options)],
        [lockSlot, lockExtension(locked)],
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
        ? withSettings(state)
        : EditorState.create({ doc: content, extensions: extensionsFor(nextPath, nextKind) }),
    );
    // setState keeps the scroller where the previous file had it.
    view.dispatch({ effects: scroll ?? EditorView.scrollIntoView(0, { y: "start" }) });
    emitSelection(view.state);
  };

  const replace = (content: string) => {
    const current = view.state.doc.toString();
    if (current === content) return;
    const changes = view.state.changes(diff(current, content));
    // A transaction's own effects aren't mapped through its changes.
    const scroll = view.scrollSnapshot().map(changes);
    view.dispatch({
      changes,
      annotations: isolateHistory.of("full"),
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
      if (effects.length) view.dispatch({ effects });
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

  view.focus();

  return {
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
    formatJson: runFormatJson,
    sortLines: (direction = "asc") => sortLinesInView(view, direction),
    deduplicateLines: () => deduplicateLinesInView(view),
    startJump: (direction) => {
      view.focus();
      startJumpMotion(view, direction, options.jumpMode);
    },
    replaceSelection: (text) => {
      const { from, to } = view.state.selection.main;
      if (view.state.doc.sliceString(from, to) === text) return;
      view.dispatch({
        changes: { from, to, insert: text },
        annotations: isolateHistory.of("full"),
        userEvent: "input.format",
      });
    },
    gotoLine: (lineNumber) => {
      const clamped = Math.max(1, Math.min(view.state.doc.lines, lineNumber));
      const line = view.state.doc.line(clamped);
      view.dispatch({
        selection: { anchor: line.from },
        effects: EditorView.scrollIntoView(line.from, { y: "center" }),
        userEvent: "select",
      });
      view.focus();
    },
    runCommand: (id) => {
      const cmd = EDITOR_COMMAND_MAP.get(id);
      if (!cmd) return false;
      view.focus();
      return cmd(view);
    },
    focus: () => view.focus(),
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
      options = next;
      await loadFonts(next);
      if (options !== next || !view.dom.isConnected) return;
      const extension = optionExtensions(next);
      if (optionSlot.get(view.state) === extension) return;
      view.dispatch({ effects: optionSlot.reconfigure(extension) });
    },
    setKeybindings: (next) => {
      currentKeymapExt = buildKeymapExtension(next);
      view.dispatch({ effects: keymapSlot.reconfigure(currentKeymapExt) });
    },
    setSnips: (next) => {
      currentSnips = next;
    },
    setTheme: (next) => {
      if (next === theme) return;
      theme = next;
      applyUiColors(THEMES[next].colors ?? {});
      view.dispatch({ effects: themeSlot.reconfigure(themeExtension(next)) });
    },
    dispose: () => {
      view.destroy();
      states.clear();
      scrolls.clear();
      sources.clear();
      if (window.panqeEditor?.view === view) delete window.panqeEditor;
    },
  };
};
