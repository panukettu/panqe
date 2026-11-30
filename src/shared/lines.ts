const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });

/**
 * Sort lines alphabetically (natural numeric-aware, case-insensitive).
 * Preserves whether the input ended with a trailing newline.
 */
export const sortLinesText = (text: string, direction: "asc" | "desc" = "asc"): string => {
  const trailingNewline = text.endsWith("\n");
  const body = trailingNewline ? text.slice(0, -1) : text;
  if (!body) return text;
  const lines = body.split("\n");
  lines.sort((a, b) => {
    const cmp = collator.compare(a, b) || (a < b ? -1 : a > b ? 1 : 0);
    return direction === "asc" ? cmp : -cmp;
  });
  return `${lines.join("\n")}${trailingNewline ? "\n" : ""}`;
};

/**
 * Remove duplicate lines while preserving the first occurrence's order.
 * Preserves whether the input ended with a trailing newline.
 */
export const deduplicateLinesText = (text: string): { text: string; removed: number } => {
  const trailingNewline = text.endsWith("\n");
  const body = trailingNewline ? text.slice(0, -1) : text;
  if (!body) return { text, removed: 0 };
  const lines = body.split("\n");
  const seen = new Set<string>();
  const unique: string[] = [];
  for (const line of lines) {
    if (seen.has(line)) continue;
    seen.add(line);
    unique.push(line);
  }
  const removed = lines.length - unique.length;
  return {
    text: `${unique.join("\n")}${trailingNewline ? "\n" : ""}`,
    removed,
  };
};
