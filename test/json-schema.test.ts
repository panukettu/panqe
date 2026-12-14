import { describe, expect, test } from "bun:test";
import { CompletionContext, type Completion } from "@codemirror/autocomplete";
import { json } from "@codemirror/lang-json";
import { EditorState, type TransactionSpec } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";
import {
  activeJsonSchema,
  analyzeJsonCursor,
  jsonSchemaCompletionSource,
} from "../src/mainview/json-schema";
import {
  BUILTIN_JSON_SCHEMAS,
  builtInJsonSchemaLoader,
  collectPropertySuggestions,
  collectValueSuggestions,
  createJsonSchemaRegistry,
  extractDeclaredSchemaUri,
  formatSchemaHover,
  resolveSchemaAtPath,
  type JsonSchema,
} from "../src/shared/json-schema";

const DEPRECATED_SCHEMA: JsonSchema = {
  type: "object",
  properties: {
    old: { type: "string", deprecated: true },
    current: { type: "string" },
  },
};

const completeAt = (docWithCursor: string, schema: JsonSchema, explicit = false) => {
  const pos = docWithCursor.indexOf("|");
  if (pos === -1) throw new Error("Missing | cursor marker");
  const doc = docWithCursor.slice(0, pos) + docWithCursor.slice(pos + 1);
  const state = EditorState.create({
    doc,
    selection: { anchor: pos },
    extensions: [json(), activeJsonSchema.init(() => schema)],
  });
  const ctx = new CompletionContext(state, pos, explicit);
  return {
    state,
    pos,
    analysis: analyzeJsonCursor(state, pos, explicit),
    result: jsonSchemaCompletionSource(ctx),
  };
};

describe("JSON Schema extraction and pluggable registry", () => {
  test("extractDeclaredSchemaUri parses top-level $schema even on incomplete JSON and ignores nested ones", () => {
    expect(
      extractDeclaredSchemaUri(
        '{\n  "$schema": "https://raw.githubusercontent.com/panukettu/panqe/main/schemas/settings.schema.json",\n  "theme": ',
      ),
    ).toBe("https://raw.githubusercontent.com/panukettu/panqe/main/schemas/settings.schema.json");

    // Nested "$schema" inside a child object must not be mistaken for root "$schema".
    expect(
      extractDeclaredSchemaUri('{\n  "nested": { "$schema": "https://example.com/a.json" }\n}'),
    ).toBeUndefined();
    expect(extractDeclaredSchemaUri("not json")).toBeUndefined();
  });

  test("builtInJsonSchemaLoader matches docKind, filenames, and bundled $schema URIs", () => {
    expect(builtInJsonSchemaLoader({ path: "/tmp/custom.json", docKind: "settings" })).toBe(
      BUILTIN_JSON_SCHEMAS.settings,
    );
    expect(builtInJsonSchemaLoader({ path: "/tmp/custom.json", docKind: "keybindings" })).toBe(
      BUILTIN_JSON_SCHEMAS.keybindings,
    );
    expect(builtInJsonSchemaLoader({ path: "/tmp/custom.json", docKind: "snips" })).toBe(
      BUILTIN_JSON_SCHEMAS.snips,
    );
    expect(builtInJsonSchemaLoader({ path: "/Users/me/.config/panqe/providers.json" })).toBe(
      BUILTIN_JSON_SCHEMAS.providers,
    );
    expect(
      builtInJsonSchemaLoader({
        path: "/tmp/scratch.json",
        declaredSchema:
          "https://raw.githubusercontent.com/panukettu/panqe/main/schemas/settings.schema.json",
      }),
    ).toBe(BUILTIN_JSON_SCHEMAS.settings);
    expect(builtInJsonSchemaLoader({ path: "/tmp/scratch.json" })).toBeUndefined();
  });

  test("registry cleanly falls through to an async loader for arbitrary $schema URIs (Tier 2 seam)", async () => {
    const customSchema: JsonSchema = {
      type: "object",
      properties: { compilerOptions: { type: "object" } },
    };
    const asyncLoader = async (ctx: { declaredSchema?: string }) =>
      ctx.declaredSchema === "https://json.schemastore.org/tsconfig" ? customSchema : undefined;

    const registry = createJsonSchemaRegistry([builtInJsonSchemaLoader, asyncLoader]);

    // Built-in still resolves synchronously.
    expect(registry.resolveSync({ path: "/x/settings.json", docKind: "settings" })).toBe(
      BUILTIN_JSON_SCHEMAS.settings,
    );

    // Non-builtin $schema returns undefined synchronously, then resolves via async loader.
    const ctx = {
      path: "/x/tsconfig.json",
      declaredSchema: "https://json.schemastore.org/tsconfig",
    };
    expect(registry.resolveSync(ctx)).toBeUndefined();
    expect(await registry.resolve(ctx)).toBe(customSchema);
  });
});

