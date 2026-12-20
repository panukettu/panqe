import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { checkCode, rewriteDiagnostics } from "../src/bun/checker";
import {
  buildBunFmtArgs,
  formatWithBun,
  isBunFormattable,
  resolveFormatterRule,
} from "../src/bun/format";

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "panqe-fmt-check-"));
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe("formatWithBun", () => {
  test("recognizes formattable extensions", () => {
    expect(isBunFormattable("/a/scratch.ts")).toBe(true);
    expect(isBunFormattable("/a/notes.md")).toBe(true);
    expect(isBunFormattable("/a/app.tsx")).toBe(true);
    expect(isBunFormattable("/a/app.jsx")).toBe(true);
    expect(isBunFormattable("/a/notes.txt")).toBe(false);
  });

  test("formats TypeScript and Markdown (including embedded code blocks)", async () => {
    const ts = await formatWithBun("/a/scratch.ts", "const x=1+2\n", {
      tabSize: 2,
      insertSpaces: true,
    });
    expect(ts).toEqual({ ok: true, formatted: "const x = 1 + 2;\n" });

    const md = await formatWithBun("/a/notes.md", "#  Title\n\n```ts\nconst x=1+2\n```\n", {
      tabSize: 2,
      insertSpaces: true,
    });
    expect(md).toEqual({ ok: true, formatted: "# Title\n\n```ts\nconst x = 1 + 2;\n```\n" });
  });

  test("respects use-tabs option and reports syntax errors", async () => {
    const tabbed = await formatWithBun("/a/a.ts", "function f() {\nreturn 1;\n}\n", {
      tabSize: 2,
      insertSpaces: false,
    });
    expect(tabbed.ok).toBe(true);
    if (tabbed.ok) expect(tabbed.formatted).toContain("\treturn 1;");

    const bad = await formatWithBun("/a/bad.ts", "const x = {\n", {
      tabSize: 2,
      insertSpaces: true,
    });
    expect(bad.ok).toBe(false);
    if (!bad.ok) expect(bad.error).toContain("Format:");

    const dashed = await formatWithBun("/a/-dashed.ts", "const a=1\n", {
      tabSize: 2,
      insertSpaces: true,
    });
    expect(dashed).toEqual({ ok: true, formatted: "const a = 1;\n" });
  });

  test("resolves shared and per-language formatter settings (with tsx/jsx inheritance)", () => {
    const formatter = {
      printWidth: 100,
      semi: false,
      typescript: { singleQuote: true, semi: true },
      tsx: { jsxSingleQuote: true },
      javascript: { singleQuote: false },
      jsx: { bracketSameLine: true },
      markdown: { printWidth: 72, proseWrap: "always" as const },
    };

    expect(resolveFormatterRule("/a/app.ts", formatter)).toEqual({
      printWidth: 100,
      semi: true,
      singleQuote: true,
    });
    expect(resolveFormatterRule("/a/App.tsx", formatter)).toEqual({
      printWidth: 100,
      semi: true,
      singleQuote: true,
      jsxSingleQuote: true,
    });
    expect(resolveFormatterRule("/a/App.jsx", formatter)).toEqual({
      printWidth: 100,
      semi: false,
      singleQuote: false,
      bracketSameLine: true,
    });
    expect(resolveFormatterRule("/a/notes.md", formatter)).toEqual({
      printWidth: 72,
      semi: false,
      proseWrap: "always",
    });

    const args = buildBunFmtArgs(
      "bun",
      "App.tsx",
      { tabSize: 2, insertSpaces: true },
      { tabWidth: 4, useTabs: true, semi: false, singleQuote: true, trailingComma: "none" },
    );
    expect(args).toContain("--tab-width=4");
    expect(args).toContain("--use-tabs");
    expect(args).toContain("--no-semi");
    expect(args).toContain("--single-quote");
    expect(args).toContain("--trailing-comma=none");
  });

  test("applies per-language formatter settings when invoking bun fmt", async () => {
    const formatter = {
      singleQuote: true,
      typescript: { semi: false, trailingComma: "none" as const },
      markdown: { printWidth: 30, proseWrap: "always" as const },
    };

    const ts = await formatWithBun(
      "/a/scratch.ts",
      'const obj = { a: "hi", b: "yo" }\n',
      { tabSize: 2, insertSpaces: true },
      formatter,
    );
    expect(ts).toEqual({ ok: true, formatted: "const obj = { a: 'hi', b: 'yo' }\n" });

    const md = await formatWithBun(
      "/a/notes.md",
      "one two three four five six seven eight nine ten\n",
      { tabSize: 2, insertSpaces: true },
      formatter,
    );
    expect(md.ok).toBe(true);
    if (md.ok) {
      expect(md.formatted.split("\n").filter(Boolean).length).toBeGreaterThan(1);
    }
  });
});

