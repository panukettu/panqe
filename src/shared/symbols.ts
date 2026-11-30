import { languageForPath } from "./languages";

export type SymbolKind =
  | "heading"
  | "function"
  | "class"
  | "type"
  | "interface"
  | "enum"
  | "const"
  | "test"
  | "key"
  | "code";

export type DocumentSymbol = {
  name: string;
  kind: SymbolKind;
  /** 1-based line number in the document. */
  line: number;
  /** Visual depth (0 = top level). */
  depth: number;
  /** Optional short label shown on the right (e.g. "h2", "fn", "test"). */
  detail?: string;
};

const extractMarkdownSymbols = (text: string): DocumentSymbol[] => {
  const symbols: DocumentSymbol[] = [];
  const lines = text.split(/\r?\n/);
  let fence: { char: string; length: number } | undefined;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    if (!fence) {
      const openFence = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
      if (openFence) {
        const marker = openFence[1]!;
        const info = openFence[2] ?? "";
        if (marker[0] !== "`" || !info.includes("`")) {
          fence = { char: marker[0]!, length: marker.length };
          const lang = info.trim().split(/[\s{]/, 1)[0];
          if (lang) {
            symbols.push({
              name: `${lang} block`,
              kind: "code",
              line: i + 1,
              depth: 1,
              detail: "fence",
            });
          }
          continue;
        }
      }
      const heading = /^ {0,3}(#{1,6})\s+(.+?)\s*#*\s*$/.exec(line);
      if (heading) {
        const level = heading[1]!.length;
        symbols.push({
          name: heading[2]!,
          kind: "heading",
          line: i + 1,
          depth: Math.max(0, level - 1),
          detail: `h${level}`,
        });
      }
    } else {
      const closeFence = /^ {0,3}(`{3,}|~{3,})[ \t]*$/.exec(line);
      if (closeFence && closeFence[1]![0] === fence.char && closeFence[1]!.length >= fence.length) {
        fence = undefined;
      }
    }
  }
  return symbols;
};

const extractJsTsSymbols = (text: string): DocumentSymbol[] => {
  const symbols: DocumentSymbol[] = [];
  const lines = text.split(/\r?\n/);
  let inBlockComment = false;

  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i]!;
    const trimmed = raw.trim();
    if (inBlockComment) {
      if (trimmed.includes("*/")) inBlockComment = false;
      continue;
    }
    if (trimmed.startsWith("/*")) {
      if (!trimmed.includes("*/")) inBlockComment = true;
      continue;
    }
    if (!trimmed || trimmed.startsWith("//")) continue;

    const indent = raw.length - raw.trimStart().length;
    const depth = indent > 0 ? 1 : 0;

    let m: RegExpExecArray | null;
    if (
      (m = /^(?:export\s+)?(?:default\s+)?(?:async\s+)?function\s*\*?\s+([A-Za-z_$][\w$]*)/.exec(
        trimmed,
      ))
    ) {
      symbols.push({ name: m[1]!, kind: "function", line: i + 1, depth, detail: "fn" });
    } else if (
      (m = /^(?:export\s+)?(?:default\s+)?(?:abstract\s+)?class\s+([A-Za-z_$][\w$]*)/.exec(trimmed))
    ) {
      symbols.push({ name: m[1]!, kind: "class", line: i + 1, depth, detail: "class" });
    } else if ((m = /^(?:export\s+)?interface\s+([A-Za-z_$][\w$]*)/.exec(trimmed))) {
      symbols.push({ name: m[1]!, kind: "interface", line: i + 1, depth, detail: "interface" });
    } else if ((m = /^(?:export\s+)?type\s+([A-Za-z_$][\w$]*)\s*[=<]/.exec(trimmed))) {
      symbols.push({ name: m[1]!, kind: "type", line: i + 1, depth, detail: "type" });
    } else if ((m = /^(?:export\s+)?(?:const\s+)?enum\s+([A-Za-z_$][\w$]*)/.exec(trimmed))) {
      symbols.push({ name: m[1]!, kind: "enum", line: i + 1, depth, detail: "enum" });
    } else if (
      (m =
        /^(?:export\s+)?const\s+([A-Za-z_$][\w$]*)\s*(?::[^=]+)?=\s*(?:async\s+)?(?:\([^)]*\)|[A-Za-z_$][\w$]*)\s*=>/.exec(
          trimmed,
        ))
    ) {
      symbols.push({ name: m[1]!, kind: "function", line: i + 1, depth, detail: "fn" });
    } else if ((m = /^export\s+const\s+([A-Za-z_$][\w$]*)\b/.exec(trimmed))) {
      symbols.push({ name: m[1]!, kind: "const", line: i + 1, depth, detail: "const" });
    } else if (
      (m = /^(describe|it|test)(?:\.(?:only|skip|todo|each))?\s*\(\s*["'`]([^"'`]+)["'`]/.exec(
        trimmed,
      ))
    ) {
      symbols.push({
        name: m[2]!,
        kind: "test",
        line: i + 1,
        depth: m[1] === "describe" ? 0 : 1,
        detail: m[1]!,
      });
    }
  }
  return symbols;
};

const extractJsonSymbols = (text: string): DocumentSymbol[] => {
  const symbols: DocumentSymbol[] = [];
  const lines = text.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    const match = /^([ \t]*)"([^"\\]+)"\s*:/.exec(line);
    if (!match) continue;
    const indent = match[1]!.replace(/\t/g, "  ").length;
    // Keep top-level and 1st-nested keys so large JSON stays navigable.
    if (indent > 4) continue;
    symbols.push({
      name: match[2]!,
      kind: "key",
      line: i + 1,
      depth: indent <= 2 ? 0 : 1,
      detail: "key",
    });
  }
  return symbols;
};

const extractShellSymbols = (text: string): DocumentSymbol[] => {
  const symbols: DocumentSymbol[] = [];
  const lines = text.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const trimmed = lines[i]!.trim();
    const match = /^(?:function\s+)?([A-Za-z_][\w-]*)\s*\(\s*\)\s*\{?/.exec(trimmed);
    if (match) {
      symbols.push({ name: match[1]!, kind: "function", line: i + 1, depth: 0, detail: "fn" });
    }
  }
  return symbols;
};

/** Extract navigable symbols (headings, functions, classes, types, tests, JSON keys) for `path`. */
export const extractSymbols = (path: string, text: string): DocumentSymbol[] => {
  const lang = languageForPath(path);
  switch (lang) {
    case "markdown":
      return extractMarkdownSymbols(text);
    case "typescript":
    case "tsx":
    case "javascript":
    case "jsx":
      return extractJsTsSymbols(text);
    case "json":
      return extractJsonSymbols(text);
    case "shell":
      return extractShellSymbols(text);
    default:
      // Fallback: pick up markdown-style headings in plaintext scratchpads too.
      return extractMarkdownSymbols(text);
  }
};
