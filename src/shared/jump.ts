export type JumpDirection = "forward" | "backward";

export type JumpMatch = {
  /** Absolute character offset where the match begins (the jump target). */
  from: number;
  /** Absolute character offset where the match ends. */
  to: number;
};

/**
 * Find all non-overlapping matches of `query` in `text` within `[rangeStart, rangeEnd]`,
 * ordered by proximity from `cursor` in `direction` (nearest first).
 *
 * Uses smart-case matching: lowercase queries match case-insensitively, while any
 * uppercase character switches to exact case-sensitive matching.
 */
export const findJumpMatches = (
  text: string,
  cursor: number,
  rangeStart: number,
  rangeEnd: number,
  query: string,
  direction: JumpDirection,
): JumpMatch[] => {
  if (!query) return [];
  const start = Math.max(0, Math.min(text.length, rangeStart));
  const end = Math.max(start, Math.min(text.length, rangeEnd));

  // Forward searches strictly after cursor; backward searches strictly before cursor.
  const searchStart = direction === "forward" ? Math.max(start, Math.min(end, cursor + 1)) : start;
  const searchEnd = direction === "forward" ? end : Math.max(start, Math.min(end, cursor));
  if (searchEnd - searchStart < query.length) return [];

  const caseSensitive = query !== query.toLowerCase();
  const slice = text.slice(searchStart, searchEnd);
  const haystack = caseSensitive ? slice : slice.toLowerCase();
  const needle = caseSensitive ? query : query.toLowerCase();

  const matches: JumpMatch[] = [];
  let idx = 0;
  while (idx <= haystack.length - needle.length) {
    const found = haystack.indexOf(needle, idx);
    if (found === -1) break;
    matches.push({ from: searchStart + found, to: searchStart + found + needle.length });
    // Advance by 1 so overlapping candidates (e.g. "aa" in "aaa") aren't missed.
    idx = found + 1;
  }

  if (direction === "backward") matches.reverse();
  return matches;
};
