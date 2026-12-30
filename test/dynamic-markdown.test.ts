import { describe, expect, test } from "bun:test";
import { markdownLanguage } from "@codemirror/lang-markdown";
import { EditorState, RangeSet } from "@codemirror/state";
import { createBlockResults } from "../src/mainview/block-results";
import { renderBlockValue } from "../src/mainview/block-render";
import {
  concealedDecorations,
  dynamicMarkdown,
  valueDecorations,
} from "../src/mainview/dynamic-markdown";
import {
  blockProblem,
  lookupPath,
  parseBlockInfo,
  parseExpression,
} from "../src/shared/dynamic-markdown";
import { findRunnableFences, maskFences, resolveRunnableTarget } from "../src/shared/fences";
import type { DynamicPreview, ViewNode } from "../src/shared/types";

const render = (source: string, value: unknown) =>
  renderBlockValue(parseExpression(source)!, value);

/** Every element of a tree, and its text. */
const elements = (node: ViewNode): Exclude<ViewNode, string>[] =>
  typeof node === "string" ? [] : [node, ...node.children.flatMap(elements)];
const textOf = (node: ViewNode): string =>
  typeof node === "string" ? node : node.children.map(textOf).join("");
const tags = (node: ViewNode, tag: string) => elements(node).filter((e) => e.tag === tag);

describe("dynamic Markdown syntax", () => {
  test("block names and modifiers come from the info string", () => {
    expect(parseBlockInfo("ts #users")).toEqual({ name: "users" });
    expect(parseBlockInfo("ts #my-list hidden collapsed cache=5m")).toEqual({
      name: "my-list",
      hidden: true,
      collapsed: true,
      cacheMs: 300_000,
    });
    for (const info of ["ts", "ts {1,3}", 'ts title="#1"', "ts #1", "#users"]) {
      expect(parseBlockInfo(info)).toBeUndefined();
    }
    expect(blockProblem([parseBlockInfo("ts #a cache=soon")!])).toContain("cache=soon");
    expect(blockProblem([{ name: "a" }, { name: "a" }])).toContain("two code blocks");
    expect(blockProblem([{ name: "a" }, { name: "b" }])).toBeUndefined();
  });

  test("only named fences carry a block; the run target keeps it", () => {
    const text = "```ts\n1\n```\n\n```js #b hidden\nexport default 1\n```\n";
    expect(findRunnableFences(text).map(({ block }) => block)).toEqual([
      undefined,
      { name: "b", hidden: true },
    ]);
    expect(findRunnableFences(text)[0]).not.toHaveProperty("block");
    expect(resolveRunnableTarget("/a.md", text, text.length - 5)?.block?.name).toBe("b");
    expect(maskFences(text)!.text).not.toContain("panqe");
    expect(maskFences("```ts\nawait panqe.files.list()\n```\n")!.text).toContain("var panqe");
  });

  test("expressions: paths, renderers, escaped pipes; other placeholders aren't expressions", () => {
    expect(parseExpression(" users.items[0].a-b | table ")).toEqual({
      name: "users",
      path: ["items", "0", "a-b"],
      renderer: "table",
    });
    expect(parseExpression('u["x y"] \\| chart line')).toMatchObject({
      path: ["x y"],
      renderer: "chart",
      arg: "line",
    });
    for (const source of ["your name", "a + b", "users.", "a()", "${x}"]) {
      expect(parseExpression(source)).toBeUndefined();
    }
  });

  test("paths follow own properties only", () => {
    expect(lookupPath({ a: [{ b: 0 }] }, ["a", "0", "b"])).toBe(0);
    expect(lookupPath([1, 2], ["length"])).toBe(2);
    expect(lookupPath({}, ["constructor"])).toBeUndefined();
    expect(lookupPath(null, ["a"])).toBeUndefined();
  });
});

