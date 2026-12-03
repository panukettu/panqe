import {
  completionStatus,
  startCompletion,
  type Completion,
  type CompletionContext,
  type CompletionResult,
} from "@codemirror/autocomplete";
import { jsonLanguage } from "@codemirror/lang-json";
import { syntaxTree } from "@codemirror/language";
import {
  StateEffect,
  StateField,
  type EditorState,
  type Extension,
  type Text,
} from "@codemirror/state";
import {
  EditorView,
  hoverTooltip,
  ViewPlugin,
  type Tooltip,
  type ViewUpdate,
} from "@codemirror/view";
import type { SyntaxNode } from "@lezer/common";
import {
  collectPropertySuggestions,
  collectValueSuggestions,
  defaultJsonSchemaRegistry,
  extractDeclaredSchemaUri,
  formatSchemaHover,
  resolveSchemaAtPath,
  type JsonPathSegment,
  type JsonSchema,
  type JsonSchemaRegistry,
  type PropertySuggestion,
  type ValueSuggestion,
} from "../shared/json-schema";
import type { DocKind } from "../shared/types";

/** Dispatch to set or swap the active JSON Schema on an editor state (supports async loaders). */
export const setJsonSchema = StateEffect.define<JsonSchema | null>();

export const activeJsonSchema = StateField.define<JsonSchema | null>({
  create: () => null,
  update(value, tr) {
    for (const effect of tr.effects) {
      if (effect.is(setJsonSchema)) return effect.value;
    }
    return value;
  },
});

const isEscapedQuoteAtEnd = (raw: string): boolean => {
  if (!raw.endsWith('"')) return false;
  let slashes = 0;
  for (let i = raw.length - 2; i >= 0 && raw[i] === "\\"; i--) slashes++;
  return slashes % 2 === 1;
};

const hasClosingQuote = (raw: string): boolean =>
  raw.length >= 2 && raw.startsWith('"') && raw.endsWith('"') && !isEscapedQuoteAtEnd(raw);

const unquoteJsonString = (raw: string): string => {
  if (hasClosingQuote(raw)) {
    try {
      return JSON.parse(raw) as string;
    } catch {
      return raw.slice(1, -1);
    }
  }
  if (raw.startsWith('"')) return raw.slice(1);
  return raw;
};

const propertyNameOf = (propNode: SyntaxNode, doc: Text): string | undefined => {
  const nameNode = propNode.getChild("PropertyName");
  if (!nameNode) return undefined;
  return unquoteJsonString(doc.sliceString(nameNode.from, nameNode.to));
};

const arrayElementIndex = (arrayNode: SyntaxNode, child: SyntaxNode): number => {
  let index = 0;
  for (let cur = arrayNode.firstChild; cur; cur = cur.nextSibling) {
    if (cur.from >= child.from) break;
    if (cur.name === ",") index++;
  }
  return index;
};

const arrayIndexAtPos = (arrayNode: SyntaxNode, pos: number): number => {
  let index = 0;
  for (let cur = arrayNode.firstChild; cur; cur = cur.nextSibling) {
    if (cur.to > pos) break;
    if (cur.name === ",") index++;
  }
  return index;
};

const collectAncestorPath = (startNode: SyntaxNode, doc: Text): JsonPathSegment[] => {
  const segments: JsonPathSegment[] = [];
  let child: SyntaxNode = startNode;
  for (let parent = startNode.parent; parent; parent = parent.parent) {
    if (parent.name === "Property") {
      const key = propertyNameOf(parent, doc);
      if (key !== undefined) segments.push(key);
    } else if (parent.name === "Array") {
      segments.push(arrayElementIndex(parent, child));
    }
    child = parent;
  }
  segments.reverse();
  return segments;
};

const collectExistingKeys = (
  objectNode: SyntaxNode,
  doc: Text,
  excludeProp?: SyntaxNode,
): Set<string> => {
  const keys = new Set<string>();
  for (let cur = objectNode.firstChild; cur; cur = cur.nextSibling) {
    if (cur.name !== "Property") continue;
    if (excludeProp && cur.from === excludeProp.from && cur.to === excludeProp.to) continue;
    const key = propertyNameOf(cur, doc);
    if (key !== undefined) keys.add(key);
  }
  return keys;
};

export type JsonCursorAnalysis =
  | {
      kind: "property";
      path: JsonPathSegment[];
      existingKeys: Set<string>;
      /** Match start passed to CodeMirror for prefix filtering. */
      from: number;
      /** Match end passed to CodeMirror. */
      to: number;
      inString: boolean;
      hasColon: boolean;
    }
  | {
      kind: "value";
      path: JsonPathSegment[];
      from: number;
      to: number;
      inString: boolean;
    };

