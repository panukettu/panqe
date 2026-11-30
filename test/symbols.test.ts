import { describe, expect, test } from "bun:test";
import { extractSymbols } from "../src/shared/symbols";

describe("extractSymbols", () => {
  test("extracts headings and code fences from Markdown while skipping headings inside fences", () => {
    const md = [
      "# Overview",
      "",
      "```sh",
      "# not a heading",
      "echo hi",
      "```",
      "",
      "## Details",
      "### Sub-item",
    ].join("\n");

    expect(extractSymbols("/notes/scratch.md", md)).toEqual([
      { name: "Overview", kind: "heading", line: 1, depth: 0, detail: "h1" },
      { name: "sh block", kind: "code", line: 3, depth: 1, detail: "fence" },
      { name: "Details", kind: "heading", line: 8, depth: 1, detail: "h2" },
      { name: "Sub-item", kind: "heading", line: 9, depth: 2, detail: "h3" },
    ]);
  });

  test("extracts functions, types, classes, and tests from TypeScript", () => {
    const ts = [
      "export type User = { id: string };",
      "export interface Store {}",
      "export class App {}",
      "export async function run() {}",
      "const helper = (x: number) => x + 1;",
      'describe("suite", () => {',
      '  it("works", () => {});',
      "});",
    ].join("\n");

    expect(extractSymbols("/src/app.ts", ts)).toEqual([
      { name: "User", kind: "type", line: 1, depth: 0, detail: "type" },
      { name: "Store", kind: "interface", line: 2, depth: 0, detail: "interface" },
      { name: "App", kind: "class", line: 3, depth: 0, detail: "class" },
      { name: "run", kind: "function", line: 4, depth: 0, detail: "fn" },
      { name: "helper", kind: "function", line: 5, depth: 0, detail: "fn" },
      { name: "suite", kind: "test", line: 6, depth: 0, detail: "describe" },
      { name: "works", kind: "test", line: 7, depth: 1, detail: "it" },
    ]);
  });

  test("extracts top-level and 1st-level keys from JSON", () => {
    const json = JSON.stringify(
      {
        theme: "overload-violet",
        editor: {
          fontSize: 13,
          padding: { top: 6 },
        },
      },
      null,
      2,
    );

    expect(extractSymbols("/settings.json", json)).toEqual([
      { name: "theme", kind: "key", line: 2, depth: 0, detail: "key" },
      { name: "editor", kind: "key", line: 3, depth: 0, detail: "key" },
      { name: "fontSize", kind: "key", line: 4, depth: 1, detail: "key" },
      { name: "padding", kind: "key", line: 5, depth: 1, detail: "key" },
    ]);
  });
});
