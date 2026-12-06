import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { snippet } from "@codemirror/autocomplete";
import { EditorState } from "@codemirror/state";
import {
  ensureLocalSnipsFile,
  loadSnipsFromSources,
  localSnipsPath,
  readLocalSnipsText,
} from "../src/bun/snips";
import {
  compileVscodeSnippet,
  loadMergedSnips,
  markdownFenceScopeAt,
  mergeSnips,
  parseSnips,
  SNIPS_SCHEMA_URL,
  snipsForContext,
} from "../src/shared/snips";

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "panqe-snips-test-"));
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe("snips.json parsing and layer merging", () => {
  test("parses string and array bodies, normalizes scopes, and ignores $schema", () => {
    const parsed = parseSnips(
      JSON.stringify({
        $schema: SNIPS_SCHEMA_URL,
        afn: {
          info: "Arrow function",
          scopes: [".TS", "js"],
          text: "const ${1:name} = (${2:args}) => {\n  $0\n}",
        },
        todo: {
          text: ["- [ ] $1", "$0"],
        },
        mdonly: {
          scopes: "md",
          text: "## $1",
        },
      }),
    );

    expect(parsed["afn"]).toEqual({
      info: "Arrow function",
      scopes: ["ts", "js"],
      text: "const ${1:name} = (${2:args}) => {\n  $0\n}",
    });
    expect(parsed["todo"]).toEqual({
      scopes: ["*"],
      text: "- [ ] $1\n$0",
    });
    expect(parsed["mdonly"]).toEqual({
      scopes: ["md"],
      text: "## $1",
    });
  });

  test("rejects malformed snips.json entries cleanly", () => {
    expect(() => parseSnips("{bad")).toThrow("not valid JSON");
    expect(() => parseSnips("[]")).toThrow("must be a JSON object");
    expect(() => parseSnips('{"afn": {}}')).toThrow('missing required "text"');
    expect(() => parseSnips('{"afn": {"text": 123}}')).toThrow("must be a string or an array");
    expect(() => parseSnips('{"afn": {"text": "x", "scopes": [1]}}')).toThrow("must be strings");
    expect(() => parseSnips('{"afn": {"text": "x", "info": 42}}')).toThrow("must be a string");
  });

  test("merges in precedence order: gdrive -> r2 -> local (local wins, then r2, then gdrive)", () => {
    const gdrive = parseSnips(
      JSON.stringify({
        sharedAll: { text: "from-gdrive" },
        sharedCloud: { text: "from-gdrive" },
        onlyGdrive: { text: "gdrive-only" },
      }),
    );
    const r2 = parseSnips(
      JSON.stringify({
        sharedAll: { text: "from-r2" },
        sharedCloud: { text: "from-r2" },
        onlyR2: { text: "r2-only" },
      }),
    );
    const local = parseSnips(
      JSON.stringify({
        sharedAll: { text: "from-local" },
        onlyLocal: { text: "local-only" },
      }),
    );

    const merged = mergeSnips(gdrive, r2, local);
    expect(merged["sharedAll"]?.text).toBe("from-local");
    expect(merged["sharedCloud"]?.text).toBe("from-r2");
    expect(merged["onlyGdrive"]?.text).toBe("gdrive-only");
    expect(merged["onlyR2"]?.text).toBe("r2-only");
    expect(merged["onlyLocal"]?.text).toBe("local-only");
  });

  test("loadMergedSnips reports broken layers without dropping valid layers", () => {
    const state = loadMergedSnips([
      { source: "gdrive", text: JSON.stringify({ g: { text: "ok-g" } }) },
      { source: "r2", text: "{broken" },
      { source: "local", text: JSON.stringify({ l: { text: "ok-l" } }) },
    ]);
    expect(state.snips["g"]?.text).toBe("ok-g");
    expect(state.snips["l"]?.text).toBe("ok-l");
    expect(state.error).toContain("snips.json (r2)");
  });

  test("loadSnipsFromSources loads local file, merges cloud layers in order, and tolerates offline cloud", async () => {
    const file = localSnipsPath(dir, "/unused");
    await ensureLocalSnipsFile(file);
    const seeded = JSON.parse((await readLocalSnipsText(file)) ?? "{}") as Record<string, unknown>;
    expect(seeded["$schema"]).toBe(SNIPS_SCHEMA_URL);

    await Bun.write(
      file,
      JSON.stringify({
        both: { text: "local-wins" },
        localOnly: { text: "local" },
      }),
    );

    const state = await loadSnipsFromSources({
      readGdrive: async () =>
        JSON.stringify({ both: { text: "gdrive" }, cloud: { text: "gdrive" } }),
      readR2: async () => JSON.stringify({ both: { text: "r2" }, cloud: { text: "r2-wins" } }),
      readLocal: () => readLocalSnipsText(file),
    });
    expect(state.error).toBeUndefined();
    expect(state.snips["both"]?.text).toBe("local-wins");
    expect(state.snips["cloud"]?.text).toBe("r2-wins");
    expect(state.snips["localOnly"]?.text).toBe("local");

    // Offline cloud throws -> local snips still load with no error.
    const offline = await loadSnipsFromSources({
      readGdrive: async () => {
        throw new Error("network down");
      },
      readR2: async () => {
        throw new Error("timeout");
      },
      readLocal: () => readLocalSnipsText(file),
    });
    expect(offline.error).toBeUndefined();
    expect(offline.snips["both"]?.text).toBe("local-wins");
  });
});

