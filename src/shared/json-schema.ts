import keybindingsSchemaJson from "../../schemas/keybindings.schema.json";
import providersSchemaJson from "../../schemas/providers.schema.json";
import settingsSchemaJson from "../../schemas/settings.schema.json";
import snipsSchemaJson from "../../schemas/snips.schema.json";
import { fileName } from "./cloud";
import type { DocKind } from "./types";

export type JsonSchemaType =
  | "object"
  | "array"
  | "string"
  | "number"
  | "integer"
  | "boolean"
  | "null";

/** Draft-07 / 2020-12 JSON Schema subset used for autocomplete and hover documentation. */
export type JsonSchema = {
  $id?: string;
  $schema?: string;
  $ref?: string;
  $defs?: Record<string, JsonSchema>;
  definitions?: Record<string, JsonSchema>;
  title?: string;
  description?: string;
  type?: JsonSchemaType | readonly JsonSchemaType[];
  properties?: Record<string, JsonSchema>;
  additionalProperties?: boolean | JsonSchema;
  required?: readonly string[];
  enum?: readonly unknown[];
  const?: unknown;
  default?: unknown;
  deprecated?: boolean;
  items?: JsonSchema | readonly JsonSchema[];
  oneOf?: readonly JsonSchema[];
  anyOf?: readonly JsonSchema[];
  allOf?: readonly JsonSchema[];
};

export type JsonPathSegment = string | number;

/** Metadata passed to schema loaders when resolving a JSON document's active schema. */
export type JsonSchemaContext = {
  path: string;
  docKind?: DocKind;
  /** Top-level `"$schema"` string declared inside the JSON file, if present. */
  declaredSchema?: string;
};

/**
 * Pluggable schema loader. Sync return values apply immediately without flicker;
 * async loaders (e.g. a future Bun RPC fetching remote/local `$schema` URIs) resolve
 * and dispatch into the editor state asynchronously.
 */
export type JsonSchemaLoader = (
  ctx: JsonSchemaContext,
) => JsonSchema | undefined | Promise<JsonSchema | undefined>;

export type JsonSchemaRegistry = {
  /** Fast synchronous resolution (e.g. bundled schemas). */
  resolveSync: (ctx: JsonSchemaContext) => JsonSchema | undefined;
  /** Full resolution across both sync and async loaders, first match wins. */
  resolve: (ctx: JsonSchemaContext) => Promise<JsonSchema | undefined>;
};

export type PropertySuggestion = {
  key: string;
  schema: JsonSchema;
  required: boolean;
  deprecated: boolean;
  detail?: string;
  info?: string;
  /** Preferred value scaffold when inserting a new property without an existing colon. */
  scaffold: "string" | "object" | "array" | "value";
  /** True when the value position immediately offers useful enum/const/boolean/default completions. */
  triggerValueCompletion: boolean;
};

export type ValueSuggestion = {
  /** Human-readable completion label used for filtering (unquoted for strings). */
  label: string;
  /** Exact JSON representation to insert when outside quotes (e.g. `"overload"` or `true`). */
  jsonText: string;
  /** Inner unquoted text to insert when the cursor is already inside a JSON string literal. */
  stringText?: string;
  kind: "enum" | "const" | "boolean" | "null" | "default";
  detail?: string;
  info?: string;
  boost?: number;
};

export const BUILTIN_JSON_SCHEMAS = {
  settings: settingsSchemaJson as unknown as JsonSchema,
  keybindings: keybindingsSchemaJson as unknown as JsonSchema,
  providers: providersSchemaJson as unknown as JsonSchema,
  snips: snipsSchemaJson as unknown as JsonSchema,
} as const;

const BUILTIN_SCHEMA_BY_ID = new Map<string, JsonSchema>();
const BUILTIN_SCHEMA_BY_SUFFIX = new Map<string, JsonSchema>();

for (const schema of Object.values(BUILTIN_JSON_SCHEMAS)) {
  if (schema.$id) {
    BUILTIN_SCHEMA_BY_ID.set(schema.$id, schema);
    const suffix = schema.$id.split("/").pop();
    if (suffix) BUILTIN_SCHEMA_BY_SUFFIX.set(suffix.toLowerCase(), schema);
  }
}

const BUILTIN_SCHEMA_BY_FILENAME: Record<string, JsonSchema> = {
  "settings.json": BUILTIN_JSON_SCHEMAS.settings,
  "keybindings.json": BUILTIN_JSON_SCHEMAS.keybindings,
  "providers.json": BUILTIN_JSON_SCHEMAS.providers,
  "snips.json": BUILTIN_JSON_SCHEMAS.snips,
};

