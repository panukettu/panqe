import { pastedName } from "../shared/pasted-image";
import { syntaxTree } from "@codemirror/language";
import {
  ChangeSet,
  type ChangeSpec,
  type EditorState,
  type Range,
  type Text,
} from "@codemirror/state";
import {
  Decoration,
  EditorView,
  ViewPlugin,
  WidgetType,
  placeholder,
  type ViewUpdate,
} from "@codemirror/view";
import { fenceExtension } from "../shared/fences";
import { parseBlockInfo } from "../shared/dynamic-markdown";
import { checkboxParentChanges } from "../shared/tasks";
import type { DynamicPreview } from "../shared/types";
import { dynamicMarkdown, inConcealedBlock } from "./dynamic-markdown";

export type PreviewActions = {
  loadImage?: (name: string) => Promise<string>;
  openLink: (url: string) => void;
  copyCode: (code: string) => void;
  runCode: (code: string, ext: string, lang: string) => void;
  /** Named blocks and their `{{…}}` results (docs/dynamic-markdown.md). */
  dynamic?: DynamicPreview;
};

/** A `URL` node under these is a link's or image's target, not a bare URL. */
const NOT_BARE_URL = new Set(["Link", "Autolink", "Image"]);

export const externalMarkdownUrl = (url: string) => /^https?:\/\//i.test(url);

export function checkboxChange(doc: Text, from: number) {
  const marker = doc.sliceString(from, from + 3);
  if (!/^\[[ xX]\]$/.test(marker)) return undefined;
  return { from: from + 1, to: from + 2, insert: marker === "[ ]" ? "x" : " " };
}

/** `edits` to checkboxes on `lines` (1-based), plus the parent checkboxes that follow them. */
export function withCheckboxParents(
  state: EditorState,
  edits: ChangeSpec,
  lines: readonly number[],
): ChangeSet {
  const toggled = state.changes(edits);
  const next = toggled.apply(state.doc);
  const parents = checkboxParentChanges(next.toString(), lines).map((flip) => {
    const at = next.line(flip.line).from + flip.mark;
    return { from: at, to: at + 1, insert: flip.done ? "x" : " " };
  });
  return toggled.compose(ChangeSet.of(parents, next.length));
}

class Checkbox extends WidgetType {
  constructor(
    readonly from: number,
    readonly checked: boolean,
  ) {
    super();
  }
  eq(other: Checkbox) {
    return this.from === other.from && this.checked === other.checked;
  }
  toDOM(view: EditorView) {
    const input = document.createElement("input");
    input.type = "checkbox";
    input.className = "md-checkbox";
    input.checked = this.checked;
    input.setAttribute("aria-label", "Toggle Markdown checkbox");
    input.onmousedown = (e) => e.preventDefault();
    input.onclick = (e) => {
      const changes = checkboxChange(view.state.doc, this.from);
      if (view.state.readOnly || !changes) {
        e.preventDefault();
        return;
      }
      const line = view.state.doc.lineAt(this.from).number;
      view.dispatch({
        changes: withCheckboxParents(view.state, changes, [line]),
        userEvent: "input",
      });
    };
    return input;
  }
}

class Bullet extends WidgetType {
  toDOM() {
    const span = document.createElement("span");
    span.textContent = "•";
    return span;
  }
  ignoreEvent() {
    return false;
  }
}
const bullet = new Bullet();

class ImageWidget extends WidgetType {
  constructor(
    readonly url: string,
    readonly alt: string,
    readonly load?: PreviewActions["loadImage"],
  ) {
    super();
  }
  eq(other: ImageWidget) {
    return this.url === other.url && this.alt === other.alt;
  }
  toDOM(view: EditorView) {
    const image = document.createElement("img");
    image.className = "md-image";
    image.alt = this.alt;
    image.onload = () => {
      if (image.isConnected) view.requestMeasure();
    };
    if (this.load && pastedName.test(this.url)) {
      void this.load(this.url)
        .then((url) => {
          image.src = url;
        })
        .catch(() => {
          image.alt = "Missing image: " + this.url;
        });
    } else image.src = this.url;
    return image;
  }
  ignoreEvent() {
    return false;
  }
}

