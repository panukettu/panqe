/** A `{{placeholder}}` token in a prompt template. */
export type Placeholder = { from: number; to: number; name: string };

/** Matches non-empty single-line `{{name}}` template placeholders. */
export const PLACEHOLDER_RE = /\{\{[^{}\r\n]+\}\}/g;

/** All `{{placeholder}}` ranges in `text`, in document order. */
export const findPlaceholders = (text: string): Placeholder[] => {
  const results: Placeholder[] = [];
  for (const match of text.matchAll(PLACEHOLDER_RE)) {
    const raw = match[0];
    const from = match.index;
    const name = raw.slice(2, -2).trim();
    if (!name) continue;
    results.push({ from, to: from + raw.length, name });
  }
  return results;
};

/**
 * Next (or previous) `{{placeholder}}` relative to the current selection `[from, to]`,
 * wrapping around the document.
 */
export const findAdjacentPlaceholder = (
  text: string,
  from: number,
  to: number,
  forward = true,
): Placeholder | undefined => {
  const all = findPlaceholders(text);
  if (!all.length) return undefined;
  if (forward) {
    return all.find((p) => p.from >= to && !(p.from === from && p.to === to)) ?? all[0];
  }
  for (let i = all.length - 1; i >= 0; i--) {
    const p = all[i]!;
    if (p.to <= from && !(p.from === from && p.to === to)) return p;
  }
  return all.at(-1);
};

/** Compact word/char/line counts for prompt formatting feedback. */
export const textStats = (text: string): { lines: number; words: number; chars: number } => {
  const chars = text.length;
  const trimmed = text.trim();
  const words = trimmed ? trimmed.split(/\s+/).length : 0;
  const lines = chars === 0 ? 0 : text.split("\n").length;
  return { lines, words, chars };
};

export const formatStats = (text: string, includeLines = false): string => {
  const { lines, words, chars } = textStats(text);
  const parts: string[] = [];
  if (includeLines && lines > 1) parts.push(`${lines} lines`);
  parts.push(`${words} ${words === 1 ? "word" : "words"}`);
  parts.push(`${chars} ${chars === 1 ? "char" : "chars"}`);
  return parts.join(" · ");
};

/** Fill from a single snapshot, so pasted values never become new placeholders. */
export function fillPrompt(text: string, values: ReadonlyMap<string, string>) {
  return text.replace(PLACEHOLDER_RE, (token) => values.get(token.slice(2, -2).trim()) ?? token);
}