describe("JSON Schema path resolution and suggestions", () => {
  test("resolves nested properties, unions, $ref/$defs, allOf, and arrays (with cycle safety)", () => {
    const schema: JsonSchema = {
      type: "object",
      $defs: {
        item: {
          type: "object",
          properties: {
            kind: { type: "string", enum: ["a", "b"] },
            self: { $ref: "#/$defs/item" },
          },
        },
        extra: {
          properties: {
            flag: { type: "boolean", default: true },
          },
        },
      },
      allOf: [{ $ref: "#/$defs/extra" }],
      properties: {
        items: { type: "array", items: { $ref: "#/$defs/item" } },
      },
    };

    const rootProps = collectPropertySuggestions(
      resolveSchemaAtPath(schema, []),
      schema,
      new Set(),
    ).map((p) => p.key);
    expect(rootProps).toEqual(["items", "flag"]);

    const itemKind = collectValueSuggestions(
      resolveSchemaAtPath(schema, ["items", 0, "kind"]),
      true,
    ).map((v) => v.label);
    expect(itemKind).toEqual(["a", "b"]);

    // Cyclic $ref resolves cleanly without infinite recursion.
    const nestedSelf = resolveSchemaAtPath(schema, ["items", 0, "self", "kind"]);
    expect(collectValueSuggestions(nestedSelf, true).map((v) => v.label)).toEqual(["a", "b"]);
  });

  test("formatSchemaHover extracts type, description, default, and deprecated metadata", () => {
    const hover = formatSchemaHover(
      "runOnSave",
      resolveSchemaAtPath(BUILTIN_JSON_SCHEMAS.settings, ["runOnSave"]),
    );
    expect(hover).toMatchObject({
      title: "runOnSave",
      type: 'boolean | "outputOpen"',
      defaultText: '"outputOpen"',
    });
    expect(hover?.description).toContain("Run runnable files");

    const depHover = formatSchemaHover("old", resolveSchemaAtPath(DEPRECATED_SCHEMA, ["old"]));
    expect(depHover?.deprecated).toBe(true);
  });
});