describe("block values", () => {
  const rows = [
    { name: "Ada", total: 3 },
    { name: "<b>Bob</b>", extra: { a: 1 } },
  ];

  test("plain, json and code are text", () => {
    expect(textOf(render("a", "<script>"))).toBe("<script>");
    expect(textOf(render("a.total", { total: 3 }))).toBe("3");
    expect(textOf(render("a", rows[0]))).toBe('{"name":"Ada","total":3}');
    expect(textOf(render("a | json", [1]))).toBe("[\n  1\n]");
    expect(tags(render("a | code ts", "let x;"), "pre")[0]!.attrs).toEqual({ "data-lang": "ts" });
  });

  test("tables take records, lists and objects", () => {
    const table = render("a | table", rows);
    expect(tags(table, "th").map(textOf)).toEqual(["name", "total", "extra"]);
    expect(tags(table, "td").map(textOf)).toEqual(["Ada", "3", "", "<b>Bob</b>", "", '{"a":1}']);
    expect(tags(render("a | table", [[1, 2], [3]]), "td").map(textOf)).toEqual(["1", "2", "3", ""]);
    expect(tags(render("a | table", { x: 1 }), "td").map(textOf)).toEqual(["x", "1"]);
    expect(textOf(render("a | table", Array(600).fill(1)))).toContain("100 more rows");
    expect(textOf(render("a | table", []))).toBe("(empty)");
  });

  test("charts take numbers and labelled rows, with finite geometry", () => {
    for (const value of [[1, -2, 3], { a: 0 }, [{ label: "x", value: 1e9 }], rows.slice(0, 1)]) {
      for (const type of ["bar", "line"]) {
        const chart = render(`a | chart ${type}`, value);
        expect(tags(chart, "svg")).toHaveLength(1);
        expect(JSON.stringify(chart)).not.toMatch(/NaN|Infinity|undefined/);
      }
    }
    expect(tags(render("a | chart", rows.slice(0, 1)), "title").map(textOf)).toEqual(["Ada: 3"]);
    expect(textOf(render("a | chart", ["x"]))).toContain("chart needs");
    expect(textOf(render("a | chart pie", [1]))).toContain('unknown chart "pie"');
  });

  test("markdown is formatted without raw HTML or unsafe URLs", () => {
    const node = render(
      "a | markdown",
      [
        "# Hi *you*",
        "- [x] done",
        "- [ok](https://example.com) [bad](javascript:alert(1)) ![i](file:///etc/passwd)",
        "",
        '<img src=x onerror="alert(1)">',
        "",
        "| A | B |",
        "|---|---|",
        "| 1 | 2 |",
        "",
        "```ts",
        "let x = 1;",
        "```",
      ].join("\n"),
    );
    expect(textOf(tags(node, "h1")[0]!).trim()).toBe("Hi you");
    expect(tags(node, "em").map(textOf)).toEqual(["you"]);
    expect(tags(node, "a").map((a) => a.attrs?.["data-md-url"])).toEqual(["https://example.com"]);
    expect(tags(node, "img")).toEqual([]);
    expect(textOf(node)).toContain("onerror");
    expect(tags(node, "th").map((c) => textOf(c).trim())).toEqual(["A", "B"]);
    expect(tags(node, "td").map((c) => textOf(c).trim())).toEqual(["1", "2"]);
    expect(tags(node, "pre").map(textOf)).toEqual(["let x = 1;"]);
    expect(textOf(node)).toContain("☑");
  });

  test("images allow http(s) and data:image only; mistakes are shown", () => {
    const src = (value: unknown) => tags(render("a | image", value), "img")[0]?.attrs;
    expect(src({ url: "https://x.y/z.png", alt: "z" })).toEqual({
      src: "https://x.y/z.png",
      alt: "z",
    });
    expect(src("data:image/png;base64,eA==")).toBeDefined();
    for (const bad of ["javascript:alert(1)", "data:text/html,x", "/etc/passwd", 1]) {
      expect(src(bad)).toBeUndefined();
    }
    expect(textOf(render("a.b.c", { b: {} }))).toBe("a.b.c isn't in the result");
    expect(textOf(render("a | pie", 1))).toContain('unknown renderer "pie"');
  });
});

