import { describe, expect, test } from "bun:test";
import { isSafeUrl, parseInlines, parseMarkdown } from "../src/shared/markdown";

describe("markdown parser", () => {
  test("parses headings, paragraphs, code blocks, lists, blockquotes, and tables", () => {
    const md = [
      "# Title",
      "",
      "Hello **world** and `code` with {{topic}}.",
      "",
      "- [x] done",
      "- [ ] todo",
      "",
      "> quoted line",
      "",
      "| Name | Value |",
      "| :--- | ---: |",
      "| a | 1 |",
      "",
      "```ts",
      "console.log(42);",
      "```",
    ].join("\n");

    const blocks = parseMarkdown(md);
    expect(blocks.map((b) => b.type)).toEqual([
      "heading",
      "paragraph",
      "list",
      "blockquote",
      "table",
      "code",
    ]);

    expect(blocks[0]).toEqual({
      type: "heading",
      level: 1,
      children: [{ type: "text", text: "Title" }],
    });

    expect(blocks[2]).toMatchObject({
      type: "list",
      ordered: false,
      items: [
        { checked: true, children: [{ type: "text", text: "done" }] },
        { checked: false, children: [{ type: "text", text: "todo" }] },
      ],
    });

    expect(blocks[4]).toMatchObject({
      type: "table",
      aligns: ["left", "right"],
    });

    expect(blocks[5]).toMatchObject({
      type: "code",
      lang: "ts",
      code: "console.log(42);",
    });
  });

  test("handles MDX import/export blocks when isMdx is true", () => {
    const mdx = [
      'import { Chart } from "./chart";',
      "export const meta = { title: 'Demo' };",
      "",
      "# Hello MDX",
    ].join("\n");

    const blocks = parseMarkdown(mdx, true);
    expect(blocks[0]).toEqual({
      type: "mdx",
      code: "import { Chart } from \"./chart\";\nexport const meta = { title: 'Demo' };",
    });
    expect(blocks[1]).toMatchObject({ type: "heading", level: 1 });
  });

  test("parses inline emphasis, links, placeholders, and blocks unsafe URLs", () => {
    expect(parseInlines("a *b* **c** ~~d~~ [link](https://example.com) {{name}}")).toEqual([
      { type: "text", text: "a " },
      { type: "em", children: [{ type: "text", text: "b" }] },
      { type: "text", text: " " },
      { type: "strong", children: [{ type: "text", text: "c" }] },
      { type: "text", text: " " },
      { type: "del", children: [{ type: "text", text: "d" }] },
      { type: "text", text: " " },
      {
        type: "link",
        href: "https://example.com",
        children: [{ type: "text", text: "link" }],
      },
      { type: "text", text: " " },
      { type: "placeholder", text: "{{name}}" },
    ]);

    expect(isSafeUrl("https://example.com")).toBe(true);
    expect(isSafeUrl("http://localhost:3000")).toBe(true);
    expect(isSafeUrl("mailto:hi@example.com")).toBe(true);
    expect(isSafeUrl("javascript:alert(1)")).toBe(false);
    expect(isSafeUrl("data:text/html,<script>alert(1)</script>")).toBe(false);
  });
});
