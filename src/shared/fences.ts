import { PANQE_TYPES, parseBlockInfo } from "./dynamic-markdown";
import { isRunnable, languageForPath } from "./languages";
import type { BlockInfo } from "./types";

/** Markdown fenced code blocks that Bun can run directly via runShortcut. */
export type RunnableFence = {
  /** Block body, without the opening or closing fence lines. */
  code: string;
  /** File extension (without leading dot) to run the block as. */
  ext: string;
  /** Info string language token as written (e.g. "ts", "typescript", "jsx"). */
  lang: string;
  /** Character offset where the opening fence line begins. */
  from: number;
  /** Character offset where the closing fence line ends (or EOF if unclosed). */
  to: number;
  /** 1-based line number in the Markdown document where `code` starts. */
  startLine: number;
  /** Set for a named (dynamic) block. */
  block?: BlockInfo;
};

/** Resolved runnable code for either a runnable file or a Markdown embedded fence. */
export type RunnableTarget = {
  code: string;
  ext?: string;
  lang?: string;
  fenceIndex?: number;
  block?: BlockInfo;
};

const FENCE_EXTENSIONS: Record<string, string> = {
  ts: "ts",
  typescript: "ts",
  mts: "mts",
  tsx: "tsx",
  js: "js",
  javascript: "js",
  mjs: "mjs",
  jsx: "jsx",
};