/** Resolve on click so edits to the body never leave a stale copy or run target. */
export function fenceAt(state: EditorState, from: number) {
  const fence = syntaxTree(state).resolve(from, 1).parent;
  if (fence?.name !== "FencedCode" || fence.from !== from) return undefined;
  const info = fence.getChild("CodeInfo");
  const tag = info ? state.sliceDoc(info.from, info.to) : "";
  const language = fenceExtension(tag);
  const name = language && parseBlockInfo(tag)?.name;
  // CodeText excludes the Markdown prefixes inside lists and quotes.
  const code = fence
    .getChildren("CodeText")
    .map((node) => state.sliceDoc(node.from, node.to))
    .join("");
  return { code, language, ...(name && { name }) };
}

class FenceActions extends WidgetType {
  constructor(
    readonly from: number,
    readonly runnable: boolean,
    readonly actions: PreviewActions,
  ) {
    super();
  }
  eq(other: FenceActions) {
    return (
      this.from === other.from && this.runnable === other.runnable && this.actions === other.actions
    );
  }
  toDOM(view: EditorView) {
    const tools = document.createElement("span");
    tools.className = "md-code-actions";
    const add = (action: "copy" | "run", label: string) => {
      const button = document.createElement("button");
      button.type = "button";
      button.className = `output-button md-${action}-button`;
      button.textContent = label;
      button.setAttribute("aria-label", `${action} code block`);
      button.onmousedown = (e) => e.preventDefault();
      button.onclick = () => {
        const fence = fenceAt(view.state, this.from);
        if (!fence) return;
        if (action === "copy") this.actions.copyCode(fence.code);
        else if (fence.name && this.actions.dynamic) this.actions.dynamic.run(fence.name);
        else if (fence.language)
          this.actions.runCode(fence.code, fence.language.ext, fence.language.lang);
      };
      tools.append(button);
    };
    add("copy", "copy");
    if (this.runnable) add("run", "▶ run");
    return tools;
  }
}

