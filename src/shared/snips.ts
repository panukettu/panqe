import { languageForPath, type LanguageId } from "./languages";
import { isPlainObject } from "./objects";

export const SNIPS_FILENAME = "snips.json";
export const SNIPS_SCHEMA_URL =
  "https://raw.githubusercontent.com/panukettu/panqe/main/schemas/snips.schema.json";

export type SnipEntry = {
  /** Optional description shown in the completion popup. */
  info?: string;
  /** Normalized scopes: `"*"` (global) or file extensions / language IDs (e.g. `"ts"`, `"js"`, `"md"`). */
  scopes: string[];
  /** VS Code snippet body text. */
  text: string;
};

/** Trigger prefix -> snippet definition. */
export type SnipsMap = Record<string, SnipEntry>;

export type SnipsState = {
  snips: SnipsMap;
  error?: string;
};

export type SnipsLayerSource = "gdrive" | "r2" | "local";

export type SnipsLayer = {
  source: SnipsLayerSource;
  text?: string;
};

export type SnippetVariableContext = {
  path?: string;
  lineNumber?: number;
  currentLine?: string;
  currentWord?: string;
  selectedText?: string;
  clipboard?: string;
  language?: LanguageId;
  now?: Date;
};

export type CompiledVscodeSnippet = {
  /** CodeMirror `@codemirror/autocomplete` `snippet()` template string. */
  cmTemplate: string;
  /** Zero-based CodeMirror field index -> choice options for `${n|a,b,c|}` placeholders. */
  choicesByField: Map<number, string[]>;
  /** Number of distinct snippet fields (including final `$0`). */
  fieldCount: number;
};

const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** Normalize a scope entry (`".TS"` -> `"ts"`, `"*"` -> `"*"`). */
export const normalizeScope = (raw: string): string => {
  const trimmed = raw.trim().toLowerCase();
  if (trimmed === "*") return "*";
  return trimmed.replace(/^\.+/, "");
};

const parseScopes = (raw: unknown, prefix: string): string[] => {
  if (raw === undefined) return ["*"];
  if (typeof raw === "string") {
    const scope = normalizeScope(raw);
    if (!scope) throw new Error(`"${prefix}".scopes must not be empty.`);
    return [scope];
  }
  if (!Array.isArray(raw)) {
    throw new Error(`"${prefix}".scopes must be a string or an array of strings.`);
  }
  if (raw.length === 0) return ["*"];
  const scopes: string[] = [];
  for (const item of raw) {
    if (typeof item !== "string") {
      throw new Error(`"${prefix}".scopes entries must be strings.`);
    }
    const scope = normalizeScope(item);
    if (!scope) throw new Error(`"${prefix}".scopes must not contain empty strings.`);
    if (!scopes.includes(scope)) scopes.push(scope);
  }
  return scopes;
};

const parseText = (raw: unknown, prefix: string): string => {
  if (typeof raw === "string") return raw;
  if (Array.isArray(raw) && raw.every((line) => typeof line === "string")) {
    return raw.join("\n");
  }
  throw new Error(`"${prefix}".text must be a string or an array of strings.`);
};

/** Parse a `snips.json` document into a validated `SnipsMap`. */
export const parseSnips = (text: string): SnipsMap => {
  if (!text.trim()) return {};
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (error) {
    throw new Error(`not valid JSON (${message(error)})`);
  }
  if (!isPlainObject(parsed)) throw new Error("must be a JSON object.");

  const result: SnipsMap = {};
  for (const [key, value] of Object.entries(parsed)) {
    if (key === "$schema") continue;
    const prefix = key.trim();
    if (!prefix) throw new Error("snippet trigger key must not be empty.");
    if (!isPlainObject(value)) {
      throw new Error(`"${prefix}" must be an object with a "text" property.`);
    }
    if (value["text"] === undefined) {
      throw new Error(`"${prefix}" is missing required "text" property.`);
    }
    const snipText = parseText(value["text"], prefix);
    const scopes = parseScopes(value["scopes"], prefix);
    const rawInfo = value["info"];
    if (rawInfo !== undefined && typeof rawInfo !== "string") {
      throw new Error(`"${prefix}".info must be a string.`);
    }
    const info = rawInfo?.trim() || undefined;
    result[prefix] = {
      ...(info && { info }),
      scopes,
      text: snipText,
    };
  }
  return result;
};

