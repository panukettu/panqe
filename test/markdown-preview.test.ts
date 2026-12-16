import { describe, expect, test } from "bun:test";
import { history, undo, redo } from "@codemirror/commands";
import { EditorState, EditorSelection, RangeSet, Transaction } from "@codemirror/state";
import { markdownLanguage } from "@codemirror/lang-markdown";
import {
  checkboxChange,
  externalMarkdownUrl,
  previewDecorations,
  runnableFence,
  withCheckboxParents,
} from "../src/mainview/markdown-live-preview";

const actions = { openLink() {}, runCode() {} };
const render = (state: EditorState, focused = true) => {
  const decorations = previewDecorations(
    state,
    { from: 0, to: state.doc.length },
    focused,
    actions,
    false,
  );
  const hidden: string[] = [],
    classes: string[] = [],
    widgets: string[] = [];
  for (const it = RangeSet.iter([decorations.inline, decorations.cells]); it.value; it.next()) {
    const { spec } = it.value;
    if ("widget" in spec) {
      if (spec.widget) widgets.push(spec.widget.constructor.name);
      hidden.push(state.sliceDoc(it.from, it.to));
    }
    if (spec.class) classes.push(spec.class);
    if (spec.attributes?.class) classes.push(spec.attributes.class);
  }
  return { hidden, classes, widgets };
};

describe("Markdown live preview", () => {
  test("only lines outside all selections hide delimiters", () => {
    const state = EditorState.create({
      doc: "# title\n**bold** and *italic*\n~~deleted~~",
      selection: EditorSelection.create([EditorSelection.cursor(1), EditorSelection.cursor(35)]),
      extensions: [markdownLanguage, EditorState.allowMultipleSelections.of(true)],
    });
    expect(render(state).hidden).toEqual(["**", "**", "*", "*"]);
    expect(render(state, false).hidden).toEqual(["# ", "**", "**", "*", "*", "~~", "~~"]);
    const selected = state.update({ selection: { anchor: 0, head: state.doc.length } }).state;
    expect(render(selected).hidden).toEqual([]);
  });

  test("renders tables, quotes, safe links, images and runnable fences in source coordinates", () => {
    const doc = [
      "> [site](https://example.com) ![alt](/image.png)",
      "",
      "| A | B |",
      "|:--|--:|",
      "| _x_ | 2 |",
      "",
      "- [ ] alpha",
      "",
      "~~~ts",
      "// **keep** - [ ]",
      "~~~",
      "",
      "```constructor",
      "text",
      "```",
    ].join("\n");
    const result = render(EditorState.create({ doc, extensions: markdownLanguage }), false);
    expect(result.classes).toContain("md-link");
    expect(result.classes).toContain("md-quote");
    expect(result.classes).toContain("md-row md-row-header");
    expect(result.classes.filter((c) => c === "md-cell")).toHaveLength(4);
    expect(result.widgets).toEqual(["ImageWidget", "Checkbox", "FenceButton"]);
    expect(result.hidden).not.toContain("**");
    expect(result.hidden).toContain("|:--|--:|");
    for (const url of ["https://example.com", "HTTP://localhost:3000"])
      expect(externalMarkdownUrl(url)).toBe(true);
    for (const url of [
      "javascript:alert(1)",
      "data:text/html,test",
      "file:///etc",
      "//example.com",
    ])
      expect(externalMarkdownUrl(url)).toBe(false);
  });

  test("a checkbox edit changes one source character and undoes", () => {
    const raw = "# Title\n\n  - [X]  **untouched**\nlast";
    let state = EditorState.create({ doc: raw, extensions: [history()] });
    const from = raw.indexOf("[X]");
    const changes = checkboxChange(state.doc, from);
    expect(changes).toEqual({ from: from + 1, to: from + 2, insert: " " });
    expect(checkboxChange(state.doc, 0)).toBeUndefined();
    state = state.update({ changes, userEvent: "input" }).state;
    expect(state.doc.toString()).toBe(raw.replace("[X]", "[ ]"));
    expect(checkboxChange(state.doc, from)?.insert).toBe("x");
    const dispatch = (tr: Transaction) => {
      state = tr.state;
    };
    expect(undo({ state, dispatch })).toBe(true);
    expect(state.doc.toString()).toBe(raw);
    expect(redo({ state, dispatch })).toBe(true);
    expect(state.doc.toString()).toBe(raw.replace("[X]", "[ ]"));
  });

  test("clicking a nested checkbox also checks its parent, in one change", () => {
    const raw = "- [ ] p\n  - [x] a\n  - [ ] b";
    const state = EditorState.create({ doc: raw });
    const from = raw.lastIndexOf("[ ]");
    const changes = withCheckboxParents(state, checkboxChange(state.doc, from)!, [3]);
    expect(changes.apply(state.doc).toString()).toBe("- [x] p\n  - [x] a\n  - [x] b");
  });

  test("runs a fence's code as written, also inside lists and quotes", () => {
    for (const doc of [
      "```ts\nconst a = 1;\nconst b = 2;\n```",
      "- item\n  ```ts\n  const a = 1;\n  const b = 2;\n  ```",
      "> ```ts\n> const a = 1;\n> const b = 2;\n> ```",
    ]) {
      const state = EditorState.create({ doc, extensions: markdownLanguage });
      expect(runnableFence(state, doc.indexOf("```"))?.code).toBe("const a = 1;\nconst b = 2;");
    }
  });

  test("bare URLs are links in headings, table cells and emphasis too", () => {
    const doc = [
      "# https://a.example",
      "",
      "| https://b.example |",
      "|---|",
      "| x |",
      "",
      "*https://c.example*",
    ].join("\n");
    const result = render(EditorState.create({ doc, extensions: markdownLanguage }), false);
    expect(result.classes.filter((c) => c === "md-link")).toHaveLength(3);
  });
});