describe("CodeMirror JSON Schema completion integration", () => {
  test("suggests root and nested settings.json properties while excluding existing keys", () => {
    const { result } = completeAt(
      '{\n  "theme": "overload-violet",\n  "|"\n}',
      BUILTIN_JSON_SCHEMAS.settings,
    );
    expect(result).not.toBeNull();
    const labels = result!.options.map((o) => o.label);
    expect(labels).toContain("autoSave");
    expect(labels).toContain("editor");
    expect(labels).not.toContain("theme");

    // Deprecated keys are sorted after active keys.
    const deprecated = completeAt('{\n  "|"\n}', DEPRECATED_SCHEMA).result!.options;
    expect(deprecated.map((o) => o.label)).toEqual(["current", "old"]);

    const nested = completeAt(
      '{\n  "editor": {\n    "fontSize": 13,\n    "|"\n  }\n}',
      BUILTIN_JSON_SCHEMAS.settings,
    );
    const nestedLabels = nested.result!.options.map((o) => o.label);
    expect(nestedLabels).toContain("cursorStyle");
    expect(nestedLabels).toContain("jumpMode");
    expect(nestedLabels).not.toContain("fontSize");
  });

  test("suggests enum, boolean, null, const, and default values in value positions", () => {
    const themeRes = completeAt('{\n  "theme": "over|"\n}', BUILTIN_JSON_SCHEMAS.settings);
    expect(themeRes.result!.options.map((o) => o.label)).toContain("overload-violet");
    expect(themeRes.result!.options.map((o) => o.label)).toContain("overload-abyss");

    const runOnSaveRes = completeAt('{\n  "runOnSave": |\n}', BUILTIN_JSON_SCHEMAS.settings, true);
    expect(runOnSaveRes.result!.options.map((o) => o.label)).toEqual([
      "true",
      "false",
      "outputOpen",
    ]);

    // Inside quotes for runOnSave, only string values are suggested (no raw booleans).
    const runOnSaveStr = completeAt('{\n  "runOnSave": "|"\n}', BUILTIN_JSON_SCHEMAS.settings);
    expect(runOnSaveStr.result!.options.map((o) => o.label)).toEqual(["outputOpen"]);

    // keybindings.json suggests action keys and their default shortcut strings.
    const kbKey = completeAt('{\n  "|"\n}', BUILTIN_JSON_SCHEMAS.keybindings);
    expect(kbKey.result!.options.map((o) => o.label)).toContain("file.save");

    const kbVal = completeAt('{\n  "file.save": "|"\n}', BUILTIN_JSON_SCHEMAS.keybindings);
    expect(kbVal.result!.options.map((o) => o.label)).toEqual(["Cmd+S"]);

    // snips.json resolves by filename and suggests info, scopes, text inside any snippet entry.
    expect(builtInJsonSchemaLoader({ path: "/Users/pk/.panqe/snips.json" })).toBe(
      BUILTIN_JSON_SCHEMAS.snips,
    );
    const snipProps = completeAt('{\n  "afn": {\n    "|"\n  }\n}', BUILTIN_JSON_SCHEMAS.snips);
    expect(snipProps.result!.options.map((o) => o.label).sort()).toEqual([
      "info",
      "scopes",
      "text",
    ]);
  });

  test("disambiguates providers.json oneOf object branches using sibling keys", () => {
    const direct = completeAt(
      '{\n  "gdrive": {\n    "client_id": "abc",\n    "|"\n  }\n}',
      BUILTIN_JSON_SCHEMAS.providers,
    );
    expect(direct.result!.options.map((o) => o.label)).toEqual(["client_secret"]);

    const installed = completeAt(
      '{\n  "gdrive": {\n    "installed": {\n      "|"\n    }\n  }\n}',
      BUILTIN_JSON_SCHEMAS.providers,
    );
    expect(installed.result!.options.map((o) => o.label)).toEqual(["client_id", "client_secret"]);
  });

  test("detects existing colons and avoids completing outside closing quotes", () => {
    const editingKey = completeAt('{\n  "th|": "overload"\n}', BUILTIN_JSON_SCHEMAS.settings);
    expect(editingKey.analysis?.kind).toBe("property");
    if (editingKey.analysis?.kind === "property") {
      expect(editingKey.analysis.hasColon).toBe(true);
    }

    const afterQuote = completeAt('{\n  "theme": "overload"|\n}', BUILTIN_JSON_SCHEMAS.settings);
    expect(afterQuote.result).toBeNull();
  });

  test("applying completions inserts clean JSON scaffolds and never leaves stray quotes", () => {
    const applyOption = (
      docWithCursor: string,
      schema: JsonSchema,
      label: string,
      explicit = false,
      typedExtra = "",
    ) => {
      const { state: initial, result } = completeAt(docWithCursor, schema, explicit);
      expect(result).not.toBeNull();
      const option = result!.options.find((o) => o.label === label) as Completion | undefined;
      expect(option).toBeDefined();

      // Simulate user typing extra filter characters while the completion popup stays open.
      let state = initial;
      let to = result!.to ?? result!.from;
      if (typedExtra) {
        const pos = initial.selection.main.head;
        state = state.update({ changes: { from: pos, to: pos, insert: typedExtra } }).state;
        to += typedExtra.length;
      }

      const fakeView = {
        get state() {
          return state;
        },
        dispatch(spec: TransactionSpec) {
          state = state.update(spec).state;
        },
      } as unknown as EditorView;

      const applyFn = option!.apply;
      expect(typeof applyFn).toBe("function");
      if (typeof applyFn === "function") {
        applyFn(fakeView, option!, result!.from, to);
      }
      const head = state.selection.main.head;
      const text = state.doc.toString();
      return `${text.slice(0, head)}|${text.slice(head)}`;
    };

    // Property scaffold for string enum, even after typing filter chars inside `""`.
    expect(applyOption('{"|"}', BUILTIN_JSON_SCHEMAS.settings, "theme", false, "th")).toBe(
      '{"theme": "|"}',
    );
    // Property scaffold for nested object.
    expect(applyOption('{"|"}', BUILTIN_JSON_SCHEMAS.settings, "editor")).toBe('{"editor": {|}}');
    // Editing an existing property key preserves `: value`.
    expect(applyOption('{"th|": "overload-violet"}', BUILTIN_JSON_SCHEMAS.settings, "theme")).toBe(
      '{"theme|": "overload-violet"}',
    );
    // Completing string enum value steps past closing quote cleanly.
    expect(applyOption('{"theme": "ov|"}', BUILTIN_JSON_SCHEMAS.settings, "overload-violet")).toBe(
      '{"theme": "overload-violet"|}',
    );
    // Completing unquoted boolean value inserts literal boolean.
    expect(applyOption('{"autoSave": |}', BUILTIN_JSON_SCHEMAS.settings, "true", true)).toBe(
      '{"autoSave": true|}',
    );
  });
});