/** Merge snippet maps in precedence order (later maps override earlier maps on the same trigger). */
export const mergeSnips = (...layers: readonly SnipsMap[]): SnipsMap =>
  Object.assign({}, ...layers);

/**
 * Parse and merge snippet layers in order (e.g. `gdrive` -> `r2` -> `local`).
 * A broken layer reports an error without discarding valid snips from other layers.
 */
export const loadMergedSnips = (layers: readonly SnipsLayer[]): SnipsState => {
  const merged: SnipsMap = {};
  const errors: string[] = [];
  for (const layer of layers) {
    if (layer.text === undefined) continue;
    try {
      Object.assign(merged, parseSnips(layer.text));
    } catch (error) {
      errors.push(`${SNIPS_FILENAME} (${layer.source}): ${message(error)}`);
    }
  }
  return errors.length > 0 ? { snips: merged, error: errors.join(" · ") } : { snips: merged };
};

/** Seeded starter `snips.json` content with `$schema`. */
export const seedSnips = (): string =>
  `${JSON.stringify({ $schema: SNIPS_SCHEMA_URL }, null, 2)}\n`;

const FENCE_ALIAS_SCOPES: Record<string, readonly string[]> = {
  ts: ["ts", "typescript"],
  typescript: ["ts", "typescript"],
  mts: ["mts", "ts", "typescript"],
  tsx: ["tsx", "typescript"],
  js: ["js", "javascript"],
  javascript: ["js", "javascript"],
  mjs: ["mjs", "js", "javascript"],
  jsx: ["jsx", "javascript"],
  py: ["py", "python"],
  python: ["py", "python"],
  sh: ["sh", "bash", "zsh", "shell"],
  bash: ["bash", "sh", "shell"],
  zsh: ["zsh", "sh", "shell"],
  shell: ["shell", "sh"],
  yml: ["yml", "yaml"],
  yaml: ["yaml", "yml"],
  md: ["md", "markdown"],
  markdown: ["md", "markdown"],
  mdx: ["mdx", "md", "markdown"],
  json: ["json"],
  jsonc: ["jsonc", "json"],
  html: ["html", "htm"],
  css: ["css"],
  scss: ["scss", "css"],
  rust: ["rs", "rust"],
  rs: ["rs", "rust"],
  go: ["go", "golang"],
  rb: ["rb", "ruby"],
  ruby: ["rb", "ruby"],
};

/**
 * If `pos` is inside a Markdown fenced code block (```lang ... ```), return its normalized language tag.
 * Returns `undefined` when outside a fence or when the fence has no info language.
 */
export const markdownFenceScopeAt = (docText: string, pos: number): string | undefined => {
  let offset = 0;
  let open: { char: string; length: number; scope?: string } | undefined;

  while (offset <= docText.length && offset <= pos) {
    const nl = docText.indexOf("\n", offset);
    const lineEnd = nl === -1 ? docText.length : nl;
    const rawLine = docText.slice(offset, lineEnd);
    const line = rawLine.endsWith("\r") ? rawLine.slice(0, -1) : rawLine;
    const nextOffset = nl === -1 ? docText.length + 1 : nl + 1;

    if (!open) {
      const match = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
      if (match) {
        const marker = match[1]!;
        const info = match[2] ?? "";
        if (marker[0] !== "`" || !info.includes("`")) {
          const lang = info.trim().split(/[\s{]/, 1)[0]?.toLowerCase() ?? "";
          const scope = lang ? normalizeScope(lang) : undefined;
          // Only active on lines strictly after the opening fence line.
          if (pos > lineEnd) {
            open = { char: marker[0]!, length: marker.length, scope };
          } else {
            return undefined;
          }
        }
      }
    } else {
      const closeRe = new RegExp(`^ {0,3}${open.char}{${open.length},}[ \\t]*$`);
      if (closeRe.test(line)) {
        if (pos <= lineEnd) return undefined;
        open = undefined;
      }
    }

    if (pos <= lineEnd) return open?.scope;
    offset = nextOffset;
  }

  return open?.scope;
};

/** Normalized extension of a file path (without leading dot), or `""` if none. */
export const fileExtension = (path: string): string => {
  const base = path.split(/[\\/]/).pop() ?? "";
  const dot = base.lastIndexOf(".");
  if (dot <= 0 || dot === base.length - 1) return "";
  return base.slice(dot + 1).toLowerCase();
};

/** Active scope tokens for a document path (plus optional Markdown embedded fence scope). */
export const scopesForPath = (path: string, fenceScope?: string): Set<string> => {
  const active = new Set<string>(["*"]);
  const ext = fileExtension(path);
  if (ext) active.add(ext);
  const lang = languageForPath(path);
  if (lang) active.add(lang);
  if (fenceScope) {
    const normalized = normalizeScope(fenceScope);
    if (normalized) {
      active.add(normalized);
      for (const alias of FENCE_ALIAS_SCOPES[normalized] ?? []) active.add(alias);
    }
  }
  return active;
};

/** Filter a merged `SnipsMap` to entries applicable at `path` (and optional embedded fence scope). */
export const snipsForContext = (
  snips: SnipsMap,
  path: string,
  fenceScope?: string,
): Array<{ prefix: string; snip: SnipEntry }> => {
  const active = scopesForPath(path, fenceScope);
  const out: Array<{ prefix: string; snip: SnipEntry }> = [];
  for (const [prefix, snip] of Object.entries(snips)) {
    if (snip.scopes.some((scope) => active.has(scope))) {
      out.push({ prefix, snip });
    }
  }
  return out;
};

// ---------------------------------------------------------------------------
// VS Code snippet syntax compiler -> CodeMirror snippet template + choices
// ---------------------------------------------------------------------------

const MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
] as const;