const VALUE_NODE_NAMES = new Set(["String", "Number", "True", "False", "Null", "Object", "Array"]);

const findColonInProperty = (propNode: SyntaxNode): SyntaxNode | null => propNode.getChild(":");

const hasValueAfterColon = (colon: SyntaxNode): boolean => {
  for (let cur = colon.nextSibling; cur; cur = cur.nextSibling) {
    if (VALUE_NODE_NAMES.has(cur.name)) return true;
  }
  return false;
};

/** Inspect the Lezer JSON syntax tree at `pos` to determine whether we are completing a key or value. */
export const analyzeJsonCursor = (
  state: EditorState,
  pos: number,
  explicit: boolean,
): JsonCursorAnalysis | null => {
  const doc = state.doc;
  const tree = syntaxTree(state);
  const node = tree.resolveInner(pos, -1);

  // 1. Inside a quoted PropertyName: {"th|"} or {"theme|": "x"}
  if (node.name === "PropertyName") {
    const raw = doc.sliceString(node.from, node.to);
    const closed = hasClosingQuote(raw);
    if (!raw.startsWith('"') || pos <= node.from || (closed && pos >= node.to)) return null;
    const propNode = node.parent;
    const objNode = propNode?.parent;
    if (!propNode || propNode.name !== "Property" || !objNode || objNode.name !== "Object") {
      return null;
    }
    const colon = findColonInProperty(propNode);
    return {
      kind: "property",
      path: collectAncestorPath(objNode, doc),
      existingKeys: collectExistingKeys(objNode, doc, propNode),
      from: node.from + 1,
      to: closed ? node.to - 1 : pos,
      inString: true,
      hasColon: !!colon,
    };
  }

  // 2. Inside a String value: {"theme": "ov|"} or {"tags": ["|"]}
  if (node.name === "String") {
    const raw = doc.sliceString(node.from, node.to);
    const closed = hasClosingQuote(raw);
    if (!raw.startsWith('"') || pos <= node.from || (closed && pos >= node.to)) return null;
    const parent = node.parent;
    if (!parent || (parent.name !== "Property" && parent.name !== "Array")) return null;
    return {
      kind: "value",
      path: collectAncestorPath(node, doc),
      from: node.from + 1,
      to: closed ? node.to - 1 : pos,
      inString: true,
    };
  }

  // 3. Inside a primitive value token (True / False / Null / Number): {"autoSave": true|}
  if (
    node.name === "True" ||
    node.name === "False" ||
    node.name === "Null" ||
    node.name === "Number"
  ) {
    const parent = node.parent;
    if (!parent || (parent.name !== "Property" && parent.name !== "Array")) return null;
    return {
      kind: "value",
      path: collectAncestorPath(node, doc),
      from: node.from,
      to: node.to,
      inString: false,
    };
  }

  // 4. Incomplete / error token (⚠) while typing an unquoted word or unclosed quote.
  if (node.name === "⚠") {
    const raw = doc.sliceString(node.from, pos);
    const parent = node.parent;
    if (!parent) return null;

    if (parent.name === "Object") {
      const startsQuote = raw.startsWith('"');
      const closed = startsQuote && hasClosingQuote(doc.sliceString(node.from, node.to));
      if (!startsQuote && !explicit && !/^[A-Za-z0-9_$.-]+$/.test(raw)) return null;
      return {
        kind: "property",
        path: collectAncestorPath(parent, doc),
        existingKeys: collectExistingKeys(parent, doc),
        from: startsQuote ? node.from + 1 : node.from,
        to: closed ? node.to - 1 : pos,
        inString: startsQuote,
        hasColon: false,
      };
    }

    if (parent.name === "Property") {
      const colon = findColonInProperty(parent);
      if (!colon || pos < colon.to) return null;
      const key = propertyNameOf(parent, doc);
      const objNode = parent.parent;
      if (key === undefined || !objNode || objNode.name !== "Object") return null;
      const startsQuote = raw.startsWith('"');
      const fullRaw = doc.sliceString(node.from, node.to);
      const closed = startsQuote && hasClosingQuote(fullRaw);
      if (!startsQuote && !explicit && !/^[A-Za-z0-9_.-]+$/.test(raw)) return null;
      return {
        kind: "value",
        path: [...collectAncestorPath(objNode, doc), key],
        from: startsQuote ? node.from + 1 : node.from,
        to: closed ? node.to - 1 : pos,
        inString: startsQuote,
      };
    }

    if (parent.name === "Array") {
      const startsQuote = raw.startsWith('"');
      const fullRaw = doc.sliceString(node.from, node.to);
      const closed = startsQuote && hasClosingQuote(fullRaw);
      if (!startsQuote && !explicit && !/^[A-Za-z0-9_.-]+$/.test(raw)) return null;
      return {
        kind: "value",
        path: [...collectAncestorPath(parent, doc), arrayElementIndex(parent, node)],
        from: startsQuote ? node.from + 1 : node.from,
        to: closed ? node.to - 1 : pos,
        inString: startsQuote,
      };
    }
    return null;
  }

  // 5. Empty position after `:` inside a Property: {"theme": |}
  const propNode =
    node.name === "Property"
      ? node
      : node.name === ":" && node.parent?.name === "Property"
        ? node.parent
        : null;
  if (propNode) {
    const colon = findColonInProperty(propNode);
    if (!colon || pos < colon.to) return null;
    if (!explicit) return null;
    if (hasValueAfterColon(colon)) return null;
    const key = propertyNameOf(propNode, doc);
    const objNode = propNode.parent;
    if (key === undefined || !objNode || objNode.name !== "Object") return null;
    return {
      kind: "value",
      path: [...collectAncestorPath(objNode, doc), key],
      from: pos,
      to: pos,
      inString: false,
    };
  }

  // 6. Empty position inside an Object (e.g. `{ | }` or `{"a": 1, | }`) when explicitly invoked.
  const objNode =
    node.name === "Object"
      ? node
      : (node.name === "{" || node.name === ",") && node.parent?.name === "Object"
        ? node.parent
        : null;
  if (objNode) {
    if (!explicit) return null;
    if (pos <= objNode.from || pos >= objNode.to) return null;
    return {
      kind: "property",
      path: collectAncestorPath(objNode, doc),
      existingKeys: collectExistingKeys(objNode, doc),
      from: pos,
      to: pos,
      inString: false,
      hasColon: false,
    };
  }

  // 7. Empty position inside an Array (e.g. `[|]` or `["a", |]`) when explicitly invoked.
  const arrayNode =
    node.name === "Array"
      ? node
      : (node.name === "[" || node.name === ",") && node.parent?.name === "Array"
        ? node.parent
        : null;
  if (arrayNode) {
    if (!explicit) return null;
    if (pos <= arrayNode.from || pos >= arrayNode.to) return null;
    return {
      kind: "value",
      path: [...collectAncestorPath(arrayNode, doc), arrayIndexAtPos(arrayNode, pos)],
      from: pos,
      to: pos,
      inString: false,
    };
  }

  return null;
};

