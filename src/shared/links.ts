/**
 * Lightweight URL detection for Cmd+Click links inside the editor.
 * Trims trailing sentence punctuation, unmatched closing delimiters,
 * and wrapping Markdown emphasis while preserving balanced parentheses
 * and IPv6 literals.
 */

export type UrlMatch = {
  url: string;
  /** Start offset within the scanned line. */
  from: number;
  /** End offset (exclusive) within the scanned line. */
  to: number;
};

const URL_RE = /https?:\/\/[^\s<>"'`\\“”‘’]+/gi;
const TRAILING_PUNCT_RE = /[.,;:!?|]+$/;

const PAIRS: ReadonlyArray<readonly [open: string, close: string]> = [
  ["(", ")"],
  ["[", "]"],
  ["{", "}"],
];

const WRAP_DELIMITERS = ["***", "**", "~~", "*"] as const;

const countChar = (text: string, ch: string): number => {
  let count = 0;
  for (let i = 0; i < text.length; i++) {
    if (text[i] === ch) count += 1;
  }
  return count;
};

/**
 * Trim trailing punctuation, unmatched closing brackets, and optional wrapping
 * Markdown emphasis delimiters (when `preceding` ends with the matching opener).
 */
export const trimUrlCandidate = (raw: string, preceding = ""): string => {
  let url = raw;
  while (url.length > 0) {
    const before = url;
    url = url.replace(TRAILING_PUNCT_RE, "");
    for (const [open, close] of PAIRS) {
      while (url.endsWith(close) && countChar(url, close) > countChar(url, open)) {
        url = url.slice(0, -1);
      }
    }
    if (preceding) {
      for (const delim of WRAP_DELIMITERS) {
        if (preceding.endsWith(delim) && url.endsWith(delim) && url.length > delim.length) {
          url = url.slice(0, -delim.length);
          break;
        }
      }
    }
    if (url === before) break;
  }
  return url;
};

const hasValidHost = (url: string): boolean => {
  if (/^https?:\/\/\//i.test(url)) return false;
  try {
    return new URL(url).hostname.length > 0;
  } catch {
    return false;
  }
};

/** Find the HTTP(S) URL covering `charOffset` in `lineText`, if any. */
export const findUrlAt = (lineText: string, charOffset: number): UrlMatch | undefined => {
  if (charOffset < 0 || charOffset >= lineText.length) return undefined;
  URL_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = URL_RE.exec(lineText)) !== null) {
    const from = match.index;
    if (from > charOffset) break;
    const preceding = lineText.slice(Math.max(0, from - 3), from);
    const trimmed = trimUrlCandidate(match[0], preceding);
    const to = from + trimmed.length;
    if (charOffset >= from && charOffset < to && hasValidHost(trimmed)) {
      return { url: trimmed, from, to };
    }
  }
  return undefined;
};