const DAYS = [
  "Sunday",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
] as const;

const COMMENT_DELIMITERS: Record<LanguageId, { line: string; start: string; end: string }> = {
  typescript: { line: "//", start: "/*", end: "*/" },
  tsx: { line: "//", start: "/*", end: "*/" },
  javascript: { line: "//", start: "/*", end: "*/" },
  jsx: { line: "//", start: "/*", end: "*/" },
  markdown: { line: "<!--", start: "<!--", end: "-->" },
  json: { line: "//", start: "/*", end: "*/" },
  shell: { line: "#", start: "#", end: "" },
  plaintext: { line: "#", start: "/*", end: "*/" },
};

const pad2 = (n: number): string => String(n).padStart(2, "0");

const timezoneOffset = (now: Date): string => {
  const total = -now.getTimezoneOffset();
  const sign = total >= 0 ? "+" : "-";
  const abs = Math.abs(total);
  return `${sign}${pad2(Math.floor(abs / 60))}:${pad2(abs % 60)}`;
};

const randomDigits = (len: number): string => {
  let out = "";
  for (let i = 0; i < len; i++) out += String(Math.floor(Math.random() * 10));
  return out;
};

const randomHex = (len: number): string => {
  const chars = "0123456789abcdef";
  let out = "";
  for (let i = 0; i < len; i++) out += chars[Math.floor(Math.random() * 16)]!;
  return out;
};