const buildPropertyCompletion = (
  suggestion: PropertySuggestion,
  cursor: Extract<JsonCursorAnalysis, { kind: "property" }>,
): Completion => ({
  label: suggestion.key,
  type: "property",
  detail: suggestion.detail,
  info: suggestion.info,
  boost: suggestion.deprecated ? -2 : suggestion.required ? 2 : 0,
  apply(view, _completion, from, to) {
    if (cursor.hasColon) {
      // Editing an existing key name: keep surrounding quotes and the `: value` intact.
      const insert = cursor.inString ? suggestion.key : JSON.stringify(suggestion.key);
      const nextCursor = from + insert.length;
      view.dispatch({
        changes: { from, to, insert },
        selection: { anchor: nextCursor },
        userEvent: "input.complete",
      });
      return;
    }

    const keyJson = JSON.stringify(suggestion.key);
    let insert: string;
    let cursorOffset: number;
    switch (suggestion.scaffold) {
      case "string":
        insert = `${keyJson}: ""`;
        cursorOffset = insert.length - 1;
        break;
      case "object":
        insert = `${keyJson}: {}`;
        cursorOffset = insert.length - 1;
        break;
      case "array":
        insert = `${keyJson}: []`;
        cursorOffset = insert.length - 1;
        break;
      default:
        insert = `${keyJson}: `;
        cursorOffset = insert.length;
        break;
    }

    // Use live `(from, to)` so typing filter characters while the popup is open never leaves stray quotes.
    const hasLeadingQuote = cursor.inString && view.state.doc.sliceString(from - 1, from) === '"';
    const hasTrailingQuote = cursor.inString && view.state.doc.sliceString(to, to + 1) === '"';
    const replaceFrom = hasLeadingQuote ? from - 1 : from;
    const replaceTo = hasTrailingQuote ? to + 1 : to;
    view.dispatch({
      changes: { from: replaceFrom, to: replaceTo, insert },
      selection: { anchor: replaceFrom + cursorOffset },
      userEvent: "input.complete",
    });

    if (suggestion.triggerValueCompletion) {
      queueMicrotask(() => startCompletion(view));
    }
  },
});