export const fenceExtension = (info: string): { lang: string; ext: string } | undefined => {
  const lang = info.trim().split(/[\s{]/, 1)[0]?.toLowerCase() ?? "";
  const ext = Object.hasOwn(FENCE_EXTENSIONS, lang) ? FENCE_EXTENSIONS[lang] : undefined;
  return ext ? { lang, ext } : undefined;
};

/** All top-level fenced code blocks with a runnable JS/TS language tag in Markdown `text`. */
export const findRunnableFences = (text: string): RunnableFence[] => {
  const fences: RunnableFence[] = [];
  let offset = 0;
  let lineNumber = 1;
  let open:
    | {
        char: string;
        length: number;
        runnable?: {
          lang: string;
          ext: string;
          from: number;
          bodyStart: number;
          startLine: number;
          block?: BlockInfo;
        };
      }
    | undefined;

  while (offset <= text.length) {
    const nl = text.indexOf("\n", offset);
    const lineEnd = nl === -1 ? text.length : nl;
    const rawLine = text.slice(offset, lineEnd);
    const line = rawLine.endsWith("\r") ? rawLine.slice(0, -1) : rawLine;
    const nextOffset = nl === -1 ? text.length + 1 : nl + 1;

    if (!open) {
      const match = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
      if (match) {
        const marker = match[1]!;
        const info = match[2] ?? "";
        // CommonMark: backtick info strings cannot contain backticks.
        if (marker[0] !== "`" || !info.includes("`")) {
          const parsed = fenceExtension(info);
          const block = parsed && parseBlockInfo(info);
          open = {
            char: marker[0]!,
            length: marker.length,
            ...(parsed && {
              runnable: {
                lang: parsed.lang,
                ext: parsed.ext,
                from: offset,
                bodyStart: Math.min(nextOffset, text.length),
                startLine: lineNumber + 1,
                ...(block && { block }),
              },
            }),
          };
        }
      }
    } else {
      const closeMatch = /^ {0,3}(`{3,}|~{3,})[ \t]*$/.exec(line);
      if (closeMatch && closeMatch[1]![0] === open.char && closeMatch[1]!.length >= open.length) {
        if (open.runnable) {
          fences.push({
            code: text.slice(open.runnable.bodyStart, offset),
            ext: open.runnable.ext,
            lang: open.runnable.lang,
            from: open.runnable.from,
            to: lineEnd,
            startLine: open.runnable.startLine,
            ...(open.runnable.block && { block: open.runnable.block }),
          });
        }
        open = undefined;
      }
    }

    offset = nextOffset;
    lineNumber++;
  }

  if (open?.runnable) {
    fences.push({
      code: text.slice(open.runnable.bodyStart),
      ext: open.runnable.ext,
      lang: open.runnable.lang,
      from: open.runnable.from,
      to: text.length,
      startLine: open.runnable.startLine,
      ...(open.runnable.block && { block: open.runnable.block }),
    });
  }

  return fences;
};

/**
 * The runnable fenced code block containing `offset`, or the sole runnable block
 * in the document when `offset` is outside all of them.
 */
export const findRunnableFenceAt = (text: string, offset: number): RunnableFence | undefined => {
  const fences = findRunnableFences(text);
  const atCursor = fences.find((fence) => offset >= fence.from && offset <= fence.to);
  if (atCursor) return atCursor;
  return fences.length === 1 ? fences[0] : undefined;
};

/**
 * Resolve what should run for `path`: the file itself if runnable, or the
 * Markdown fence at `cursorOffset` (falling back to the sole fence, or
 * `fallbackFenceIndex` when re-running on save while output is open).
 */
export const resolveRunnableTarget = (
  path: string,
  text: string,
  cursorOffset: number,
  fallbackFenceIndex?: number,
): RunnableTarget | undefined => {
  if (isRunnable(path)) return { code: text };
  if (languageForPath(path) !== "markdown") return undefined;
  const fences = findRunnableFences(text);
  const atCursor = fences.findIndex(
    (fence) => cursorOffset >= fence.from && cursorOffset <= fence.to,
  );
  const idx =
    atCursor !== -1
      ? atCursor
      : fences.length === 1
        ? 0
        : fallbackFenceIndex !== undefined && fences[fallbackFenceIndex]
          ? fallbackFenceIndex
          : -1;
  if (idx === -1) return undefined;
  const fence = fences[idx]!;
  return {
    code: fence.code,
    ext: fence.ext,
    lang: fence.lang,
    fenceIndex: idx,
    ...(fence.block && { block: fence.block }),
  };
};

/** Language server view of a Markdown file's JS/TS fences (see `maskFences`). */
export type MaskedFences = {
  /** The Markdown with everything but fence code blanked out: same lines and columns. */
  text: string;
  /** "tsx" when a fence needs JSX, else "ts". */
  ext: "ts" | "tsx";
};

export const fenceLanguage = (fences: readonly RunnableFence[]) =>
  fences.some(({ ext }) => ext === "tsx" || ext === "jsx") ? "tsx" : "ts";

const IMPORTS_OR_EXPORTS = /^[ \t]*(import|export)[\s{*]/m;

/**
 * The Markdown `text` as one TypeScript file for a language server: fence code
 * stays at its line and column, all else becomes spaces, so positions in the
 * editor are positions in this file. A fence without imports or exports gets
 * its own block scope (`{` and `}` in place of its fence lines), as it runs on
 * its own; `export {}` at the end keeps the file a module. Undefined without
 * JS/TS fences.
 */
export const maskFences = (text: string): MaskedFences | undefined => {
  const fences = findRunnableFences(text);
  if (!fences.length) return undefined;
  // Append runs of spaces and unchanged code, avoiding a character array the size of the file.
  const parts: string[] = [];
  let cursor = 0;
  const blankUntil = (end: number) => {
    parts.push(text.slice(cursor, end).replace(/[^\n]+/g, (run) => " ".repeat(run.length)));
    cursor = end;
  };
  let unclosedBlock = false;
  for (const fence of fences) {
    const bodyStart = Math.min(text.indexOf("\n", fence.from) + 1 || text.length, text.length);
    const block = !IMPORTS_OR_EXPORTS.test(fence.code);
    if (block) {
      blankUntil(fence.from);
      parts.push("{");
      cursor++;
    }
    blankUntil(bodyStart);
    parts.push(fence.code);
    cursor += fence.code.length;
    if (block) {
      if (cursor === text.length) unclosedBlock = true;
      else {
        parts.push("}");
        cursor++;
      }
    }
  }
  blankUntil(text.length);
  parts.push(unclosedBlock ? "\n}\nexport {};\n" : "\nexport {};\n");
  if (fences.some(({ code }) => /\bpanqe\b/.test(code))) parts.push(`${PANQE_TYPES}\n`);
  return { text: parts.join(""), ext: fenceLanguage(fences) };
};