const resolveVariable = (name: string, ctx: SnippetVariableContext): string | undefined => {
  const now = ctx.now ?? new Date();
  const filePath = ctx.path ?? "";
  const fileName = filePath ? (filePath.split(/[\\/]/).pop() ?? "") : "";
  const dot = fileName.lastIndexOf(".");
  const fileBase = dot > 0 ? fileName.slice(0, dot) : fileName;
  const dirIdx = Math.max(filePath.lastIndexOf("/"), filePath.lastIndexOf("\\"));
  const directory = dirIdx > 0 ? filePath.slice(0, dirIdx) : dirIdx === 0 ? "/" : "";
  const lang = ctx.language ?? (filePath ? languageForPath(filePath) : "plaintext");
  const comments = COMMENT_DELIMITERS[lang] ?? COMMENT_DELIMITERS.plaintext;
  const lineNumber = ctx.lineNumber ?? 1;

  switch (name) {
    case "TM_SELECTED_TEXT":
      return ctx.selectedText ?? "";
    case "TM_CURRENT_LINE":
      return ctx.currentLine ?? "";
    case "TM_CURRENT_WORD":
      return ctx.currentWord ?? "";
    case "TM_LINE_INDEX":
      return String(Math.max(0, lineNumber - 1));
    case "TM_LINE_NUMBER":
      return String(lineNumber);
    case "TM_FILENAME":
      return fileName;
    case "TM_FILENAME_BASE":
      return fileBase;
    case "TM_DIRECTORY":
      return directory;
    case "TM_FILEPATH":
      return filePath;
    case "CLIPBOARD":
      return ctx.clipboard ?? "";
    case "CURRENT_YEAR":
      return String(now.getFullYear());
    case "CURRENT_YEAR_SHORT":
      return String(now.getFullYear()).slice(-2);
    case "CURRENT_MONTH":
      return pad2(now.getMonth() + 1);
    case "CURRENT_MONTH_NAME":
      return MONTHS[now.getMonth()]!;
    case "CURRENT_MONTH_NAME_SHORT":
      return MONTHS[now.getMonth()]!.slice(0, 3);
    case "CURRENT_DATE":
      return pad2(now.getDate());
    case "CURRENT_DAY_NAME":
      return DAYS[now.getDay()]!;
    case "CURRENT_DAY_NAME_SHORT":
      return DAYS[now.getDay()]!.slice(0, 3);
    case "CURRENT_HOUR":
      return pad2(now.getHours());
    case "CURRENT_MINUTE":
      return pad2(now.getMinutes());
    case "CURRENT_SECOND":
      return pad2(now.getSeconds());
    case "CURRENT_SECONDS_UNIX":
      return String(Math.floor(now.getTime() / 1000));
    case "CURRENT_TIMEZONE_OFFSET":
      return timezoneOffset(now);
    case "RANDOM":
      return randomDigits(6);
    case "RANDOM_HEX":
      return randomHex(6);
    case "UUID":
      return crypto.randomUUID();
    case "BLOCK_COMMENT_START":
      return comments.start;
    case "BLOCK_COMMENT_END":
      return comments.end;
    case "LINE_COMMENT":
      return comments.line;
    default:
      return undefined;
  }
};

const applyCaseModifier = (value: string, mod: string): string => {
  switch (mod) {
    case "upcase":
      return value.toUpperCase();
    case "downcase":
      return value.toLowerCase();
    case "capitalize":
      return value ? value[0]!.toUpperCase() + value.slice(1) : "";
    case "camelcase": {
      const parts = value.match(/[a-zA-Z0-9]+/g);
      if (!parts) return value;
      return parts
        .map((part, idx) =>
          idx === 0 ? part.toLowerCase() : part[0]!.toUpperCase() + part.slice(1).toLowerCase(),
        )
        .join("");
    }
    case "pascalcase": {
      const parts = value.match(/[a-zA-Z0-9]+/g);
      if (!parts) return value;
      return parts.map((part) => part[0]!.toUpperCase() + part.slice(1).toLowerCase()).join("");
    }
    default:
      return value;
  }
};

/** Apply a VS Code regex transform `${VAR/regex/format/flags}` to `input`. */
const applyVscodeTransform = (
  input: string,
  pattern: string,
  format: string,
  flags: string,
): string => {
  let re: RegExp;
  try {
    re = new RegExp(pattern, flags.replace(/[^gimsuy]/g, ""));
  } catch {
    return input;
  }
  return input.replace(re, (...args: unknown[]) => {
    const groups: string[] = [];
    for (let i = 0; i < args.length - 2; i++) {
      groups.push(typeof args[i] === "string" ? (args[i] as string) : "");
    }
    let out = "";
    for (let i = 0; i < format.length; i++) {
      if (format[i] === "\\" && i + 1 < format.length) {
        const next = format[++i]!;
        if (next === "n") out += "\n";
        else if (next === "t") out += "\t";
        else out += next;
        continue;
      }
      if (format[i] === "$") {
        const braced = /^\$\{(\d+)(?::\/(upcase|downcase|capitalize|camelcase|pascalcase))?\}/.exec(
          format.slice(i),
        );
        if (braced) {
          const val = groups[Number(braced[1])] ?? "";
          out += braced[2] ? applyCaseModifier(val, braced[2]) : val;
          i += braced[0].length - 1;
          continue;
        }
        const bare = /^\$(\d+)/.exec(format.slice(i));
        if (bare) {
          out += groups[Number(bare[1])] ?? "";
          i += bare[0].length - 1;
          continue;
        }
      }
      out += format[i]!;
    }
    return out;
  });
};

type SnippetNode =
  | { kind: "text"; value: string }
  | { kind: "tabstop"; index: number; defaultText?: string; choices?: string[] };