/**
 * Extract the top-level `"$schema": "..."` URI from a JSON document, tolerating incomplete
 * or invalid JSON while the user is actively typing.
 */
export const extractDeclaredSchemaUri = (text: string): string | undefined => {
  // Scan only top-level depth (depth 1 inside the root `{ ... }`) so nested `"$schema"` keys are ignored.
  let i = 0;
  const n = text.length;
  const skipWs = () => {
    while (i < n && (text[i] === " " || text[i] === "\t" || text[i] === "\n" || text[i] === "\r")) {
      i++;
    }
  };
  const readString = (): string | undefined => {
    if (text[i] !== '"') return undefined;
    const start = i;
    i++;
    while (i < n) {
      const ch = text[i];
      if (ch === "\\") {
        i += 2;
        continue;
      }
      if (ch === '"') {
        i++;
        try {
          return JSON.parse(text.slice(start, i)) as string;
        } catch {
          return text.slice(start + 1, i - 1);
        }
      }
      if (ch === "\n" || ch === "\r") return undefined;
      i++;
    }
    return undefined;
  };

  skipWs();
  if (text[i] !== "{") return undefined;
  i++;
  let depth = 1;
  while (i < n && depth > 0) {
    skipWs();
    const ch = text[i];
    if (ch === '"') {
      const str = readString();
      if (str === undefined) return undefined;
      if (depth === 1 && str === "$schema") {
        skipWs();
        if (text[i] === ":") {
          i++;
          skipWs();
          const uri = readString();
          return uri?.trim() || undefined;
        }
      }
      continue;
    }
    if (ch === "{" || ch === "[") depth++;
    else if (ch === "}" || ch === "]") depth--;
    i++;
  }
  return undefined;
};