describe("block results", () => {
  const block = { name: "a", code: "1", ext: "ts", lang: "ts", startLine: 1 };
  const ready = (id: number, value: unknown) =>
    ({ id, name: "a", ms: 1, outcome: { ok: true, value } }) as const;

  test("are kept per document, survive a rename and ignore superseded runs", () => {
    const results = createBlockResults();
    let changes = 0;
    results.subscribe(() => changes++);
    results.begin("/a.md", 1, [block]);
    results.begin("/a.md", 2, [block]);
    results.settle(ready(1, "old"));
    expect(results.get("/a.md", "a")?.status).toBe("running");
    results.rename("/a.md", "/b.md");
    results.settle(ready(2, "new"));
    results.finish(2);
    expect(results.get("/b.md", "a")).toMatchObject({ status: "ready", value: "new" });
    expect(results.get("/a.md", "a")).toBeUndefined();
    results.begin("/b.md", 3, [block]);
    expect(results.get("/b.md", "a")).toMatchObject({ status: "running", value: "new" });
    results.finish(3);
    expect(results.get("/b.md", "a")?.status).toBe("stopped");
    results.forget((path) => path === "/b.md");
    expect(results.get("/b.md", "a")).toBeUndefined();
    expect(changes).toBe(5);
  });

  test("a cached result is fresh for its duration and code", () => {
    const results = createBlockResults();
    results.begin("/a.md", 1, [block]);
    results.settle(ready(1, 1));
    const { at } = results.get("/a.md", "a")!;
    expect(results.isFresh("/a.md", "a", "1", 1000, at! + 999)).toBe(true);
    expect(results.isFresh("/a.md", "a", "1", 1000, at! + 1000)).toBe(false);
    expect(results.isFresh("/a.md", "a", "2", 1000, at)).toBe(false);
  });

  test("file switches keep recent results and pending runs, but deletion and path reuse discard them", () => {
    const results = createBlockResults();
    results.begin("/pending.md", 1, [block]);
    results.begin("/recent.md", 2, [block]);
    results.settle(ready(2, "recent"));
    for (let id = 3; id < 25; id++) {
      results.visit("/recent.md");
      results.begin(`/${id}.md`, id, [block]);
      results.settle(ready(id, id));
      results.finish(id);
    }
    results.settle(ready(1, "late"));
    expect(results.get("/pending.md", "a")?.value).toBe("late");
    expect(results.get("/recent.md", "a")?.value).toBe("recent");
    expect(results.get("/3.md", "a")).toBeUndefined();
    results.begin("/deleted.md", 25, [block]);
    results.forget((path) => path === "/deleted.md");
    results.settle(ready(25, "discarded"));
    expect(results.get("/deleted.md", "a")).toBeUndefined();
    results.rename("/uncached.md", "/recent.md");
    expect(results.get("/recent.md", "a")).toBeUndefined();
  });

  test("large results push out the oldest documents, never the last visited or running ones", () => {
    const results = createBlockResults();
    const large = "x".repeat(10_000_000);
    const run = (path: string, id: number, value: string) => {
      results.begin(path, id, [block]);
      results.settle(ready(id, value));
      results.finish(id);
    };
    run("/1.md", 1, large);
    run("/2.md", 2, large);
    expect(results.get("/1.md", "a")?.status).toBe("ready");
    results.visit("/1.md");
    run("/3.md", 3, large);
    expect(results.get("/2.md", "a") === undefined).toBe(true);
    expect(results.get("/1.md", "a")?.status).toBe("ready");
    // A rerun shows the previous value, which still counts once it's over.
    results.begin("/1.md", 4, [block]);
    run("/4.md", 5, large);
    expect(results.get("/1.md", "a")?.status).toBe("running");
    expect(results.get("/1.md", "a")?.value === large).toBe(true);
    results.finish(4);
    expect(results.get("/1.md", "a") === undefined).toBe(true);
    expect(results.get("/3.md", "a")?.status).toBe("ready");
    run("/5.md", 6, large.repeat(3));
    expect(results.get("/3.md", "a") === undefined).toBe(true);
    expect(results.get("/5.md", "a")?.status).toBe("ready");
  });

  test("a document retains a bounded number of completed names", () => {
    const results = createBlockResults();
    for (let id = 1; id <= 70; id++) {
      const name = "block" + id;
      results.begin("/a.md", id, [{ ...block, name }]);
      results.settle({ ...ready(id, id), name });
      results.finish(id);
    }
    expect(results.get("/a.md", "block1")).toBeUndefined();
    expect(results.get("/a.md", "block70")?.value).toBe(70);
  });

  test("Run All validates even when one or both duplicate names have fresh results", () => {
    const results = createBlockResults();
    const source = "```ts #a cache=5m\n1\n```\n";
    const fences = findRunnableFences(source);
    results.begin("/a.md", 1, [{ ...block, code: fences[0]!.code }]);
    results.settle(ready(1, 1));
    expect(results.plan("/a.md", fences, true).due).toEqual([]);
    expect(results.plan("/a.md", fences, false).due).toEqual(fences);
    for (const other of [source, source.replace("1", "2")]) {
      const plan = results.plan("/a.md", findRunnableFences(source + other), true);
      expect(plan.problem).toContain("two code blocks");
      expect(plan.due).toEqual([]);
    }
  });
});