describe("snips scoping and Markdown fenced code blocks", () => {
  test("filters global (*) and extension-scoped snippets accurately", () => {
    const snips = parseSnips(
      JSON.stringify({
        glob: { text: "global" },
        afn: { scopes: ["ts", "js"], text: "() => {}" },
        hdr: { scopes: ["md"], text: "# $1" },
      }),
    );

    expect(
      snipsForContext(snips, "/tmp/demo.ts")
        .map((s) => s.prefix)
        .sort(),
    ).toEqual(["afn", "glob"]);
    expect(
      snipsForContext(snips, "/tmp/demo.md")
        .map((s) => s.prefix)
        .sort(),
    ).toEqual(["glob", "hdr"]);
    expect(
      snipsForContext(snips, "/tmp/demo.md", "ts")
        .map((s) => s.prefix)
        .sort(),
    ).toEqual(["afn", "glob", "hdr"]);
  });

  test("detects enclosing Markdown fence language at cursor position", () => {
    const md = ["# Notes", "", "```ts", "afn", "```", "", "plain text"].join("\n");
    const insidePos = md.indexOf("afn") + 3;
    const outsidePos = md.indexOf("plain text") + 2;
    const fenceLinePos = md.indexOf("```ts") + 4;

    expect(markdownFenceScopeAt(md, insidePos)).toBe("ts");
    expect(markdownFenceScopeAt(md, outsidePos)).toBeUndefined();
    expect(markdownFenceScopeAt(md, fenceLinePos)).toBeUndefined();
  });
});

describe("VS Code snippet syntax compiler and CodeMirror expansion", () => {
  const applyTemplate = (doc: string, from: number, to: number, template: string) => {
    let state = EditorState.create({
      doc,
      selection: { anchor: to },
      extensions: [EditorState.allowMultipleSelections.of(true)],
    });
    const compiled = compileVscodeSnippet(template, {
      path: "/Users/pk/projects/my-widget.ts",
      lineNumber: 4,
      currentLine: doc,
      currentWord: "afn",
      clipboard: "copiedValue",
      now: new Date(2026, 11, 6, 9, 5, 3),
    });
    const run = snippet(compiled.cmTemplate);
    run(
      {
        state,
        dispatch: (tr) => {
          state = tr.state;
        },
      },
      null,
      from,
      to,
    );
    return {
      text: state.doc.toString(),
      selection: state.selection.ranges.map((r) => ({ from: r.from, to: r.to })),
      compiled,
    };
  };

  test("expands tabstops, defaults, mirrored fields, and final $0", () => {
    const res = applyTemplate(
      "afn",
      0,
      3,
      "const ${1:name} = (${2:args}) => {\n  console.log($1);\n  $0\n}",
    );
    expect(res.text).toBe("const name = (args) => {\n  console.log(name);\n  \n}");
    // Tabstop 1 appears twice -> multi-cursor mirrored selection on both "name" occurrences!
    expect(res.selection).toHaveLength(2);
    expect(res.text.slice(res.selection[0]!.from, res.selection[0]!.to)).toBe("name");
    expect(res.text.slice(res.selection[1]!.from, res.selection[1]!.to)).toBe("name");
  });

  test("supports choice placeholders (${1|a,b,c|}) and preserves literal JS template strings", () => {
    const res = applyTemplate(
      "log",
      0,
      3,
      "console.${1|log,warn,error|}(`value: \\${${2:item}}`)$0",
    );
    expect(res.text).toBe("console.log(`value: ${item}`)");
    expect(res.compiled.choicesByField.get(0)).toEqual(["log", "warn", "error"]);
    expect(res.text.slice(res.selection[0]!.from, res.selection[0]!.to)).toBe("log");
  });

  test("expands VS Code variables and regex case transforms", () => {
    const res = applyTemplate(
      "comp",
      0,
      4,
      '$LINE_COMMENT $TM_FILENAME ($CURRENT_YEAR-$CURRENT_MONTH-$CURRENT_DATE)\nexport class ${TM_FILENAME_BASE/(.*)/${1:/pascalcase}/} {\n  clip = "$CLIPBOARD";\n  $0\n}',
    );
    expect(res.text).toBe(
      '// my-widget.ts (2026-12-06)\nexport class MyWidget {\n  clip = "copiedValue";\n  \n}',
    );
  });

  test("appends implicit $0 when tabstops exist without an explicit $0", () => {
    const compiled = compileVscodeSnippet("hello ${1:world}");
    expect(compiled.cmTemplate).toBe("hello ${1:world}${0}");
    expect(compiled.fieldCount).toBe(2);
  });
});
