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
import { checkboxParentChanges } from "../shared/tasks";

export type PreviewActions = {
  openLink: (url: string) => void;
  runCode: (code: string, ext: string, lang: string) => void;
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
    image.src = this.url;
    image.onload = () => view.requestMeasure();
    return image;
  }
  ignoreEvent() {
    return false;
  }
}

/** The code and language of the runnable fence whose info string is at `from`. */
export function runnableFence(state: EditorState, from: number) {
  const fence = syntaxTree(state).resolve(from, 1).parent;
  const info = fence?.getChild("CodeInfo");
  if (fence?.name !== "FencedCode" || !info) return undefined;
  const language = fenceExtension(state.sliceDoc(info.from, info.to));
  if (!language) return undefined;
  // Inside lists and quotes each line is its own CodeText, ending in its newline.
  const code = fence
    .getChildren("CodeText")
    .map((node) => state.sliceDoc(node.from, node.to))
    .join("");
  return { code, ext: language.ext, lang: language.lang };
}

class FenceButton extends WidgetType {
  constructor(
    readonly from: number,
    readonly run: PreviewActions["runCode"],
  ) {
    super();
  }
  eq(other: FenceButton) {
    return this.from === other.from && this.run === other.run;
  }
  toDOM(view: EditorView) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "md-run-button";
    button.textContent = "▶ run";
    button.onmousedown = (e) => e.preventDefault();
    button.onclick = () => {
      const fence = runnableFence(view.state, this.from);
      if (fence) this.run(fence.code, fence.ext, fence.lang);
    };
    return button;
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
      } else if (name === "FencedCode" || name === "CodeBlock") {
        lineStyles(from, to, "md-code-line");
        const node = ref.node;
        const info = node.getChild("CodeInfo");
        if (info && fenceExtension(state.sliceDoc(info.from, info.to))) {
          ranges.push(
            Decoration.widget({ widget: new FenceButton(from, actions.runCode), side: 1 }).range(
              info.to,
            ),
          );
        }
        // Only fence delimiters are Markdown. The body may contain a mounted language.
        for (const delimiter of node.getChildren("CodeMark")) hide(delimiter.from, delimiter.to);
        return false;
      } else if (name === "Link" || name === "Autolink" || name === "Image") {
        const node = ref.node;
        const url = node.getChild("URL");
        const [open, close] = node.getChildren("LinkMark");
        if (!url || !open || !close) return;
        const href = state.sliceDoc(url.from, url.to).replace(/^<|>$/g, "");
        if (
          name === "Image" &&
          (externalMarkdownUrl(href) || /^\/(?!\/)/.test(href)) &&
          doc.lineAt(from).to >= to
        ) {
          hide(from, to, new ImageWidget(href, state.sliceDoc(open.to, close.from)));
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
      } else if (mdx && name === "Paragraph" && /^(import|export)\s/.test(doc.lineAt(from).text)) {
        lineStyles(from, to, "md-code-line");
        return false;
      }
    },
  });
  return { inline: Decoration.set(ranges, true), cells: Decoration.set(cells, true) };
}

export const liveMarkdown = (actions: PreviewActions, mdx: boolean) => [
  placeholder("(empty document)"),
  EditorView.lineWrapping,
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
