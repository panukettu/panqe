import { syntaxTree } from "@codemirror/language";
import { type EditorState, type Range, StateEffect, StateField } from "@codemirror/state";
import {
  Decoration,
  type DecorationSet,
  EditorView,
  ViewPlugin,
  type ViewUpdate,
  WidgetType,
} from "@codemirror/view";
import { parseExpression } from "../shared/dynamic-markdown";
import { findRunnableFences } from "../shared/fences";
import { PLACEHOLDER_RE } from "../shared/templates";
import type { BlockState, DynamicPreview, NamedBlock } from "../shared/types";
import { renderBlockValue, toDOM } from "./block-render";
import { mayChangeFences } from "./fence-changes";

/** The preview side of dynamic Markdown: results in place of `{{…}}`, hidden and collapsed blocks. */

const refresh = StateEffect.define<null>();
const setFocused = StateEffect.define<boolean>();

const findBlocks = (state: EditorState): NamedBlock[] =>
  findRunnableFences(state.doc.toString()).flatMap(({ block, from, to, code, startLine }) => {
    if (!block) return [];
    const bodyFrom = startLine <= state.doc.lines ? state.doc.line(startLine).from : to;
    return [{ ...block, from, to, bodyFrom, bodyTo: bodyFrom + code.length }];
  });

type Blocks = { list: NamedBlock[]; focused: boolean };

const blocksField = StateField.define<Blocks>({
  create: (state) => ({ list: findBlocks(state), focused: true }),
  update(value, tr) {
    let { list, focused } = value;
    if (tr.docChanged) {
      list = mayChangeFences(tr.startState.doc, tr.state.doc, tr.changes)
        ? findBlocks(tr.state)
        : list.map((block) => ({
            ...block,
            from: tr.changes.mapPos(block.from, 1),
            to: tr.changes.mapPos(block.to, -1),
            bodyFrom: tr.changes.mapPos(block.bodyFrom, -1),
            bodyTo: tr.changes.mapPos(block.bodyTo, 1),
          }));
    }
    let refreshed = false;
    for (const effect of tr.effects) {
      if (effect.is(setFocused)) focused = effect.value;
      if (effect.is(refresh)) refreshed = true;
    }
    return list === value.list && focused === value.focused && !refreshed
      ? value
      : { list, focused };
  },
});

/** The cursor at a block's edge doesn't open it: a document may start with one. */
const isConcealed = (state: EditorState, block: NamedBlock, focused: boolean) =>
  (block.hidden || block.collapsed) &&
  !(
    focused &&
    state.selection.ranges.some((range) => range.from < block.to && range.to > block.from)
  );

/** Whether the fence at `pos` is replaced as a whole, so nothing else may decorate it. */
export const inConcealedBlock = (state: EditorState, pos: number) => {
  const blocks = state.field(blocksField, false);
  return !!blocks?.list.some(
    (block) => pos >= block.from && pos <= block.to && isConcealed(state, block, blocks.focused),
  );
};

const isStale = (state: EditorState, block: NamedBlock, result: BlockState) =>
  result.code !== state.sliceDoc(block.bodyFrom, block.bodyTo);

const statusText = (result: BlockState | undefined, stale: boolean) => {
  if (!result) return "not run";
  if (result.status === "running") return "running…";
  if (result.status === "stopped") return "stopped";
  if (result.status === "error") return result.error ?? "failed";
  return `${stale ? "changed since run" : "ready"} · ${result.ms} ms`;
};

class Status extends WidgetType {
  constructor(
    readonly text: string,
    readonly status: string,
  ) {
    super();
  }
  override eq(other: Status) {
    return this.text === other.text && this.status === other.status;
  }
  toDOM() {
    const span = document.createElement("span");
    span.className = "md-block-status";
    span.dataset["status"] = this.status;
    span.textContent = this.text;
    span.title = this.text;
    return span;
  }
}

class CollapsedBlock extends WidgetType {
  constructor(
    readonly name: string,
    readonly status: Status,
    readonly preview: DynamicPreview,
  ) {
    super();
  }
  override eq(other: CollapsedBlock) {
    return (
      this.name === other.name && this.status.eq(other.status) && this.preview === other.preview
    );
  }
  toDOM(view: EditorView) {
    const row = document.createElement("div");
    row.className = "md-block-collapsed";
    const button = (label: string, title: string, className: string, onClick: () => void) => {
      const node = document.createElement("button");
      node.type = "button";
      node.className = className;
      node.textContent = label;
      node.setAttribute("aria-label", title);
      node.onmousedown = (e) => e.preventDefault();
      node.onclick = onClick;
      return node;
    };
    const expand = () => {
      const block = view.state
        .field(blocksField, false)
        ?.list.find(({ name }) => name === this.name);
      if (!block) return;
      view.dispatch({ selection: { anchor: Math.min(block.bodyFrom, block.to - 1) } });
      view.focus();
    };
    row.append(
      button(`▸ #${this.name}`, `show code block ${this.name}`, "md-block-expand", expand),
      this.status.toDOM(),
      button("▶ run", `run code block ${this.name}`, "output-button md-run-button", () =>
        this.preview.run(this.name),
      ),
    );
    return row;
  }
}

