import { describe, expect, test } from "bun:test";
import { history, undo, redo } from "@codemirror/commands";
import { EditorState, EditorSelection, RangeSet, Transaction } from "@codemirror/state";
import { markdownLanguage } from "@codemirror/lang-markdown";
import {
  checkboxChange,
  externalMarkdownUrl,
  previewDecorations,
  fenceAt,
  withCheckboxParents,
} from "../src/mainview/markdown-live-preview";

const actions = { openLink() {}, copyCode() {}, runCode() {} };
const render = (state: EditorState, focused = true, mdx = false) => {
  const decorations = previewDecorations(
    state,
    { from: 0, to: state.doc.length },
    focused,
    actions,
    mdx,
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
    expect(result.widgets).toEqual(["ImageWidget", "Checkbox", "FenceActions", "FenceActions"]);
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

  test("fence headers keep metadata and reveal only the delimiter being edited", () => {
    const doc = "~~~ ts title=demo\nconst x = 1;\n~~~\n\n~~~\n**literal**\n~~~";
    const state = EditorState.create({ doc, extensions: markdownLanguage });
    const preview = render(state, false);
    expect(preview.classes).toContain("md-code-language");
    expect(preview.classes).toContain("md-code-plain");
    expect(preview.classes.filter((c) => c === "md-code-footer")).toHaveLength(2);
    expect(preview.hidden.filter(Boolean)).toEqual(["~~~ ", "~~~", "~~~", "~~~"]);
    expect(render(state).hidden).not.toContain("~~~ ");
    const closing = state.update({ selection: { anchor: doc.indexOf("~~~", 3) } }).state;
    expect(render(closing).classes.filter((c) => c === "md-code-footer")).toHaveLength(1);
    expect(fenceAt(state, doc.indexOf("~~~\n**"))).toEqual({
      code: "**literal**",
      language: undefined,
    });
    expect(fenceAt(state, 0)?.language?.ext).toBe("ts");
  });

  test("an unfinished fence keeps its last body line editable and reads fresh code", () => {
    const doc = "~~~sh\n  echo hi";
    const state = EditorState.create({ doc, extensions: markdownLanguage });
    const edited = state.update({ changes: { from: doc.length, insert: "!" } }).state;
    expect(render(edited, false).classes).not.toContain("md-code-footer");
    expect(fenceAt(edited, 0)?.code).toBe("  echo hi!");
    expect(fenceAt(edited, 0)?.language).toBeUndefined();
  });

  test("quoted fences preserve indentation and literal greater-than signs", () => {
    const doc = "> ~~~sh\n>   echo hello > file\n> ~~~";
    const state = EditorState.create({ doc, extensions: markdownLanguage });
    expect(render(state, false).hidden.filter(Boolean)).toEqual(["> ", "~~~", "> ", "> ", "~~~"]);
    expect(fenceAt(state, 2)?.code).toBe("  echo hello > file");
  });

  test("MDX declarations get both edges and class labels do not enable execution", () => {
    const doc = 'import Button from "./ui"\n\n~~~{.ts #demo}\nconst x = 1;\n~~~';
    const state = EditorState.create({ doc, extensions: markdownLanguage });
    const preview = render(state, false, true);
    expect(preview.classes).toContain("md-code-start");
    expect(preview.classes.filter((c) => c === "md-code-end")).toHaveLength(2);
    expect(preview.classes).toContain("md-code-language");
    expect(preview.hidden.filter(Boolean)).toEqual(["~~~", "{.", "}", "~~~"]);
    expect(fenceAt(state, doc.indexOf("~~~"))?.language).toBeUndefined();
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
      expect(fenceAt(state, doc.indexOf("```"))?.code).toBe("const a = 1;\nconst b = 2;");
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