const readUntilSlash = (
  src: string,
  start: number,
  trackBraces = false,
): { value: string; next: number } | undefined => {
  let out = "";
  let braceDepth = 0;
  for (let i = start; i < src.length; i++) {
    if (src[i] === "\\" && i + 1 < src.length) {
      const next = src[i + 1]!;
      if (next === "/" || next === "}") {
        out += next;
        i++;
        continue;
      }
      out += "\\" + next;
      i++;
      continue;
    }
    if (trackBraces) {
      if (src[i] === "{") {
        braceDepth++;
        out += "{";
        continue;
      }
      if (src[i] === "}" && braceDepth > 0) {
        braceDepth--;
        out += "}";
        continue;
      }
    }
    if (src[i] === "/" && braceDepth === 0) return { value: out, next: i + 1 };
    if (src[i] === "}" && braceDepth === 0) return undefined;
    out += src[i]!;
  }
  return undefined;
};

/** Parse VS Code snippet text into flat AST nodes, evaluating variables eagerly. */
const parseVscodeNodes = (
  src: string,
  start: number,
  stopAtCloseBrace: boolean,
  ctx: SnippetVariableContext,
): { nodes: SnippetNode[]; end: number } => {
  const nodes: SnippetNode[] = [];
  let i = start;

  const pushText = (value: string) => {
    if (!value) return;
    const prev = nodes.at(-1);
    if (prev?.kind === "text") prev.value += value;
    else nodes.push({ kind: "text", value });
  };

  while (i < src.length) {
    const ch = src[i]!;
    if (stopAtCloseBrace && ch === "}") {
      return { nodes, end: i + 1 };
    }
    if (ch === "\\" && i + 1 < src.length) {
      const next = src[i + 1]!;
      if (next === "$" || next === "}" || next === "\\") {
        pushText(next);
        i += 2;
        continue;
      }
      pushText(ch);
      i++;
      continue;
    }
    if (ch !== "$") {
      pushText(ch);
      i++;
      continue;
    }

    // Bare tabstop: $0, $1, $12
    const bareNum = /^\$(\d+)/.exec(src.slice(i));
    if (bareNum) {
      nodes.push({ kind: "tabstop", index: Number(bareNum[1]) });
      i += bareNum[0].length;
      continue;
    }

    // Bare variable: $TM_FILENAME
    const bareVar = /^\$([A-Za-z_][A-Za-z0-9_]*)/.exec(src.slice(i));
    if (bareVar) {
      const resolved = resolveVariable(bareVar[1]!, ctx);
      pushText(resolved !== undefined ? resolved : bareVar[0]);
      i += bareVar[0].length;
      continue;
    }

    // Braced expression: ${...}
    if (src[i + 1] === "{") {
      const afterBrace = i + 2;

      // Tabstop / placeholder / choice: ${1}, ${1:default}, ${1|a,b,c|}
      const numHead = /^(\d+)([}:|])/.exec(src.slice(afterBrace));
      if (numHead) {
        const index = Number(numHead[1]);
        const sep = numHead[2]!;
        const bodyStart = afterBrace + numHead[0].length;

        if (sep === "}") {
          nodes.push({ kind: "tabstop", index });
          i = bodyStart;
          continue;
        }

        if (sep === "|") {
          const choices: string[] = [];
          let cur = "";
          let j = bodyStart;
          let closed = false;
          while (j < src.length) {
            if (src[j] === "\\" && j + 1 < src.length) {
              cur += src[j + 1]!;
              j += 2;
              continue;
            }
            if (src[j] === ",") {
              choices.push(cur);
              cur = "";
              j++;
              continue;
            }
            if (src[j] === "|" && src[j + 1] === "}") {
              choices.push(cur);
              j += 2;
              closed = true;
              break;
            }
            cur += src[j]!;
            j++;
          }
          if (closed) {
            const nonEmpty = choices.length > 0 ? choices : [""];
            nodes.push({
              kind: "tabstop",
              index,
              defaultText: nonEmpty[0],
              choices: nonEmpty,
            });
            i = j;
            continue;
          }
        }

        if (sep === ":") {
          const inner = parseVscodeNodes(src, bodyStart, true, ctx);
          const flattened = inner.nodes
            .map((node) => (node.kind === "text" ? node.value : (node.defaultText ?? "")))
            .join("");
          nodes.push({ kind: "tabstop", index, defaultText: flattened });
          i = inner.end;
          continue;
        }
      }

      // Variable: ${VAR}, ${VAR:default}, ${VAR/regex/format/flags}
      const varHead = /^([A-Za-z_][A-Za-z0-9_]*)([}:/])/.exec(src.slice(afterBrace));
      if (varHead) {
        const varName = varHead[1]!;
        const sep = varHead[2]!;
        const bodyStart = afterBrace + varHead[0].length;
        const resolved = resolveVariable(varName, ctx);

        if (sep === "}") {
          pushText(resolved !== undefined ? resolved : varName);
          i = bodyStart;
          continue;
        }

        if (sep === ":") {
          const inner = parseVscodeNodes(src, bodyStart, true, ctx);
          if (resolved) {
            pushText(resolved);
          } else {
            for (const node of inner.nodes) {
              if (node.kind === "text") pushText(node.value);
              else nodes.push(node);
            }
          }
          i = inner.end;
          continue;
        }

        if (sep === "/") {
          const pat = readUntilSlash(src, bodyStart, false);
          const fmt = pat ? readUntilSlash(src, pat.next, true) : undefined;
          if (pat && fmt) {
            const closeIdx = src.indexOf("}", fmt.next);
            if (closeIdx !== -1) {
              const flags = src.slice(fmt.next, closeIdx);
              const baseVal = resolved ?? "";
              pushText(applyVscodeTransform(baseVal, pat.value, fmt.value, flags));
              i = closeIdx + 1;
              continue;
            }
          }
        }
      }
    }

    pushText(ch);
    i++;
  }

  return { nodes, end: i };
};

