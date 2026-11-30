import type { JumpMode } from "./types";

export type JumpDirection = "forward" | "backward";

export type JumpMatch = {
  /** Absolute character offset where the match begins (the jump target). */
  from: number;
  /** Absolute character offset where the match ends. */
  to: number;
};

export type JumpSearchResult = {
  matches: JumpMatch[];
  /** Whether the returned matches came from the visible viewport or the full document. */
  scope: "viewport" | "full";
};

const collectMatches = (
  text: string,
  start: number,
  end: number,
  query: string,
  excludeCursor?: number,
): JumpMatch[] => {
  const from = Math.max(0, Math.min(text.length, start));
  const to = Math.max(from, Math.min(text.length, end));
  if (to - from < query.length) return [];

  const caseSensitive = query !== query.toLowerCase();
  const slice = text.slice(from, to);
  const haystack = caseSensitive ? slice : slice.toLowerCase();
  const needle = caseSensitive ? query : query.toLowerCase();

  const matches: JumpMatch[] = [];
  let idx = 0;
  while (idx <= haystack.length - needle.length) {
    const found = haystack.indexOf(needle, idx);
    if (found === -1) break;
    const matchFrom = from + found;
    if (matchFrom !== excludeCursor) {
      matches.push({ from: matchFrom, to: matchFrom + needle.length });
    }
    // Advance by 1 so overlapping candidates (e.g. "aa" in "aaa") aren't missed.
    idx = found + 1;
  }
  return matches;
};

const sortByProximity = (
  matches: JumpMatch[],
  cursor: number,
  prefer: JumpDirection,
): JumpMatch[] =>
  matches.sort((a, b) => {
    const distDiff = Math.abs(a.from - cursor) - Math.abs(b.from - cursor);
    if (distDiff !== 0) return distDiff;
    const aPreferred = prefer === "forward" ? a.from > cursor : a.from < cursor;
    const bPreferred = prefer === "forward" ? b.from > cursor : b.from < cursor;
    if (aPreferred !== bPreferred) return aPreferred ? -1 : 1;
    return a.from - b.from;
  });

/**
 * Find candidate matches for the multi-char Vim `t`-style jump motion:
 * - `"directional"`: searches forward or backward from `cursor` within the visible viewport.
 * - `"full"`: searches the entire document bidirectionally, ordered nearest to `cursor`.
 * - `"auto"`: searches the visible viewport bidirectionally first, falling back to the full
 *   document when no visible matches exist.
 *
 * Uses smart-case matching (lowercase is case-insensitive; any uppercase is exact).
 */
export const findJumpMatches = (
  text: string,
  cursor: number,
  viewportStart: number,
  viewportEnd: number,
  query: string,
  direction: JumpDirection,
  mode: JumpMode = "auto",
): JumpSearchResult => {
  if (!query) return { matches: [], scope: mode === "full" ? "full" : "viewport" };

  if (mode === "directional") {
    const start = Math.max(0, Math.min(text.length, viewportStart));
    const end = Math.max(start, Math.min(text.length, viewportEnd));
    const searchStart =
      direction === "forward" ? Math.max(start, Math.min(end, cursor + 1)) : start;
    const searchEnd = direction === "forward" ? end : Math.max(start, Math.min(end, cursor));
    const matches = collectMatches(text, searchStart, searchEnd, query);
    if (direction === "backward") matches.reverse();
    return { matches, scope: "viewport" };
  }

  if (mode === "full") {
    const matches = sortByProximity(
      collectMatches(text, 0, text.length, query, cursor),
      cursor,
      direction,
    );
    return { matches, scope: "full" };
  }

  // "auto": visible viewport bidirectionally first; fall back to full document if none visible.
  const visible = sortByProximity(
    collectMatches(text, viewportStart, viewportEnd, query, cursor),
    cursor,
    direction,
  );
  if (visible.length > 0) return { matches: visible, scope: "viewport" };

  const full = sortByProximity(
    collectMatches(text, 0, text.length, query, cursor),
    cursor,
    direction,
  );
  return { matches: full, scope: "full" };
};