/** Built-in loader for panqe's bundled schemas (matches `$schema`, `docKind`, or config filename). */
export const builtInJsonSchemaLoader: JsonSchemaLoader = (ctx) => {
  if (ctx.declaredSchema) {
    const uri = ctx.declaredSchema.trim();
    const exact = BUILTIN_SCHEMA_BY_ID.get(uri);
    if (exact) return exact;
    const normalized = uri.replace(/[?#].*$/, "");
    const tail = normalized.split("/").pop()?.toLowerCase();
    if (tail && BUILTIN_SCHEMA_BY_SUFFIX.has(tail)) {
      return BUILTIN_SCHEMA_BY_SUFFIX.get(tail);
    }
    // An explicit non-builtin `$schema` was declared: let downstream loaders (e.g. remote/local
    // `$schema` loader) handle it instead of forcing a filename fallback.
    if (ctx.docKind !== "settings" && ctx.docKind !== "keybindings" && ctx.docKind !== "snips") {
      return undefined;
    }
  }

  if (ctx.docKind === "settings") return BUILTIN_JSON_SCHEMAS.settings;
  if (ctx.docKind === "keybindings") return BUILTIN_JSON_SCHEMAS.keybindings;
  if (ctx.docKind === "snips") return BUILTIN_JSON_SCHEMAS.snips;

  const base = fileName(ctx.path).toLowerCase();
  return BUILTIN_SCHEMA_BY_FILENAME[base];
};

const isPromiseLike = <T>(value: T | Promise<T>): value is Promise<T> =>
  typeof value === "object" && value !== null && "then" in value;

/**
 * Create a layered JSON Schema registry. Loaders are tried in order; first defined schema wins.
 * Future Tier-2 remote/local `$schema` loading simply appends an async loader here.
 */
export const createJsonSchemaRegistry = (
  loaders: readonly JsonSchemaLoader[],
): JsonSchemaRegistry => ({
  resolveSync: (ctx) => {
    for (const loader of loaders) {
      const res = loader(ctx);
      if (res && !isPromiseLike(res)) return res;
    }
    return undefined;
  },
  resolve: async (ctx) => {
    for (const loader of loaders) {
      const res = await loader(ctx);
      if (res) return res;
    }
    return undefined;
  },
});

export const defaultJsonSchemaRegistry = createJsonSchemaRegistry([builtInJsonSchemaLoader]);

/** Resolve an internal JSON Pointer `$ref` (`#/...`) against `root`. */
export const resolveJsonPointer = (root: JsonSchema, ref: string): JsonSchema | undefined => {
  if (!ref.startsWith("#")) return undefined;
  if (ref === "#" || ref === "#/") return root;
  const parts = ref
    .slice(2)
    .split("/")
    .map((part) => part.replace(/~1/g, "/").replace(/~0/g, "~"));
  let current: unknown = root;
  for (const part of parts) {
    if (typeof current !== "object" || current === null) return undefined;
    current = (current as Record<string, unknown>)[part];
  }
  return typeof current === "object" && current !== null ? (current as JsonSchema) : undefined;
};

const mergeSchemas = (base: JsonSchema, overlay: JsonSchema): JsonSchema => {
  const mergedProperties =
    base.properties || overlay.properties
      ? { ...base.properties, ...overlay.properties }
      : undefined;
  const mergedRequired =
    base.required || overlay.required
      ? [...new Set([...(base.required ?? []), ...(overlay.required ?? [])])]
      : undefined;
  return {
    ...base,
    ...overlay,
    ...(mergedProperties && { properties: mergedProperties }),
    ...(mergedRequired && { required: mergedRequired }),
  };
};

/**
 * Expand `$ref`, `allOf`, `oneOf`, and `anyOf` into concrete candidate schema branches,
 * guarding against cyclic `$ref`s.
 */
export const expandSchemaBranches = (
  schema: JsonSchema,
  root: JsonSchema,
  visited = new Set<JsonSchema>(),
): JsonSchema[] => {
  if (visited.has(schema)) return [];
  const nextVisited = new Set(visited);
  nextVisited.add(schema);

  let current = schema;
  if (current.$ref) {
    const target = resolveJsonPointer(root, current.$ref);
    if (target) {
      const { $ref: _ignored, ...rest } = current;
      current = mergeSchemas(target, rest);
    }
  }

  let branches: JsonSchema[] = [current];

  if (current.allOf?.length) {
    const { allOf, ...own } = current;
    let combined: JsonSchema[] = [own];
    for (const part of allOf) {
      const partBranches = expandSchemaBranches(part, root, nextVisited);
      const next: JsonSchema[] = [];
      for (const left of combined) {
        for (const right of partBranches) {
          next.push(mergeSchemas(left, right));
        }
      }
      combined = next.length ? next : combined;
    }
    branches = combined;
  }

  const out: JsonSchema[] = [];
  for (const branch of branches) {
    const union = [...(branch.oneOf ?? []), ...(branch.anyOf ?? [])];
    if (union.length > 0) {
      const { oneOf: _one, anyOf: _any, ...parentMeta } = branch;
      for (const variant of union) {
        const expandedVariants = expandSchemaBranches(variant, root, nextVisited);
        for (const expanded of expandedVariants) {
          out.push(
            mergeSchemas(
              {
                ...(parentMeta.title && { title: parentMeta.title }),
                ...(parentMeta.description && { description: parentMeta.description }),
                ...(parentMeta.default !== undefined && { default: parentMeta.default }),
                ...(parentMeta.deprecated && { deprecated: parentMeta.deprecated }),
                ...(parentMeta.properties && { properties: parentMeta.properties }),
                ...(parentMeta.required && { required: parentMeta.required }),
              },
              expanded,
            ),
          );
        }
      }
    } else {
      out.push(branch);
    }
  }
  return out;
};

/** Resolve all candidate schemas at a JSON path (e.g. `["editor", "cursorStyle"]`). */
export const resolveSchemaAtPath = (
  root: JsonSchema,
  path: readonly JsonPathSegment[],
): JsonSchema[] => {
  let current = expandSchemaBranches(root, root);
  for (const segment of path) {
    const next: JsonSchema[] = [];
    for (const schema of current) {
      if (typeof segment === "string") {
        const prop = schema.properties?.[segment];
        if (prop) {
          next.push(...expandSchemaBranches(prop, root));
        } else if (schema.additionalProperties && typeof schema.additionalProperties === "object") {
          next.push(...expandSchemaBranches(schema.additionalProperties, root));
        }
      } else if (schema.items) {
        const itemSchema = Array.isArray(schema.items)
          ? (schema.items[segment] ?? schema.items[0])
          : schema.items;
        if (itemSchema) next.push(...expandSchemaBranches(itemSchema, root));
      }
    }
    current = next;
    if (current.length === 0) break;
  }
  return current;
};

const schemaTypes = (schema: JsonSchema): JsonSchemaType[] => {
  if (!schema.type) return [];
  return typeof schema.type === "string" ? [schema.type] : [...schema.type];
};

/** Concise type label for completion detail / hover docs (e.g. `"string"`, `"boolean | \"outputOpen\""`). */
export const formatSchemaType = (schemas: readonly JsonSchema[]): string | undefined => {
  const parts = new Set<string>();
  for (const schema of schemas) {
    if (schema.const !== undefined) {
      parts.add(JSON.stringify(schema.const));
      continue;
    }
    if (schema.enum?.length) {
      const types = schemaTypes(schema);
      if (types.length) {
        for (const t of types) parts.add(t);
      } else {
        parts.add(
          schema.enum.length <= 3 ? schema.enum.map((v) => JSON.stringify(v)).join(" | ") : "enum",
        );
      }
      continue;
    }
    for (const t of schemaTypes(schema)) parts.add(t);
  }
  return parts.size ? [...parts].join(" | ") : undefined;
};

const formatSchemaInfo = (schemas: readonly JsonSchema[]): string | undefined => {
  const descriptions = new Set<string>();
  let defaultVal: unknown;
  let deprecated = false;
  for (const s of schemas) {
    if (s.description) descriptions.add(s.description);
    if (defaultVal === undefined && s.default !== undefined) defaultVal = s.default;
    if (s.deprecated) deprecated = true;
  }
  const lines: string[] = [];
  if (deprecated) lines.push("Deprecated.");
  if (descriptions.size) lines.push([...descriptions].join("\n"));
  if (defaultVal !== undefined) lines.push(`Default: ${JSON.stringify(defaultVal)}`);
  return lines.length ? lines.join("\n") : undefined;
};

const scaffoldForProperty = (
  branches: readonly JsonSchema[],
): { scaffold: PropertySuggestion["scaffold"]; triggerValueCompletion: boolean } => {
  const types = new Set<JsonSchemaType>();
  let hasEnumOrConst = false;
  let hasPrimitiveDefault = false;
  for (const b of branches) {
    for (const t of schemaTypes(b)) types.add(t);
    if (b.const !== undefined || (b.enum && b.enum.length > 0)) hasEnumOrConst = true;
    if (
      b.default !== undefined &&
      (typeof b.default === "string" ||
        typeof b.default === "number" ||
        typeof b.default === "boolean" ||
        b.default === null)
    ) {
      hasPrimitiveDefault = true;
    }
  }
  if (types.size === 1 && types.has("object")) {
    return { scaffold: "object", triggerValueCompletion: false };
  }
  if (types.size === 1 && types.has("array")) {
    return { scaffold: "array", triggerValueCompletion: false };
  }
  if (types.size === 1 && types.has("string")) {
    return { scaffold: "string", triggerValueCompletion: hasEnumOrConst || hasPrimitiveDefault };
  }
  const triggers =
    hasEnumOrConst || types.has("boolean") || types.has("null") || hasPrimitiveDefault;
  return { scaffold: "value", triggerValueCompletion: triggers };
};

/**
 * Filter `oneOf`/`anyOf` object branches when existing keys clearly identify a subset of branches
 * (e.g. `providers.json` `gdrive` with `installed` vs `client_id`), falling back to all branches.
 */
const matchingObjectBranches = (
  schemas: readonly JsonSchema[],
  existingKeys: ReadonlySet<string>,
): readonly JsonSchema[] => {
  if (existingKeys.size === 0 || schemas.length <= 1) return schemas;
  const compatible = schemas.filter((s) => {
    if (!s.properties) return false;
    if (s.additionalProperties === false) {
      for (const key of existingKeys) {
        if (!(key in s.properties)) return false;
      }
      return true;
    }
    return [...existingKeys].some((key) => key in s.properties!);
  });
  return compatible.length > 0 ? compatible : schemas;
};

/** Collect property key suggestions for an object at the given resolved schemas. */
export const collectPropertySuggestions = (
  schemas: readonly JsonSchema[],
  root: JsonSchema,
  existingKeys: ReadonlySet<string>,
): PropertySuggestion[] => {
  const candidates = matchingObjectBranches(schemas, existingKeys);
  const byKey = new Map<string, { schemas: JsonSchema[]; required: boolean }>();

  for (const branch of candidates) {
    if (!branch.properties) continue;
    const reqSet = new Set(branch.required ?? []);
    for (const [key, propSchema] of Object.entries(branch.properties)) {
      if (existingKeys.has(key)) continue;
      let entry = byKey.get(key);
      if (!entry) {
        entry = { schemas: [], required: false };
        byKey.set(key, entry);
      }
      entry.schemas.push(...expandSchemaBranches(propSchema, root));
      if (reqSet.has(key)) entry.required = true;
    }
  }

  const suggestions: PropertySuggestion[] = [];
  for (const [key, entry] of byKey) {
    const deprecated = entry.schemas.length > 0 && entry.schemas.every((s) => !!s.deprecated);
    const { scaffold, triggerValueCompletion } = scaffoldForProperty(entry.schemas);
    const typeDetail = formatSchemaType(entry.schemas);
    const detail = deprecated
      ? typeDetail
        ? `${typeDetail} (deprecated)`
        : "deprecated"
      : typeDetail;
    suggestions.push({
      key,
      schema: entry.schemas[0] ?? {},
      required: entry.required,
      deprecated,
      detail,
      info: formatSchemaInfo(entry.schemas),
      scaffold,
      triggerValueCompletion,
    });
  }

  // Required first, non-deprecated before deprecated, then preserve schema declaration order.
  suggestions.sort((a, b) => {
    if (a.deprecated !== b.deprecated) return a.deprecated ? 1 : -1;
    if (a.required !== b.required) return a.required ? -1 : 1;
    return 0;
  });
  return suggestions;
};

/** Collect value suggestions (const, enum, boolean, null, primitive default) for a JSON value position. */
export const collectValueSuggestions = (
  schemas: readonly JsonSchema[],
  inString: boolean,
): ValueSuggestion[] => {
  const seen = new Set<string>();
  const suggestions: ValueSuggestion[] = [];

  const pushLiteral = (
    value: unknown,
    kind: ValueSuggestion["kind"],
    detail?: string,
    info?: string,
    boost?: number,
  ) => {
    const isString = typeof value === "string";
    if (inString && !isString) return;
    const jsonText = JSON.stringify(value);
    if (seen.has(jsonText)) return;
    seen.add(jsonText);
    suggestions.push({
      label: isString ? value : jsonText,
      jsonText,
      ...(isString && { stringText: value }),
      kind,
      detail,
      info,
      boost,
    });
  };

  for (const schema of schemas) {
    if (schema.const !== undefined) {
      pushLiteral(schema.const, "const", "const", schema.description, 3);
    }
    if (schema.enum) {
      for (const value of schema.enum) {
        const isDefault = schema.default !== undefined && value === schema.default;
        pushLiteral(
          value,
          "enum",
          isDefault ? "default" : undefined,
          schema.description,
          isDefault ? 2 : 1,
        );
      }
    }
    const types = schemaTypes(schema);
    if (types.includes("boolean")) {
      pushLiteral(
        true,
        "boolean",
        schema.default === true ? "default" : "boolean",
        undefined,
        schema.default === true ? 1 : 0,
      );
      pushLiteral(
        false,
        "boolean",
        schema.default === false ? "default" : "boolean",
        undefined,
        schema.default === false ? 1 : 0,
      );
    }
    if (types.includes("null")) {
      pushLiteral(
        null,
        "null",
        schema.default === null ? "default" : "null",
        undefined,
        schema.default === null ? 1 : 0,
      );
    }
    if (
      schema.default !== undefined &&
      (typeof schema.default === "string" ||
        typeof schema.default === "number" ||
        typeof schema.default === "boolean" ||
        schema.default === null)
    ) {
      pushLiteral(schema.default, "default", "default", schema.description, 2);
    }
  }

  return suggestions;
};

/** Format hover documentation lines for a resolved schema at a JSON property or value. */
export const formatSchemaHover = (
  key: string | undefined,
  schemas: readonly JsonSchema[],
):
  | {
      title: string;
      type?: string;
      description?: string;
      defaultText?: string;
      deprecated?: boolean;
    }
  | undefined => {
  if (schemas.length === 0) return undefined;
  const type = formatSchemaType(schemas);
  const descriptions = new Set<string>();
  let defaultVal: unknown;
  let deprecated = false;
  for (const s of schemas) {
    if (s.description) descriptions.add(s.description);
    if (defaultVal === undefined && s.default !== undefined) defaultVal = s.default;
    if (s.deprecated) deprecated = true;
  }
  const description = descriptions.size ? [...descriptions].join("\n") : undefined;
  const defaultText = defaultVal !== undefined ? JSON.stringify(defaultVal) : undefined;
  if (!type && !description && !defaultText && !deprecated) return undefined;
  return {
    title: key ?? schemas[0]?.title ?? "value",
    ...(type && { type }),
    ...(description && { description }),
    ...(defaultText && { defaultText }),
    ...(deprecated && { deprecated }),
  };
};