class Value extends WidgetType {
  constructor(
    readonly source: string,
    readonly result: BlockState,
    readonly stale: boolean,
    readonly preview: DynamicPreview,
  ) {
    super();
  }
  override eq(other: Value) {
    return (
      this.source === other.source && this.result === other.result && this.stale === other.stale
    );
  }
  toDOM(view: EditorView) {
    const expression = parseExpression(this.source)!;
    const span = document.createElement("span");
    const { status, value, error } = this.result;
    span.className = expression.renderer === "plain" ? "md-value" : "md-value md-value-block";
    span.dataset["status"] = this.stale ? "stale" : status;
    if (status === "error") {
      span.className = "md-value md-value-error";
      span.textContent = `#${expression.name}: ${error}`;
    } else if (value === undefined) span.textContent = `${expression.name}…`;
    else span.append(toDOM(renderBlockValue(expression, value), this.preview.openLink));
    span.title = `{{${this.source}}}${this.stale ? " · code changed since run" : ""}`;
    for (const img of span.querySelectorAll("img")) img.onload = () => view.requestMeasure();
    return span;
  }
  // A click on a plain value edits its line, like the rest of the preview. Larger ones stay
  // selectable and scrollable.
  override ignoreEvent() {
    return parseExpression(this.source)?.renderer !== "plain";
  }
}

const inCode = (state: EditorState, pos: number) => {
  let node: ReturnType<typeof syntaxTree>["topNode"] | null = syntaxTree(state).resolve(pos, 1);
  while (node && !/^(FencedCode|CodeBlock|InlineCode)$/.test(node.name)) node = node.parent;
  return !!node;
};

/** `{{…}}` tokens naming a block that has run. Others stay template placeholders. */
export const valueDecorations = (
  state: EditorState,
  viewport: { from: number; to: number },
  focused: boolean,
  preview: DynamicPreview,
): DecorationSet => {
  const blocks = state.field(blocksField, false)?.list ?? [];
  const ranges: Range<Decoration>[] = [];
  if (!blocks.length) return Decoration.none;
  const editing = (pos: number) => {
    const line = state.doc.lineAt(pos);
    return focused && state.selection.ranges.some((r) => r.from <= line.to && r.to >= line.from);
  };
  for (const match of state.sliceDoc(viewport.from, viewport.to).matchAll(PLACEHOLDER_RE)) {
    const from = viewport.from + match.index;
    const source = match[0].slice(2, -2).trim();
    const name = parseExpression(source)?.name;
    const block = blocks.find((candidate) => candidate.name === name);
    const result = block && preview.get(block.name);
    if (!result || (result.status === "stopped" && result.value === undefined)) continue;
    if (editing(from) || inCode(state, from)) continue;
    const widget = new Value(source, result, isStale(state, block, result), preview);
    ranges.push(Decoration.replace({ widget }).range(from, from + match[0].length));
  }
  for (const block of blocks) {
    if (block.from < viewport.from || block.from > viewport.to) continue;
    if (inConcealedBlock(state, block.from)) continue;
    const result = preview.get(block.name);
    const text = statusText(result, !!result && isStale(state, block, result));
    ranges.push(
      Decoration.widget({ widget: new Status(text, result?.status ?? "idle"), side: 1 }).range(
        state.doc.lineAt(block.from).to,
      ),
    );
  }
  return Decoration.set(ranges, true);
};

export const concealedDecorations = (state: EditorState, preview: DynamicPreview) => {
  const { list, focused } = state.field(blocksField);
  return Decoration.set(
    list
      .filter((block) => block.to > block.from && isConcealed(state, block, focused))
      .map((block) => {
        const result = preview.get(block.name);
        const text = statusText(result, !!result && isStale(state, block, result));
        const status = new Status(text, result?.status ?? "idle");
        // Replacing line breaks takes a block decoration, which only state (not a plugin) may provide.
        return Decoration.replace({
          block: true,
          ...(!block.hidden && { widget: new CollapsedBlock(block.name, status, preview) }),
        }).range(block.from, block.to);
      }),
  );
};

export const dynamicMarkdown = (preview: DynamicPreview) => [
  blocksField,
  EditorView.focusChangeEffect.of((_state, focusing) => setFocused.of(focusing)),
  EditorView.decorations.compute([blocksField, "selection"], (state) =>
    concealedDecorations(state, preview),
  ),
  ViewPlugin.fromClass(
    class {
      decorations: DecorationSet;
      unsubscribe: () => void;
      constructor(view: EditorView) {
        this.decorations = valueDecorations(view.state, view.viewport, view.hasFocus, preview);
        this.unsubscribe = preview.subscribe(() => view.dispatch({ effects: refresh.of(null) }));
      }
      update(u: ViewUpdate) {
        if (
          u.docChanged ||
          u.selectionSet ||
          u.focusChanged ||
          u.viewportChanged ||
          u.startState.field(blocksField, false) !== u.state.field(blocksField, false) ||
          syntaxTree(u.startState) !== syntaxTree(u.state)
        )
          this.decorations = valueDecorations(u.state, u.view.viewport, u.view.hasFocus, preview);
      }
      destroy() {
        this.unsubscribe();
      }
    },
    { decorations: (plugin) => plugin.decorations },
  ),
];
