import { PLACEHOLDER_RE } from "./templates";

export type InlineNode =
  | { type: "text"; text: string }
  | { type: "code"; text: string }
  | { type: "strong"; children: InlineNode[] }
  | { type: "em"; children: InlineNode[] }
  | { type: "del"; children: InlineNode[] }
  | { type: "link"; href: string; children: InlineNode[] }
  | { type: "image"; alt: string; src: string }
  | { type: "placeholder"; text: string }
  | { type: "break" };

export type ListItem = {
  checked?: boolean;
  children: InlineNode[];
  subBlocks?: MarkdownBlock[];
};

export type MarkdownBlock =
  | { type: "heading"; level: 1 | 2 | 3 | 4 | 5 | 6; children: InlineNode[] }
  | { type: "paragraph"; children: InlineNode[] }
  | { type: "code"; lang: string; code: string; startLine: number }
  | { type: "mdx"; code: string }
  | { type: "blockquote"; blocks: MarkdownBlock[] }
  | { type: "list"; ordered: boolean; start: number; items: ListItem[] }
  | {
      type: "table";
      headers: InlineNode[][];
      aligns: ("left" | "center" | "right" | undefined)[];
      rows: InlineNode[][][];
    }
  | { type: "hr" };

const SAFE_URL_RE = /^(?:https?:\/\/|mailto:|#|\/)/i;

/** Only allow safe URL schemes (never javascript:, data:text/html, vbscript:, etc.). */
export const isSafeUrl = (url: string): boolean => SAFE_URL_RE.test(url.trim());

/** Split plain text segments so `{{placeholder}}` tokens can be highlighted cleanly. */
const splitPlaceholders = (text: string): InlineNode[] => {
  if (!text.includes("{{")) return text ? [{ type: "text", text }] : [];
  const nodes: InlineNode[] = [];
  const re = new RegExp(PLACEHOLDER_RE.source, "g");
  let last = 0;
  let match: RegExpExecArray | null;
  while ((match = re.exec(text)) !== null) {
    if (match.index > last) nodes.push({ type: "text", text: text.slice(last, match.index) });
    nodes.push({ type: "placeholder", text: match[0] });
    last = match.index + match[0].length;
  }
  if (last < text.length) nodes.push({ type: "text", text: text.slice(last) });
  return nodes;
};

/** Parse inline Markdown syntax into a safe typed AST (no HTML injection). */
export const parseInlines = (input: string): InlineNode[] => {
  const out: InlineNode[] = [];
  let i = 0;
  let buf = "";

  const flush = () => {
    if (!buf) return;
    out.push(...splitPlaceholders(buf));
    buf = "";
  };

  while (i < input.length) {
    const ch = input[i]!;

    // Backslash escape for ASCII punctuation.
    if (ch === "\\" && i + 1 < input.length && /[\\`*_{}[\]()#+\-.!~|>]/.test(input[i + 1]!)) {
      buf += input[i + 1]!;
      i += 2;
      continue;
    }

    // Hard line break (`  \n` or `\\\n`) or soft break.
    if (ch === "\n") {
      if (buf.endsWith("  ")) {
        buf = buf.slice(0, -2);
        flush();
        out.push({ type: "break" });
      } else {
        buf += " ";
      }
      i++;
      continue;
    }

    // Inline code span (supporting multi-backtick spans).
    if (ch === "`") {
      let ticks = 1;
      while (input[i + ticks] === "`") ticks++;
      const delim = "`".repeat(ticks);
      const close = input.indexOf(delim, i + ticks);
      if (close !== -1) {
        flush();
        let inner = input.slice(i + ticks, close);
        if (inner.length >= 2 && inner.startsWith(" ") && inner.endsWith(" ") && inner.trim()) {
          inner = inner.slice(1, -1);
        }
        out.push({ type: "code", text: inner });
        i = close + ticks;
        continue;
      }
    }

    // Image `![alt](src)`
    if (ch === "!" && input[i + 1] === "[") {
      const closeBracket = input.indexOf("]", i + 2);
      if (closeBracket !== -1 && input[closeBracket + 1] === "(") {
        const closeParen = input.indexOf(")", closeBracket + 2);
        if (closeParen !== -1) {
          flush();
          const alt = input.slice(i + 2, closeBracket);
          const src = input.slice(closeBracket + 2, closeParen).trim();
          out.push({ type: "image", alt, src });
          i = closeParen + 1;
          continue;
        }
      }
    }

    // Link `[label](href)`
    if (ch === "[") {
      const closeBracket = findMatchingBracket(input, i);
      if (closeBracket !== -1 && input[closeBracket + 1] === "(") {
        const closeParen = input.indexOf(")", closeBracket + 2);
        if (closeParen !== -1) {
          flush();
          const label = input.slice(i + 1, closeBracket);
          const href = input
            .slice(closeBracket + 2, closeParen)
            .trim()
            .replace(/^<|>$/g, "");
          out.push({ type: "link", href, children: parseInlines(label) });
          i = closeParen + 1;
          continue;
        }
      }
    }

    // Autolink `<https://...>`
    if (ch === "<") {
      const close = input.indexOf(">", i + 1);
      if (close !== -1) {
        const candidate = input.slice(i + 1, close);
        if (/^https?:\/\/[^\s<>]+$/i.test(candidate)) {
          flush();
          out.push({
            type: "link",
            href: candidate,
            children: [{ type: "text", text: candidate }],
          });
          i = close + 1;
          continue;
        }
      }
    }

    // Strikethrough `~~...~~`
    if (ch === "~" && input[i + 1] === "~") {
      const close = input.indexOf("~~", i + 2);
      if (close > i + 2) {
        flush();
        out.push({ type: "del", children: parseInlines(input.slice(i + 2, close)) });
        i = close + 2;
        continue;
      }
    }

    // Bold + italic `***...***` or `___...___`
    if ((ch === "*" || ch === "_") && input[i + 1] === ch && input[i + 2] === ch) {
      const delim = ch.repeat(3);
      const close = input.indexOf(delim, i + 3);
      if (close > i + 3) {
        flush();
        out.push({
          type: "strong",
          children: [{ type: "em", children: parseInlines(input.slice(i + 3, close)) }],
        });
        i = close + 3;
        continue;
      }
    }

    // Bold `**...**` or `__...__`
    if ((ch === "*" || ch === "_") && input[i + 1] === ch) {
      const delim = ch + ch;
      const close = input.indexOf(delim, i + 2);
      if (close > i + 2) {
        flush();
        out.push({ type: "strong", children: parseInlines(input.slice(i + 2, close)) });
        i = close + 2;
        continue;
      }
    }

    // Italic `*...*` or `_..._` (avoid breaking snake_case words for `_`).
    if (ch === "*" || (ch === "_" && (i === 0 || !/\w/.test(input[i - 1]!)))) {
      const close = findClosingEmphasis(input, i + 1, ch);
      if (close > i + 1) {
        flush();
        out.push({ type: "em", children: parseInlines(input.slice(i + 1, close)) });
        i = close + 1;
        continue;
      }
    }

    buf += ch;
    i++;
  }

  flush();
  return out;
};

const findMatchingBracket = (input: string, openIndex: number): number => {
  let depth = 0;
  for (let i = openIndex; i < input.length; i++) {
    if (input[i] === "\\") {
      i++;
      continue;
    }
    if (input[i] === "[") depth++;
    else if (input[i] === "]") {
      depth--;
      if (depth === 0) return i;
    }
  }
  return -1;
};

const findClosingEmphasis = (input: string, start: number, ch: string): number => {
  if (input[start] === " " || input[start] === "\t") return -1;
  for (let i = start; i < input.length; i++) {
    if (input[i] === "\\") {
      i++;
      continue;
    }
    if (input[i] === "`") {
      const end = input.indexOf("`", i + 1);
      if (end !== -1) i = end;
      continue;
    }
    if (input[i] === ch && input[i - 1] !== " " && input[i - 1] !== "\t") {
      if (ch === "_" && i + 1 < input.length && /\w/.test(input[i + 1]!)) continue;
      if (input[i + 1] === ch) {
        i++;
        continue;
      }
      return i;
    }
  }
  return -1;
};

const splitTableRow = (line: string): string[] => {
  const trimmed = line.trim().replace(/^\|/, "").replace(/\|$/, "");
  const cells: string[] = [];
  let current = "";
  for (let i = 0; i < trimmed.length; i++) {
    if (trimmed[i] === "\\" && trimmed[i + 1] === "|") {
      current += "|";
      i++;
    } else if (trimmed[i] === "|") {
      cells.push(current.trim());
      current = "";
    } else {
      current += trimmed[i]!;
    }
  }
  cells.push(current.trim());
  return cells;
};

const parseTableSeparator = (
  line: string,
): ("left" | "center" | "right" | undefined)[] | undefined => {
  if (!line.includes("|") && !/^[\s:-]+$/.test(line)) return undefined;
  const cells = splitTableRow(line);
  if (cells.length === 0) return undefined;
  const aligns: ("left" | "center" | "right" | undefined)[] = [];
  for (const cell of cells) {
    if (!/^:?-{3,}:?$/.test(cell)) return undefined;
    const left = cell.startsWith(":");
    const right = cell.endsWith(":");
    aligns.push(left && right ? "center" : right ? "right" : left ? "left" : undefined);
  }
  return aligns;
};

const isHorizontalRule = (line: string) =>
  /^ {0,3}(?:(\*[ \t]*){3,}|(-[ \t]*){3,}|(_[ \t]*){3,})$/.test(line);
const isHeading = (line: string) => /^ {0,3}(#{1,6})(?:[ \t]+|$)(.*)$/.exec(line);
const isFenceOpen = (line: string) => {
  const m = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
  if (!m) return null;
  if (m[1]![0] === "`" && (m[2] ?? "").includes("`")) return null;
  return m;
};
const isUnorderedItem = (line: string) => /^([ \t]*)([-*+])[ \t]+(.*)$/.exec(line);
const isOrderedItem = (line: string) => /^([ \t]*)(\d+)\.[ \t]+(.*)$/.exec(line);
const isMdxStatement = (line: string) => /^(?:import|export)\s+/.test(line);

/** Parse Markdown (and MDX) into a structured block AST for safe React rendering. */
export const parseMarkdown = (source: string, isMdx = false): MarkdownBlock[] => {
  const lines = source.split(/\r?\n/);
  const blocks: MarkdownBlock[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i]!;

    if (line.trim() === "") {
      i++;
      continue;
    }

    // MDX top-level import/export statements.
    if (isMdx && isMdxStatement(line)) {
      const mdxLines: string[] = [line];
      i++;
      while (i < lines.length && lines[i]!.trim() !== "" && isMdxStatement(lines[i]!)) {
        mdxLines.push(lines[i]!);
        i++;
      }
      blocks.push({ type: "mdx", code: mdxLines.join("\n") });
      continue;
    }

    // Fenced code block.
    const fence = isFenceOpen(line);
    if (fence) {
      const marker = fence[1]!;
      const char = marker[0]!;
      const len = marker.length;
      const lang = (fence[2] ?? "").trim().split(/[\s{]/, 1)[0] ?? "";
      const startLine = i + 2; // 1-based line of first code line
      i++;
      const codeLines: string[] = [];
      while (i < lines.length) {
        const closeMatch = /^ {0,3}(`{3,}|~{3,})[ \t]*$/.exec(lines[i]!);
        if (closeMatch && closeMatch[1]![0] === char && closeMatch[1]!.length >= len) {
          i++;
          break;
        }
        codeLines.push(lines[i]!);
        i++;
      }
      blocks.push({ type: "code", lang, code: codeLines.join("\n"), startLine });
      continue;
    }

    // Heading.
    const heading = isHeading(line);
    if (heading) {
      const level = heading[1]!.length as 1 | 2 | 3 | 4 | 5 | 6;
      const text = heading[2]!.replace(/[ \t]+#+[ \t]*$/, "").trim();
      blocks.push({ type: "heading", level, children: parseInlines(text) });
      i++;
      continue;
    }

    // Horizontal rule.
    if (isHorizontalRule(line)) {
      blocks.push({ type: "hr" });
      i++;
      continue;
    }

    // Blockquote.
    if (/^ {0,3}>/.test(line)) {
      const quoteLines: string[] = [];
      while (
        i < lines.length &&
        (/^ {0,3}>/.test(lines[i]!) ||
          (lines[i]!.trim() !== "" && quoteLines.length > 0 && !isFenceOpen(lines[i]!)))
      ) {
        if (/^ {0,3}>/.test(lines[i]!)) {
          quoteLines.push(lines[i]!.replace(/^ {0,3}> ?/, ""));
        } else {
          break;
        }
        i++;
      }
      blocks.push({ type: "blockquote", blocks: parseMarkdown(quoteLines.join("\n"), isMdx) });
      continue;
    }

    // GFM table (header line + separator line).
    if (i + 1 < lines.length && line.includes("|")) {
      const aligns = parseTableSeparator(lines[i + 1]!);
      if (aligns) {
        const headers = splitTableRow(line).map((cell) => parseInlines(cell));
        i += 2;
        const rows: InlineNode[][][] = [];
        while (i < lines.length && lines[i]!.trim() !== "" && lines[i]!.includes("|")) {
          rows.push(splitTableRow(lines[i]!).map((cell) => parseInlines(cell)));
          i++;
        }
        blocks.push({ type: "table", headers, aligns, rows });
        continue;
      }
    }

    // Lists (unordered & ordered, with task list checkboxes).
    const ulMatch = isUnorderedItem(line);
    const olMatch = !ulMatch ? isOrderedItem(line) : null;
    if (ulMatch || olMatch) {
      const ordered = !!olMatch;
      const start = olMatch ? Number(olMatch[2]) : 1;
      const baseIndent = (ulMatch ?? olMatch)![1]!.length;
      const items: ListItem[] = [];

      while (i < lines.length) {
        const cur = lines[i]!;
        if (cur.trim() === "") {
          // Stop list if next non-empty line isn't a continuation/item.
          const next = lines[i + 1];
          if (!next) {
            i++;
            break;
          }
          const nextItem = ordered ? isOrderedItem(next) : isUnorderedItem(next);
          if (!nextItem || nextItem[1]!.length < baseIndent) {
            i++;
            break;
          }
          i++;
          continue;
        }
        const match = ordered ? isOrderedItem(cur) : isUnorderedItem(cur);
        if (!match || match[1]!.length !== baseIndent) break;

        let itemText = match[3]!;
        let checked: boolean | undefined;
        const taskMatch = /^\[([ xX])\][ \t]+(.*)$/.exec(itemText);
        if (taskMatch) {
          checked = taskMatch[1]!.toLowerCase() === "x";
          itemText = taskMatch[2]!;
        }
        i++;

        // Collect nested indented lines under this list item.
        const nested: string[] = [];
        while (i < lines.length) {
          const sub = lines[i]!;
          if (sub.trim() === "") break;
          const subIndent = sub.length - sub.trimStart().length;
          if (subIndent > baseIndent) {
            nested.push(sub.slice(Math.min(subIndent, baseIndent + 2)));
            i++;
          } else {
            break;
          }
        }

        const subBlocks = nested.length ? parseMarkdown(nested.join("\n"), isMdx) : undefined;
        items.push({
          ...(checked !== undefined && { checked }),
          children: parseInlines(itemText),
          ...(subBlocks && subBlocks.length > 0 && { subBlocks }),
        });
      }

      blocks.push({ type: "list", ordered, start, items });
      continue;
    }

    // Paragraph: collect until blank line or block boundary.
    const paraLines: string[] = [line];
    i++;
    while (i < lines.length) {
      const next = lines[i]!;
      if (
        next.trim() === "" ||
        isFenceOpen(next) ||
        isHeading(next) ||
        isHorizontalRule(next) ||
        /^ {0,3}>/.test(next) ||
        isUnorderedItem(next) ||
        isOrderedItem(next) ||
        (isMdx && isMdxStatement(next))
      ) {
        break;
      }
      if (next.includes("|") && i + 1 < lines.length && parseTableSeparator(lines[i + 1]!)) {
        break;
      }
      paraLines.push(next);
      i++;
    }
    blocks.push({ type: "paragraph", children: parseInlines(paraLines.join("\n")) });
  }

  return blocks;
};