describe("dynamic Markdown preview", () => {
  const doc = [
    "```ts #users hidden",
    "export default 1",
    "```",
    "```ts #open",
    "{{users}}",
    "```",
    "{{users}} {{your name}} {{other}} `{{users}}`",
    "end",
  ].join("\n");
  const setup = (cursor = doc.length) => {
    const results = createBlockResults();
    const preview: DynamicPreview = {
      get: (name) => results.get("/a.md", name),
      subscribe: results.subscribe,
      run() {},
      openLink() {},
    };
    const state = EditorState.create({
      doc,
      selection: { anchor: cursor },
      extensions: [markdownLanguage, dynamicMarkdown(preview)],
    });
    const run = (code = "export default 1\n") => {
      results.begin("/a.md", 1, [{ name: "users", code, ext: "ts", lang: "ts", startLine: 2 }]);
      results.settle({ id: 1, name: "users", ms: 5, outcome: { ok: true, value: 7 } });
    };
    const replaced = (from: EditorState) => {
      const found: string[] = [];
      const set = valueDecorations(from, { from: 0, to: from.doc.length }, true, preview);
      for (const it = RangeSet.iter([set]); it.value; it.next()) {
        if (it.to > it.from) found.push(`${it.from}:${from.sliceDoc(it.from, it.to)}`);
      }
      return found;
    };
    const concealed = (from: EditorState) => concealedDecorations(from, preview).size;
    return { state, run, replaced, concealed };
  };

  test("only a run block's tokens outside code are replaced", () => {
    const { state, run, replaced } = setup();
    expect(replaced(state)).toEqual([]);
    run();
    expect(replaced(state)).toEqual([`${doc.indexOf("{{users}} {{your")}:{{users}}`]);
    const editing = state.update({ selection: { anchor: doc.indexOf("{{your") } }).state;
    expect(replaced(editing)).toEqual([]);
  });

  test("hidden blocks open for a cursor inside them, not at their edge", () => {
    const { state, concealed } = setup(0);
    expect(concealed(state)).toBe(1);
    expect(concealed(state.update({ selection: { anchor: 25 } }).state)).toBe(0);
    // An edit above moves the block along; one to its fence line reveals it for good.
    const moved = state.update({ changes: { from: 0, insert: "x\n" } }).state;
    expect(concealed(moved)).toBe(1);
    const shown = state.update({ changes: { from: 12, to: 19, insert: "" } }).state;
    expect(concealed(shown)).toBe(0);
  });
});
