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

const fenceExtension = (info: string): { lang: string; ext: string } | undefined => {
  const lang = info.trim().split(/[\s{]/, 1)[0]?.toLowerCase() ?? "";
  const ext = FENCE_EXTENSIONS[lang];
  return ext ? { lang, ext } : undefined;
};

/** All fenced code blocks with a runnable JS/TS language tag in Markdown `text`. */
export const findRunnableFences = (text: string): RunnableFence[] => {
  const fences: RunnableFence[] = [];
  let offset = 0;
  let open:
    | {
        char: string;
        length: number;
        lang: string;
        ext: string;
        from: number;
        bodyStart: number;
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
          if (parsed) {
            open = {
              char: marker[0]!,
              length: marker.length,
              lang: parsed.lang,
              ext: parsed.ext,
              from: offset,
              bodyStart: Math.min(nextOffset, text.length),
            };
          }
        }
      }
    } else {
      const closeMatch = /^ {0,3}(`{3,}|~{3,})[ \t]*$/.exec(line);
      if (closeMatch && closeMatch[1]![0] === open.char && closeMatch[1]!.length >= open.length) {
        fences.push({
          code: text.slice(open.bodyStart, offset),
          ext: open.ext,
          lang: open.lang,
          from: open.from,
          to: lineEnd,
        });
        open = undefined;
      }
    }

    offset = nextOffset;
  }

  if (open) {
    fences.push({
      code: text.slice(open.bodyStart),
      ext: open.ext,
      lang: open.lang,
      from: open.from,
      to: text.length,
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
