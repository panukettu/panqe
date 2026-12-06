import {
  acceptCompletion,
  clearSnippet,
  hasNextSnippetField,
  hasPrevSnippetField,
  nextSnippetField,
  prevSnippetField,
  snippet,
  snippetKeymap,
  startCompletion,
  type Completion,
  type CompletionContext,
  type CompletionResult,
} from "@codemirror/autocomplete";
import { EditorState, StateEffect, StateField, type Extension } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";
import { languageForPath } from "../shared/languages";
import {
  compileVscodeSnippet,
  markdownFenceScopeAt,
  snipsForContext,
  type SnipEntry,
  type SnipsMap,
} from "../shared/snips";

type ActiveChoices = {
  choicesByField: Map<number, string[]>;
  field: number;
};

const setSnippetChoices = StateEffect.define<ActiveChoices | null>();
const stepSnippetChoices = StateEffect.define<number>();

const activeChoicesField = StateField.define<ActiveChoices | null>({
  create: () => null,
  update(value, tr) {
    let next = value;
    let stepped = false;
    for (const effect of tr.effects) {
      if (effect.is(setSnippetChoices)) {
        next = effect.value;
        stepped = true;
      } else if (effect.is(stepSnippetChoices) && next) {
        const target = next.field + effect.value;
        next = target >= 0 ? { choicesByField: next.choicesByField, field: target } : null;
        stepped = true;
      }
    }
    if (
      next &&
      !stepped &&
      tr.selection &&
      !hasNextSnippetField(tr.state) &&
      !hasPrevSnippetField(tr.state)
    ) {
      return null;
    }
    return next;
  },
});

const choiceAwareKeymap = snippetKeymap.of([
  {
    key: "Tab",
    run: (view) => {
      if (acceptCompletion(view)) return true;
      if (!nextSnippetField(view)) return false;
      const before = view.state.field(activeChoicesField, false);
      if (before) {
        const nextField = before.field + 1;
        const stillActive = hasNextSnippetField(view.state) || hasPrevSnippetField(view.state);
        view.dispatch({
          effects: stillActive ? stepSnippetChoices.of(1) : setSnippetChoices.of(null),
        });
        if (stillActive && before.choicesByField.has(nextField)) {
          queueMicrotask(() => startCompletion(view));
        }
      }
      return true;
    },
  },
  {
    key: "Shift-Tab",
    run: (view) => {
      if (!prevSnippetField(view)) return false;
      const before = view.state.field(activeChoicesField, false);
      if (before) {
        const prevField = before.field - 1;
        view.dispatch({ effects: stepSnippetChoices.of(-1) });
        if (prevField >= 0 && before.choicesByField.has(prevField)) {
          queueMicrotask(() => startCompletion(view));
        }
      }
      return true;
    },
  },
  {
    key: "Escape",
    run: (view) => {
      const hadChoices = !!view.state.field(activeChoicesField, false);
      const cleared = clearSnippet(view);
      if (hadChoices) view.dispatch({ effects: setSnippetChoices.of(null) });
      return cleared || hadChoices;
    },
  },
]);

const formatPreview = (text: string): string => {
  const lines = text.split(/\r\n?|\n/);
  if (lines.length <= 12) return text;
  return `${lines.slice(0, 12).join("\n")}\n…`;
};

const renderSnipInfo = (snip: SnipEntry): Node => {
  const wrap = document.createElement("div");
  wrap.className = "cm-snip-info";
  if (snip.info) {
    const desc = document.createElement("div");
    desc.className = "cm-snip-desc";
    desc.textContent = snip.info;
    wrap.appendChild(desc);
  }
  const pre = document.createElement("pre");
  pre.className = "cm-snip-preview";
  pre.textContent = formatPreview(snip.text);
  wrap.appendChild(pre);
  return wrap;
};

const currentWordAt = (state: EditorState, pos: number): string => {
  const line = state.doc.lineAt(pos);
  const rel = pos - line.from;
  let start = rel;
  let end = rel;
  while (start > 0 && /[\w$]/.test(line.text[start - 1]!)) start--;
  while (end < line.text.length && /[\w$]/.test(line.text[end]!)) end++;
  return line.text.slice(start, end);
};

export type SnipsExtensionOptions = {
  getSnips: () => SnipsMap;
  getPath: () => string;
  getClipboard?: () => string | undefined;
};

/**
 * CodeMirror extension providing VS Code-style snippet completions from merged `snips.json`
 * files (`gdrive` -> `r2` -> `local`), scoped globally (`*`), by file extension/language,
 * and inside Markdown fenced code blocks.
 */
export const snipsExtension = ({
  getSnips,
  getPath,
  getClipboard,
}: SnipsExtensionOptions): Extension => {
  const source = (context: CompletionContext): CompletionResult | null => {
    // 1. If currently positioned on an active choice tabstop (${1|a,b,c|}), offer its choices.
    const activeChoices = context.state.field(activeChoicesField, false);
    const fieldChoices = activeChoices?.choicesByField.get(activeChoices.field);
    if (fieldChoices && fieldChoices.length > 0) {
      const sel = context.state.selection.main;
      return {
        from: sel.from,
        to: sel.to,
        options: fieldChoices.map((choice, idx) => ({
          label: choice,
          type: "enum",
          boost: 100 - idx,
        })),
        filter: false,
      };
    }

    const snips = getSnips();
    if (Object.keys(snips).length === 0) return null;

    const word = context.matchBefore(/[^\s()[\]{},;:"'`]+/);
    if (!word && !context.explicit) return null;

    const path = getPath();
    const lang = languageForPath(path);
    const fenceScope =
      lang === "markdown"
        ? markdownFenceScopeAt(context.state.doc.toString(), context.pos)
        : undefined;
    const matched = snipsForContext(snips, path, fenceScope);
    if (matched.length === 0) return null;

    const from = word ? word.from : context.pos;
    const to = word ? word.to : context.pos;

    const options: Completion[] = matched.map(({ prefix, snip }) => ({
      label: prefix,
      type: "snippet",
      detail: snip.info ?? (snip.scopes.includes("*") ? "snip" : snip.scopes.join(", ")),
      info: () => renderSnipInfo(snip),
      boost: 10,
      apply: (view: EditorView, completion: Completion, applyFrom: number, applyTo: number) => {
        const line = view.state.doc.lineAt(applyFrom);
        const mainSel = view.state.selection.main;
        const selectedText = mainSel.empty
          ? ""
          : view.state.doc.sliceString(mainSel.from, mainSel.to);
        const compiled = compileVscodeSnippet(snip.text, {
          path,
          lineNumber: line.number,
          currentLine: line.text,
          currentWord: currentWordAt(view.state, applyFrom),
          selectedText,
          clipboard: getClipboard?.(),
          language: lang,
        });
        const applySnippet = snippet(compiled.cmTemplate);
        applySnippet(view, completion, applyFrom, applyTo);
        if (compiled.choicesByField.size > 0) {
          view.dispatch({
            effects: setSnippetChoices.of({
              choicesByField: compiled.choicesByField,
              field: 0,
            }),
          });
          if (compiled.choicesByField.has(0)) {
            queueMicrotask(() => startCompletion(view));
          }
        } else if (view.state.field(activeChoicesField, false)) {
          view.dispatch({ effects: setSnippetChoices.of(null) });
        }
      },
    }));

    return {
      from,
      to,
      options,
      validFor: /^[^\s()[\]{},;:"'`]*$/,
    };
  };

  return [
    activeChoicesField,
    choiceAwareKeymap,
    EditorState.languageData.of(() => [{ autocomplete: source }]),
  ];
};
