import { describe, expect, test } from "bun:test";
import { findRunnableFenceAt, findRunnableFences } from "../src/shared/fences";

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
  });
});