describe("checkCode", () => {
  test("rewriteDiagnostics replaces temp filename (even with spaces in dir) and shifts line numbers", () => {
    const raw = [
      "/tmp/My Notes/.notes.panqe-check-123.ts(2,7): error TS2322: Type 'string' is not assignable to type 'number'.",
      "Found 1 error in 1 file, checked 1 file [3.00ms]",
    ].join("\n");
    const result = rewriteDiagnostics(raw, ".notes.panqe-check-123.ts", "notes.md", 10);
    expect(result.errors).toBe(1);
    expect(result.text).toBe(
      "notes.md(12,7): error TS2322: Type 'string' is not assignable to type 'number'.",
    );
  });

  test("checks standalone TS files and cleans up temp files", async () => {
    const file = join(dir, "scratch.ts");
    const ok = await checkCode({
      path: file,
      content: "const n: number = 42;\nconsole.log(n);\n",
      local: true,
      cursorOffset: 0,
    });
    expect(ok.ok).toBe(true);
    expect(ok.errors).toBe(0);
    expect(await readdir(dir)).toEqual([]);

    const bad = await checkCode({
      path: file,
      content: 'const n: number = "oops";\n',
      local: true,
      cursorOffset: 0,
    });
    expect(bad.ok).toBe(false);
    expect(bad.errors).toBe(1);
    expect(bad.diagnostics).toContain("scratch.ts(1,7): error TS2322");
    expect(await readdir(dir)).toEqual([]);
  });

  test("checks Markdown embedded fences and maps line numbers back to the .md file", async () => {
    const file = join(dir, "notes.md");
    const md = [
      "# Notes",
      "",
      "```ts",
      "const ok: number = 1;",
      "```",
      "",
      "```ts",
      'const bad: number = "nope";',
      "```",
      "",
    ].join("\n");

    // Cursor inside first fence: only checks first fence (passes).
    const first = await checkCode({
      path: file,
      content: md,
      local: true,
      cursorOffset: md.indexOf("const ok"),
    });
    expect(first.ok).toBe(true);
    expect(first.errors).toBe(0);

    // Cursor outside all fences: checks all runnable fences and maps line 8 accurately.
    const all = await checkCode({
      path: file,
      content: md,
      local: true,
      cursorOffset: 0,
    });
    expect(all.ok).toBe(false);
    expect(all.errors).toBe(1);
    expect(all.diagnostics).toContain("notes.md(8,7): error TS2322");
    expect(await readdir(dir)).toEqual([]);
  });

  test("checks bun:test in local and cloud Markdown without installed types", async () => {
    const content = [
      "```ts",
      'import { test, expect } from "bun:test";',
      'test("sum", () => { expect(1 + 1).toBe(2); });',
      "```",
      "",
      "```js",
      'import { expect } from "bun:test";',
      "expect(true).notARealMatcher();",
      "```",
      "After the fences",
    ].join("\n");
    const path = join(dir, "scratch.md");
    const first = await checkCode({
      path,
      content,
      local: true,
      cursorOffset: content.indexOf("import"),
    });
    expect(first.diagnostics).toBe("");
    expect(first.ok).toBe(true);
    const all = await checkCode({ path, content, local: false, cursorOffset: content.length });
    expect(all.errors).toBe(1);
    expect(all.diagnostics).toContain("scratch.md(8,14): error TS2339");
    expect(all.diagnostics).toContain("notARealMatcher");
    expect(await readdir(dir)).toEqual([]);
  });

  test("keeps project imports, compiler options and unrelated diagnostics with bun:test", async () => {
    await Bun.write(
      join(dir, "tsconfig.json"),
      JSON.stringify({ compilerOptions: { strict: true, types: [] } }),
    );
    await Bun.write(join(dir, "helper.ts"), "export const n = 1;");
    const content = [
      "```ts",
      'import { expectTypeOf } from "bun:test";',
      'import { n } from "./helper";',
      'import { value } from "unrelated-missing-package";',
      "expectTypeOf(n).toEqualTypeOf<number>();",
      "const s: string = null;",
      "```",
    ].join("\n");
    const result = await checkCode({
      path: join(dir, "scratch.md"),
      content,
      local: true,
      cursorOffset: 0,
    });
    expect(result.diagnostics).not.toContain("bun:test");
    expect(result.diagnostics).toContain("scratch.md(4,23): error TS2307");
    expect(result.diagnostics).toContain("scratch.md(6,7): error TS2322");
    expect(result.errors).toBe(2);
  });

  test("respects existing project declarations for bun:test", async () => {
    await Bun.write(
      join(dir, "custom.d.ts"),
      'declare module "bun:test" { export const test: number; }',
    );
    const result = await checkCode({
      path: join(dir, "scratch.md"),
      content: [
        "```ts",
        '/// <reference path="./custom.d.ts" />',
        'import { test } from "bun:test";',
        "const n: number = test;",
        "```",
      ].join("\n"),
      local: true,
      cursorOffset: 0,
    });
    expect(result.diagnostics).toBe("");
  });

  test("checks Bun and Node built-ins together in Markdown without a project", async () => {
    const result = await checkCode({
      path: join(dir, "scratch.md"),
      content: [
        "```ts",
        'import { file } from "bun";',
        'import { Database } from "bun:sqlite";',
        'import { FFIType } from "bun:ffi";',
        'import { readFile } from "node:fs/promises";',
        'import { join } from "path";',
        'const contents: Buffer = await readFile(join(process.cwd(), "data"));',
        'const db = new Database(":memory:");',
        'const size: number = file("data").size;',
        "const type: FFIType = FFIType.i32;",
        "```",
      ].join("\n"),
      local: true,
      cursorOffset: 0,
    });
    expect(result.diagnostics).toBe("");
    expect(await readdir(dir)).toEqual([]);
  });

  test("checks runtime globals and reports invalid calls with original line numbers", async () => {
    const check = (content: string) =>
      checkCode({
        path: join(dir, "scratch.ts"),
        content,
        local: false,
        cursorOffset: 0,
      });
    expect((await check("const version: string = Bun.version;")).diagnostics).toBe("");
    expect(
      (await check("const cwd: string = process.cwd(); const b = Buffer.alloc(1);")).diagnostics,
    ).toBe("");
    expect((await check("const v = globalThis.Bun.version;")).diagnostics).toBe("");
    expect((await check("const cwd = globalThis.process.cwd();")).diagnostics).toBe("");
    const bad = await check('import { join } from "node:path";\njoin(123);');
    expect(bad.errors).toBe(1);
    expect(bad.diagnostics).toContain("scratch.ts(2,6): error TS2345");
  });

  test("keeps installed project declarations when only Node types are missing", async () => {
    await Bun.write(
      join(dir, "tsconfig.json"),
      JSON.stringify({ compilerOptions: { types: ["bun"] } }),
    );
    await Bun.write(
      join(dir, "node_modules/@types/bun/index.d.ts"),
      'declare module "bun" { export const projectOnly: number; }',
    );
    const result = await checkCode({
      path: join(dir, "scratch.ts"),
      content:
        'import { projectOnly } from "bun"; import { join } from "node:path"; const n: number = projectOnly; join("a", "b");',
      local: true,
      cursorOffset: 0,
    });
    expect(result.diagnostics).toBe("");
  });

  test("prefers an installed Node declaration even when the checker does not load it automatically", async () => {
    await Bun.write(join(dir, "tsconfig.json"), "{}");
    await Bun.write(
      join(dir, "node_modules/@types/node/index.d.ts"),
      'declare module "node:fs" { export const readFileSync: number; }',
    );
    const result = await checkCode({
      path: join(dir, "scratch.ts"),
      content: 'import { readFileSync } from "node:fs"; const n: number = readFileSync;',
      local: true,
      cursorOffset: 0,
    });
    expect(result.diagnostics).toBe("");
  });

  test("bundled Bun works with older project Node types and still checks the snippet", async () => {
    await Bun.write(
      join(dir, "tsconfig.json"),
      JSON.stringify({ compilerOptions: { types: ["node"] } }),
    );
    await Bun.write(
      join(dir, "node_modules/@types/node/index.d.ts"),
      'declare module "node:fs" { export const readFileSync: number; }',
    );
    const result = await checkCode({
      path: join(dir, "scratch.ts"),
      content: [
        'import { expect } from "bun:test";',
        'import { readFileSync } from "node:fs";',
        "const n: number = readFileSync;",
        "expect(n).notARealMatcher();",
      ].join("\n"),
      local: true,
      cursorOffset: 0,
    });
    expect(result.errors).toBe(1);
    expect(result.diagnostics).toContain("scratch.ts(4,11): error TS2339");
  });

  test("supplies missing bun and node types requested by a project", async () => {
    await Bun.write(
      join(dir, "tsconfig.json"),
      JSON.stringify({ compilerOptions: { types: ["bun", "node"] } }),
    );
    const result = await checkCode({
      path: join(dir, "scratch.ts"),
      content:
        'import { file } from "bun"; import { readFileSync } from "node:fs"; file(readFileSync("name", "utf8"));',
      local: true,
      cursorOffset: 0,
    });
    expect(result.diagnostics).toBe("");
  });

  test("retains inherited project type roots when supplying missing runtime types", async () => {
    await Bun.write(join(dir, "types/local/index.d.ts"), "declare const projectName: string;");
    await Bun.write(
      join(dir, "base.json"),
      JSON.stringify({
        compilerOptions: { types: ["local", "node"], typeRoots: ["./types"] },
      }),
    );
    await Bun.write(join(dir, "sub/tsconfig.json"), '{"extends":"../base.json"}');
    const result = await checkCode({
      path: join(dir, "sub/docs/scratch.ts"),
      content: "const label: string = projectName + process.cwd();",
      local: true,
      cursorOffset: 0,
    });
    expect(result.diagnostics).toBe("");
  });

  test("rejects unsupported files and Markdown without JS/TS fences", async () => {
    await expect(
      checkCode({ path: join(dir, "plain.txt"), content: "hi", local: true, cursorOffset: 0 }),
    ).rejects.toThrow("can't be checked");
    await expect(
      checkCode({
        path: join(dir, "empty.md"),
        content: "# Just prose\n",
        local: true,
        cursorOffset: 0,
      }),
    ).rejects.toThrow("No checkable JS/TS code blocks");
  });

  test("falls back cleanly when an ancestor tsconfig.json uses removed TS5 options", async () => {
    await Bun.write(
      join(dir, "tsconfig.json"),
      JSON.stringify({ compilerOptions: { baseUrl: "." } }),
    );
    const file = join(dir, "scratch.ts");
    const res = await checkCode({
      path: file,
      content: 'const n: number = "bad";\n',
      local: true,
      cursorOffset: 0,
    });
    expect(res.ok).toBe(false);
    expect(res.errors).toBe(1);
    expect(res.diagnostics).toContain("scratch.ts(1,7): error TS2322");
  });
});