/** Escape literal text so CodeMirror's `Snippet.parse` never misinterprets `${`, `#{`, or `\{`. */
const escapeForCodeMirrorText = (text: string): string => text.replace(/([#$])\{/g, "$1\\{");

/**
 * Compile a VS Code snippet template into a CodeMirror `snippet()` template string plus
 * per-field choice options for `${n|a,b,c|}` placeholders.
 */
export const compileVscodeSnippet = (
  template: string,
  ctx: SnippetVariableContext = {},
): CompiledVscodeSnippet => {
  const { nodes } = parseVscodeNodes(template, 0, false, ctx);

  // Collect canonical default text & choices per tabstop index (first non-empty wins for mirrored stops).
  const defaults = new Map<number, string>();
  const choicesByIndex = new Map<number, string[]>();
  const tabstopSet = new Set<number>();

  for (const node of nodes) {
    if (node.kind !== "tabstop") continue;
    tabstopSet.add(node.index);
    if (node.defaultText !== undefined && node.defaultText !== "" && !defaults.has(node.index)) {
      defaults.set(node.index, node.defaultText);
    }
    if (node.choices && node.choices.length > 0 && !choicesByIndex.has(node.index)) {
      choicesByIndex.set(node.index, node.choices);
    }
  }

  const hasNonZeroStop = [...tabstopSet].some((idx) => idx > 0);
  const hasZeroStop = tabstopSet.has(0);
  if (hasNonZeroStop && !hasZeroStop) {
    tabstopSet.add(0);
  }

  // CodeMirror sorts numeric fields ascending with `0` mapped to `1e9` (last).
  const orderedIndices = [...tabstopSet].sort((a, b) => (a === 0 ? 1e9 : a) - (b === 0 ? 1e9 : b));
  const choicesByField = new Map<number, string[]>();
  orderedIndices.forEach((tabIndex, fieldIdx) => {
    const choices = choicesByIndex.get(tabIndex);
    if (choices) choicesByField.set(fieldIdx, choices);
  });

  let cmTemplate = "";
  for (const node of nodes) {
    if (node.kind === "text") {
      cmTemplate += escapeForCodeMirrorText(node.value);
      continue;
    }
    if (node.index === 0) {
      cmTemplate += "${0}";
      continue;
    }
    const rawDefault = defaults.get(node.index) ?? "";
    // CodeMirror's numbered placeholder regex `${n:default}` forbids `{` and `}` inside `default`.
    if (!rawDefault || /[{}]/.test(rawDefault)) {
      cmTemplate += rawDefault ? escapeForCodeMirrorText(rawDefault) : `\${${node.index}}`;
    } else {
      cmTemplate += `\${${node.index}:${rawDefault}}`;
    }
  }

  if (hasNonZeroStop && !hasZeroStop) {
    cmTemplate += "${0}";
  }

  return {
    cmTemplate,
    choicesByField,
    fieldCount: orderedIndices.length,
  };
};
