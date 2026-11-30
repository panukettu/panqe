import { Prec, StateEffect, StateField, type Extension } from "@codemirror/state";
import { Decoration, type DecorationSet, EditorView } from "@codemirror/view";
import { findJumpMatches, type JumpDirection, type JumpMatch } from "../shared/jump";
import type { JumpMode } from "../shared/types";

export type JumpStatus = {
  direction: JumpDirection;
  mode: JumpMode;
  scope: "viewport" | "full";
  query: string;
  count: number;
  activeIndex: number;
};

type JumpState = {
  direction: JumpDirection;
  mode: JumpMode;
  scope: "viewport" | "full";
  query: string;
  matches: JumpMatch[];
  activeIndex: number;
};

const setJump = StateEffect.define<JumpState | null>();

const matchMark = Decoration.mark({ class: "cm-jump-match" });
const primaryMark = Decoration.mark({ class: "cm-jump-match cm-jump-match-primary" });

const buildDecorations = (state: JumpState | null): DecorationSet => {
  if (!state || state.matches.length === 0) return Decoration.none;
  const primary = state.matches[state.activeIndex];
  const sorted = [...state.matches].sort((a, b) => a.from - b.from || a.to - b.to);
  return Decoration.set(
    sorted.map((match) =>
      (match === primary ? primaryMark : matchMark).range(match.from, match.to),
    ),
    true,
  );
};

const jumpField = StateField.define<JumpState | null>({
  create: () => null,
  update: (value, tr) => {
    for (const effect of tr.effects) {
      if (effect.is(setJump)) return effect.value;
    }
    if (value && tr.docChanged) return null;
    return value;
  },
  provide: (field) => EditorView.decorations.from(field, buildDecorations),
});

const visibleRange = (view: EditorView): { start: number; end: number } => {
  const ranges = view.visibleRanges;
  if (!ranges.length) return { start: 0, end: view.state.doc.length };
  return { start: ranges[0]!.from, end: ranges.at(-1)!.to };
};

const jumpToMatch = (view: EditorView, match: JumpMatch, extendSelection = false) => {
  const anchor = extendSelection ? view.state.selection.main.anchor : match.from;
  view.dispatch({
    selection: { anchor, head: match.from },
    effects: [setJump.of(null), EditorView.scrollIntoView(match.from, { y: "center" })],
    userEvent: "select",
  });
};

/** Start (or switch direction of) the Vim `t`-style multi-char jump motion. */
export const startJumpMotion = (
  view: EditorView,
  direction: JumpDirection,
  mode: JumpMode = "auto",
): boolean => {
  view.dispatch({
    effects: setJump.of({
      direction,
      mode,
      scope: mode === "full" ? "full" : "viewport",
      query: "",
      matches: [],
      activeIndex: 0,
    }),
  });
  return true;
};

/** Cancel an active jump motion if one is open. */
export const cancelJumpMotion = (view: EditorView): boolean => {
  if (!view.state.field(jumpField, false)) return false;
  view.dispatch({ effects: setJump.of(null) });
  return true;
};

/**
 * CodeMirror extension implementing a multi-char Vim `t`-style motion:
 * type characters until only a single match remains (according to `editor.jumpMode`),
 * and the cursor jumps immediately to the start of that match.
 */
export const jumpMotion = (
  getMode: () => JumpMode,
  onStatus?: (status: JumpStatus | null) => void,
): Extension => [
  jumpField,
  EditorView.updateListener.of((update) => {
    if (!onStatus) return;
    const prev = update.startState.field(jumpField);
    const next = update.state.field(jumpField);
    if (prev === next) return;
    if (!next) {
      onStatus(null);
      return;
    }
    onStatus({
      direction: next.direction,
      mode: next.mode,
      scope: next.scope,
      query: next.query,
      count: next.matches.length,
      activeIndex: next.activeIndex,
    });
  }),
  Prec.highest(
    EditorView.domEventHandlers({
      keydown: (event, view) => {
        const state = view.state.field(jumpField, false);
        if (!state) return false;

        if (event.key === "Escape") {
          event.preventDefault();
          event.stopPropagation();
          view.dispatch({ effects: setJump.of(null) });
          return true;
        }

        if (event.key === "Enter") {
          event.preventDefault();
          event.stopPropagation();
          const target = state.matches[state.activeIndex];
          if (target) jumpToMatch(view, target, event.shiftKey);
          else view.dispatch({ effects: setJump.of(null) });
          return true;
        }

        if (event.key === "Tab" && state.matches.length > 0) {
          event.preventDefault();
          event.stopPropagation();
          const len = state.matches.length;
          const nextIndex = (state.activeIndex + (event.shiftKey ? -1 : 1) + len) % len;
          const nextMatch = state.matches[nextIndex]!;
          view.dispatch({
            effects: [
              setJump.of({ ...state, activeIndex: nextIndex }),
              EditorView.scrollIntoView(nextMatch.from, { y: "center" }),
            ],
          });
          return true;
        }

        if (event.key === "Backspace") {
          event.preventDefault();
          event.stopPropagation();
          if (!state.query) {
            view.dispatch({ effects: setJump.of(null) });
            return true;
          }
          const nextQuery = state.query.slice(0, -1);
          const mode = getMode();
          const { start, end } = visibleRange(view);
          const { matches, scope } = findJumpMatches(
            view.state.doc.toString(),
            view.state.selection.main.head,
            start,
            end,
            nextQuery,
            state.direction,
            mode,
          );
          view.dispatch({
            effects: setJump.of({
              ...state,
              mode,
              scope,
              query: nextQuery,
              matches,
              activeIndex: 0,
            }),
          });
          return true;
        }

        // Ignore pure modifier keys so pressing Shift to type an uppercase char doesn't cancel.
        if (
          event.key === "Shift" ||
          event.key === "Control" ||
          event.key === "Alt" ||
          event.key === "Meta"
        ) {
          return false;
        }

        // Cmd/Ctrl shortcuts (or non-printable Alt combos) exit jump mode and let the shortcut run.
        // Printable Option-typed characters on non-US macOS layouts (e.g. [, ], {, }, @, ~) stay in jump mode.
        if (event.metaKey || event.ctrlKey || (event.altKey && event.key.length !== 1)) {
          view.dispatch({ effects: setJump.of(null) });
          return false;
        }

        if (event.key.length === 1) {
          event.preventDefault();
          event.stopPropagation();
          const nextQuery = state.query + event.key;
          const mode = getMode();
          const { start, end } = visibleRange(view);
          const { matches, scope } = findJumpMatches(
            view.state.doc.toString(),
            view.state.selection.main.head,
            start,
            end,
            nextQuery,
            state.direction,
            mode,
          );
          // Auto-jump to the start of the match as soon as only one candidate remains!
          if (matches.length === 1) {
            jumpToMatch(view, matches[0]!);
            return true;
          }
          view.dispatch({
            effects: setJump.of({
              ...state,
              mode,
              scope,
              query: nextQuery,
              matches,
              activeIndex: 0,
            }),
          });
          return true;
        }

        // Arrow keys or other navigation keys cancel jump mode cleanly.
        view.dispatch({ effects: setJump.of(null) });
        return false;
      },
      mousedown: (_event, view) => {
        if (view.state.field(jumpField, false)) {
          view.dispatch({ effects: setJump.of(null) });
        }
        return false;
      },
      blur: (_event, view) => {
        if (view.state.field(jumpField, false)) {
          view.dispatch({ effects: setJump.of(null) });
        }
        return false;
      },
    }),
  ),
];
