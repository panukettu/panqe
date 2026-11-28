import { describe, expect, test } from "bun:test";
import {
  findRunnableFenceAt,
  findRunnableFences,
  resolveRunnableTarget,
} from "../src/shared/fences";

describe("findRunnableFences", () => {
  test("extracts runnable JS/TS fences and skips non-runnable languages", () => {
    const doc = [
      "# Notes",
      "```bash",
      "echo hi",
      "```",
      "",
      "```ts",
      "const x: number = 42;",
      "console.log(x);",
      "```",
      "",
      "~~~jsx title=demo",
      "console.log('jsx');",
      "~~~",
      "",
      "```json",
      '{"a": 1}',
      "```",
    ].join("\n");

    const fences = findRunnableFences(doc);
    expect(fences).toHaveLength(2);
    expect(fences[0]).toMatchObject({
      lang: "ts",
      ext: "ts",
      code: "const x: number = 42;\nconsole.log(x);\n",
    });
    expect(fences[1]).toMatchObject({
      lang: "jsx",
      ext: "jsx",
      code: "console.log('jsx');\n",
    });
  });

  test("respects fence lengths when nested backticks appear inside a longer fence", () => {
    const doc = ["````typescript", "const md = `", "```", "`;", "````"].join("\n");
    const fences = findRunnableFences(doc);
    expect(fences).toHaveLength(1);
    expect(fences[0]?.ext).toBe("ts");
    expect(fences[0]?.code).toBe("const md = `\n```\n`;\n");
  });

  test("handles unclosed fences at end of file", () => {
    const doc = "```ts\nconsole.log(1);";
    const fences = findRunnableFences(doc);
    expect(fences).toHaveLength(1);
    expect(fences[0]?.code).toBe("console.log(1);");
  });

  test("ignores runnable fences nested inside non-runnable outer fences", () => {
    const doc = [
      "````markdown",
      "```ts",
      "const example = 1;",
      "```",
      "````",
      "",
      "```ts",
      "console.log('real');",
      "```",
    ].join("\n");
    const fences = findRunnableFences(doc);
    expect(fences).toHaveLength(1);
    expect(fences[0]?.code).toBe("console.log('real');\n");
    expect(fences[0]?.startLine).toBe(8);
  });
});

describe("findRunnableFenceAt", () => {
  test("returns the fence under the cursor when multiple fences exist", () => {
    const doc = "intro\n```ts\nconsole.log(1);\n```\nmid\n```js\nconsole.log(2);\n```\n";
    const firstPos = doc.indexOf("console.log(1)");
    const secondPos = doc.indexOf("console.log(2)");
    expect(findRunnableFenceAt(doc, firstPos)?.code).toBe("console.log(1);\n");
    expect(findRunnableFenceAt(doc, secondPos)?.code).toBe("console.log(2);\n");
    // Outside both fences when there are 2+: ambiguous, returns undefined.
    expect(findRunnableFenceAt(doc, 0)).toBeUndefined();
  });

  test("falls back to the sole runnable fence when cursor is outside it", () => {
    const doc = "# Prompt\nSome notes\n\n```ts\nconsole.log('only one');\n```\n";
    expect(findRunnableFenceAt(doc, 0)?.code).toBe("console.log('only one');\n");
    expect(findRunnableFenceAt(doc, 0)?.startLine).toBe(5);
  });
});

describe("resolveRunnableTarget", () => {
  test("resolves runnable files directly and Markdown embeds with optional fallback fence index", () => {
    expect(resolveRunnableTarget("/a/run.ts", "console.log(1)", 0)).toEqual({
      code: "console.log(1)",
    });

    const multi = "intro\n```ts\nconsole.log(1);\n```\nmid\n```js\nconsole.log(2);\n```\n";
    expect(resolveRunnableTarget("/a/notes.md", multi, multi.indexOf("console.log(2)"))).toEqual({
      code: "console.log(2);\n",
      ext: "js",
      lang: "js",
      fenceIndex: 1,
    });
    // Outside both fences with no fallback: undefined.
    expect(resolveRunnableTarget("/a/notes.md", multi, 0)).toBeUndefined();
    // Outside both fences with fallbackFenceIndex (e.g. runOnSave while output is open): re-runs that fence.
    expect(resolveRunnableTarget("/a/notes.md", multi, 0, 1)).toEqual({
      code: "console.log(2);\n",
      ext: "js",
      lang: "js",
      fenceIndex: 1,
    });
    // Plain Markdown without runnable fences: undefined.
    expect(resolveRunnableTarget("/a/plain.md", "# Hello\n", 0, 0)).toBeUndefined();
    // Non-runnable non-Markdown file: undefined.
    expect(resolveRunnableTarget("/a/notes.txt", "hello", 0)).toBeUndefined();
  });
});