const buildValueCompletion = (
  suggestion: ValueSuggestion,
  cursor: Extract<JsonCursorAnalysis, { kind: "value" }>,
): Completion => ({
  label: suggestion.label,
  type: suggestion.kind === "enum" || suggestion.kind === "const" ? "enum" : "constant",
  detail: suggestion.detail,
  info: suggestion.info,
  boost: suggestion.boost,
  apply(view, _completion, from, to) {
    if (cursor.inString && suggestion.stringText !== undefined) {
      // Replace inner string text and step past the closing quote if one is already present.
      const rawEnd = view.state.doc.sliceString(to, to + 1);
      const insert = rawEnd === '"' ? suggestion.stringText : `${suggestion.stringText}"`;
      const anchor = from + suggestion.stringText.length + 1;
      view.dispatch({
        changes: { from, to, insert },
        selection: { anchor },
        userEvent: "input.complete",
      });
      return;
    }

    view.dispatch({
      changes: { from, to, insert: suggestion.jsonText },
      selection: { anchor: from + suggestion.jsonText.length },
      userEvent: "input.complete",
    });
  },
});

/** CodeMirror CompletionSource powered by `activeJsonSchema`. */
export const jsonSchemaCompletionSource = (context: CompletionContext): CompletionResult | null => {
  const schema = context.state.field(activeJsonSchema, false);
  if (!schema) return null;

  const cursor = analyzeJsonCursor(context.state, context.pos, context.explicit);
  if (!cursor) return null;

  const resolved = resolveSchemaAtPath(schema, cursor.path);
  if (resolved.length === 0) return null;

  if (cursor.kind === "property") {
    const suggestions = collectPropertySuggestions(resolved, schema, cursor.existingKeys);
    if (suggestions.length === 0) return null;
    return {
      from: cursor.from,
      to: cursor.to,
      options: suggestions.map((s) => buildPropertyCompletion(s, cursor)),
      validFor: /^[^"\s,:{}[\]]*$/,
    };
  }

  const suggestions = collectValueSuggestions(resolved, cursor.inString);
  if (suggestions.length === 0) return null;
  return {
    from: cursor.from,
    to: cursor.to,
    options: suggestions.map((s) => buildValueCompletion(s, cursor)),
    validFor: cursor.inString ? /^[^"\n]*$/ : /^[^,\s}\]]*$/,
  };
};

/** Hover tooltip showing description, type, and default for JSON properties covered by a schema. */
const jsonSchemaHover = hoverTooltip((view, pos): Tooltip | null => {
  const schema = view.state.field(activeJsonSchema, false);
  if (!schema) return null;

  const tree = syntaxTree(view.state);
  const node = tree.resolveInner(pos, 1);
  if (node.name !== "PropertyName") return null;

  const propNode = node.parent;
  const objNode = propNode?.parent;
  if (!propNode || propNode.name !== "Property" || !objNode || objNode.name !== "Object") {
    return null;
  }

  const key = unquoteJsonString(view.state.doc.sliceString(node.from, node.to));
  const path = [...collectAncestorPath(objNode, view.state.doc), key];
  const resolved = resolveSchemaAtPath(schema, path);
  const doc = formatSchemaHover(key, resolved);
  if (!doc) return null;

  return {
    pos: node.from,
    end: node.to,
    above: true,
    create() {
      const dom = document.createElement("div");
      dom.className = "cm-json-hover";

      const header = document.createElement("div");
      header.className = "cm-json-hover-head";
      const title = document.createElement("code");
      title.className = "cm-json-hover-title";
      title.textContent = doc.title;
      header.appendChild(title);
      if (doc.type) {
        const typeEl = document.createElement("span");
        typeEl.className = "cm-json-hover-type";
        typeEl.textContent = doc.type;
        header.appendChild(typeEl);
      }
      if (doc.deprecated) {
        const depEl = document.createElement("span");
        depEl.className = "cm-json-hover-deprecated";
        depEl.textContent = "deprecated";
        header.appendChild(depEl);
      }
      dom.appendChild(header);

      if (doc.description) {
        const desc = document.createElement("div");
        desc.className = "cm-json-hover-desc";
        desc.textContent = doc.description;
        dom.appendChild(desc);
      }
      if (doc.defaultText !== undefined) {
        const def = document.createElement("div");
        def.className = "cm-json-hover-default";
        def.textContent = `Default: ${doc.defaultText}`;
        dom.appendChild(def);
      }
      return { dom };
    },
  };
});

/**
 * Create a self-contained JSON Schema CodeMirror extension for a document.
 *
 * - Immediately applies bundled schemas synchronously (zero flicker).
 * - Watches top-level `"$schema"` edits and resolves through `registry` (sync + async), so
 *   Tier-2 remote/local `$schema` loaders plug directly into `registry` with no editor changes.
 * - Auto-triggers completion when typing `"` in a JSON property key or string value position.
 */
export const jsonSchemaExtension = (
  path: string,
  docKind?: DocKind,
  registry: JsonSchemaRegistry = defaultJsonSchemaRegistry,
): Extension => {
  const schemaField = activeJsonSchema.init((state) => {
    const declaredSchema = extractDeclaredSchemaUri(state.doc.toString());
    return registry.resolveSync({ path, docKind, declaredSchema }) ?? null;
  });

  const controller = ViewPlugin.fromClass(
    class {
      private lastDeclared: string | undefined;
      private resolveSeq = 0;
      private debounceTimer: ReturnType<typeof setTimeout> | undefined;
      private destroyed = false;

      constructor(private view: EditorView) {
        this.lastDeclared = extractDeclaredSchemaUri(view.state.doc.toString());
        const syncMatch = registry.resolveSync({
          path,
          docKind,
          declaredSchema: this.lastDeclared,
        });
        if (syncMatch) {
          if (view.state.field(activeJsonSchema, false) !== syncMatch) {
            queueMicrotask(() => {
              if (!this.destroyed) this.view.dispatch({ effects: setJsonSchema.of(syncMatch) });
            });
          }
        } else {
          // Covers both async Tier-2 `$schema` loaders and clearing a stale schema after rename.
          this.resolveAsync(this.lastDeclared);
        }
      }

      update(update: ViewUpdate) {
        if (!update.docChanged) return;

        // 1. Re-resolve schema if the top-level `"$schema"` string changed.
        const nextDeclared = extractDeclaredSchemaUri(update.state.doc.toString());
        if (nextDeclared !== this.lastDeclared) {
          this.lastDeclared = nextDeclared;
          const syncMatch = registry.resolveSync({
            path,
            docKind,
            declaredSchema: nextDeclared,
          });
          if (syncMatch) {
            clearTimeout(this.debounceTimer);
            this.resolveSeq++;
            const current = update.state.field(activeJsonSchema, false);
            if (current !== syncMatch) {
              queueMicrotask(() => {
                if (!this.destroyed) {
                  this.view.dispatch({ effects: setJsonSchema.of(syncMatch) });
                }
              });
            }
          } else {
            clearTimeout(this.debounceTimer);
            this.debounceTimer = setTimeout(() => this.resolveAsync(nextDeclared), 150);
          }
        }

        // 2. When typing `"` inside a schema-backed JSON file, open completions immediately.
        if (!update.state.field(activeJsonSchema, false)) return;
        const typedQuote = update.transactions.some((tr) => {
          if (!tr.isUserEvent("input.type")) return false;
          let quote = false;
          tr.changes.iterChanges((_fromA, _toA, _fromB, _toB, inserted) => {
            const text = inserted.toString();
            if (text === '"' || text === '""') quote = true;
          });
          return quote;
        });
        if (typedQuote && completionStatus(update.state) === null) {
          const sel = update.state.selection.main;
          if (sel.empty && analyzeJsonCursor(update.state, sel.head, false)) {
            queueMicrotask(() => {
              if (!this.destroyed) startCompletion(this.view);
            });
          }
        }
      }

      private resolveAsync(declaredSchema: string | undefined) {
        const seq = ++this.resolveSeq;
        void registry
          .resolve({ path, docKind, declaredSchema })
          .then((schema) => {
            if (this.destroyed || seq !== this.resolveSeq) return;
            const next = schema ?? null;
            if (this.view.state.field(activeJsonSchema, false) !== next) {
              this.view.dispatch({ effects: setJsonSchema.of(next) });
            }
          })
          .catch(() => {
            // Schema resolution is best-effort; never interrupt editing on fetch failures.
          });
      }

      destroy() {
        this.destroyed = true;
        clearTimeout(this.debounceTimer);
      }
    },
  );

  return [
    schemaField,
    controller,
    jsonLanguage.data.of({ autocomplete: jsonSchemaCompletionSource }),
    jsonSchemaHover,
  ];
};