/** Marks and replacements are in document coordinates. No edit ever goes through the renderer. */
export function previewDecorations(
  state: EditorState,
  viewport: { from: number; to: number },
  focused: boolean,
  actions: PreviewActions,
  mdx: boolean,
) {
  const { doc } = state;
  const ranges: Range<Decoration>[] = [];
  const cells: Range<Decoration>[] = [];
  const selected = focused
    ? state.selection.ranges.map((r) => ({
        from: doc.lineAt(r.from).from,
        to: doc.lineAt(r.to).to,
      }))
    : [];
  const editing = (from: number, to = from) => selected.some((r) => r.from <= to && r.to >= from);
  const mark = (from: number, to: number, cls: string, attributes?: Record<string, string>) => {
    if (to > from) ranges.push(Decoration.mark({ class: cls, attributes }).range(from, to));
  };
  const link = (from: number, to: number, url: string) =>
    mark(from, to, "md-link", { "data-md-url": url, title: url, role: "link", tabindex: "0" });
  const hide = (from: number, to: number, widget?: WidgetType) => {
    if (to > from && !editing(from, to) && doc.lineAt(from).to >= to)
      ranges.push(Decoration.replace({ widget }).range(from, to));
  };
  const lineStyle = (pos: number, cls: string, style?: string) =>
    ranges.push(
      Decoration.line({ attributes: { class: cls, ...(style && { style }) } }).range(
        doc.lineAt(pos).from,
      ),
    );
  const lineStyles = (from: number, to: number, cls: string) => {
    const end = doc.lineAt(Math.min(to, viewport.to)).number;
    for (let i = doc.lineAt(Math.max(from, viewport.from)).number; i <= end; i++)
      lineStyle(doc.line(i).from, cls);
  };

  syntaxTree(state).iterate({
    ...viewport,
    enter(ref) {
      const { name, from, to } = ref;
      if (/^(ATX|Setext)Heading[1-6]$/.test(name)) {
        lineStyles(from, to, "md-h md-h" + name.at(-1));
      } else if (name === "HeaderMark" || name === "QuoteMark") {
        const line = doc.lineAt(from);
        const space = /^[ \t]*/.exec(line.text.slice(to - line.from))![0].length;
        hide(from, to + space);
        if (name === "QuoteMark") lineStyle(from, "md-quote");
      } else if (
        name === "StrongEmphasis" ||
        name === "Emphasis" ||
        name === "Strikethrough" ||
        name === "InlineCode"
      ) {
        mark(
          from,
          to,
          {
            StrongEmphasis: "md-strong",
            Emphasis: "md-em",
            Strikethrough: "md-del",
            InlineCode: "md-inline-code",
          }[name],
        );
      } else if (name === "EmphasisMark" || name === "StrikethroughMark" || name === "CodeMark") {
        hide(from, to);
      } else if (name === "Escape") {
        hide(from, from + 1);
      } else if (name === "HorizontalRule") {
        if (!editing(from)) {
          hide(from, to);
          lineStyle(from, "md-rule");
        }
      } else if (name === "ListMark" && /^[-*+]$/.test(state.sliceDoc(from, to))) {
        hide(from, to, ref.node.parent?.getChild("Task") ? undefined : bullet);
      } else if (name === "TaskMarker") {
        hide(from, to, new Checkbox(from, state.sliceDoc(from, to) !== "[ ]"));
      } else if (
        name === "CodeBlock" ||
        (mdx && name === "Paragraph" && /^(import|export)\s/.test(doc.lineAt(from).text))
      ) {
        lineStyles(from, to, "md-code-line");
        lineStyle(from, "md-code-start");
        lineStyle(to, "md-code-end");
        return false;
      } else if (name === "FencedCode") {
        if (inConcealedBlock(state, from)) return false;
        lineStyles(from, to, "md-code-line");
        // Keep the body in CodeMirror, including any mounted syntax highlighter.
        const node = ref.node;
        // Hide quote prefixes, preserving indentation and literal > characters in code.
        for (const quote of node.getChildren("QuoteMark")) {
          const space = /[ \t]/.test(state.sliceDoc(quote.to, quote.to + 1));
          hide(quote.from, quote.to + Number(space));
        }
        const info = node.getChild("CodeInfo");
        const tag = info ? state.sliceDoc(info.from, info.to) : "";
        const open = node.firstChild!;
        const last = node.lastChild!;
        const closed = last.name === "CodeMark" && last.from !== open.from;
        lineStyle(from, "md-code-start md-code-header");
        hide(open.from, info?.from ?? open.to);
        if (!editing(from)) {
          // A Pandoc class can label the preview without making the fence executable.
          const attribute = /^\{\.([^\s{}]+)(?:\s+[^{}]*)?\}$/.exec(tag);
          const label = attribute?.[1] ?? tag.split(/[\s{]/, 1)[0];
          if (info && label) {
            const start = info.from + (attribute ? 2 : 0);
            mark(start, start + label.length, "md-code-language");
            if (attribute) {
              hide(info.from, start);
              hide(info.to - 1, info.to);
            }
          } else lineStyle(from, "md-code-plain");
        }
        ranges.push(
          Decoration.widget({
            widget: new FenceActions(from, !!fenceExtension(tag), actions),
            side: -1,
          }).range(from),
        );
        if (closed) {
          hide(last.from, last.to);
          if (!editing(last.from)) lineStyle(last.from, "md-code-footer");
        }
        lineStyle(to, "md-code-end");
        return false;
      } else if (name === "Link" || name === "Autolink" || name === "Image") {
        const node = ref.node;
        const url = node.getChild("URL");
        const [open, close] = node.getChildren("LinkMark");
        if (!url || !open || !close) return;
        const href = state.sliceDoc(url.from, url.to).replace(/^<|>$/g, "");
        if (
          name === "Image" &&
          (externalMarkdownUrl(href) || /^\/(?!\/)/.test(href) || pastedName.test(href)) &&
          doc.lineAt(from).to >= to
        ) {
          hide(
            from,
            to,
            new ImageWidget(href, state.sliceDoc(open.to, close.from), actions.loadImage),
          );
          return false;
        }
        hide(from, open.to);
        hide(close.from, to);
        if (name !== "Image" && externalMarkdownUrl(href) && !editing(from, to)) {
          link(open.to, close.from, href);
        }
      } else if (name === "URL" && !NOT_BARE_URL.has(ref.node.parent?.name ?? "")) {
        const href = state.sliceDoc(from, to);
        if (externalMarkdownUrl(href) && !editing(from, to)) link(from, to, href);
      } else if ((name === "TableHeader" || name === "TableRow") && !editing(from)) {
        const row = ref.node;
        const separator = row.parent!.getChild("TableDelimiter")!;
        const aligns = state
          .sliceDoc(separator.from, separator.to)
          .trim()
          .replace(/^\||\|$/g, "")
          .split("|");
        lineStyle(
          from,
          "md-row" + (name === "TableHeader" ? " md-row-header" : ""),
          "grid-template-columns: repeat(" + aligns.length + ", minmax(0, 1fr))",
        );
        let pos = from,
          column = 0;
        for (let child = row.firstChild; child; child = child.nextSibling) {
          if (child.name === "TableDelimiter" && child.from !== from) column++;
          if (child.name !== "TableCell") continue;
          hide(pos, child.from);
          const align = aligns[column]?.trim() ?? "";
          const direction = align.endsWith(":")
            ? align.startsWith(":")
              ? "center"
              : "right"
            : "left";
          cells.push(
            Decoration.mark({
              class: "md-cell",
              // Wrap a widget that replaces the whole cell too.
              inclusive: true,
              attributes: { style: `grid-column: ${column + 1}; text-align: ${direction}` },
            }).range(child.from, child.to),
          );
          pos = child.to;
        }
        hide(pos, to);
      } else if (name === "TableDelimiter" && ref.node.parent?.name === "Table") {
        if (!editing(from)) {
          hide(from, to);
          lineStyle(from, "md-table-separator");
        }
      }
    },
  });
  return { inline: Decoration.set(ranges, true), cells: Decoration.set(cells, true) };
}

export const liveMarkdown = (actions: PreviewActions, mdx: boolean) => [
  placeholder("(empty document)"),
  EditorView.lineWrapping,
  ...(actions.dynamic ? dynamicMarkdown(actions.dynamic) : []),
  EditorView.contentAttributes.of({ "aria-label": "Markdown preview editor" }),
  ViewPlugin.fromClass(
    class {
      decorations;
      constructor(view: EditorView) {
        this.decorations = previewDecorations(
          view.state,
          view.viewport,
          view.hasFocus,
          actions,
          mdx,
        );
      }
      update(u: ViewUpdate) {
        if (
          u.docChanged ||
          u.selectionSet ||
          u.focusChanged ||
          u.viewportChanged ||
          syntaxTree(u.startState) !== syntaxTree(u.state)
        )
          this.decorations = previewDecorations(
            u.state,
            u.view.viewport,
            u.view.hasFocus,
            actions,
            mdx,
          );
      }
    },
    {
      decorations: (p) => p.decorations.inline,
      // A grid cell must wrap every inline mark, including syntax highlighting.
      provide: (plugin) =>
        EditorView.outerDecorations.of(
          (view) => view.plugin(plugin)?.decorations.cells ?? Decoration.none,
        ),
    },
  ),
  EditorView.domEventHandlers({
    mousedown(e) {
      return e.button === 0 && openRenderedLink(e, actions);
    },
    keydown(e) {
      return e.key === "Enter" && openRenderedLink(e, actions);
    },
  }),
];

function openRenderedLink(event: Event, actions: PreviewActions) {
  const url = (event.target as Element).closest<HTMLElement>("[data-md-url]")?.dataset["mdUrl"];
  if (!url || !externalMarkdownUrl(url)) return false;
  event.preventDefault();
  actions.openLink(url);
  return true;
}
