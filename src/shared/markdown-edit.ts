/**
 * Pure Markdown editing transformations for task checkboxes and inline formatting
 * (bold, italic, strikethrough), designed for CodeMirror state commands and unit tests.
 */

export type InlineFormatMarker = "**" | "*" | "~~";

export type TextChange = {
  from: number;
  to: number;
  insert: string;
};

export type FormatRangeResult = {
  changes: TextChange[];
  selectionFrom: number;
  selectionTo: number;
};

const CHECKBOX_LINE_RE = /^(\s*(?:[-*+]|\d+[.)])\s+)\[([ xX])\](?=\s|$)/;
const LIST_LINE_RE = /^(\s*(?:[-*+]|\d+[.)])\s+)(.*)$/;
const INDENTED_TEXT_RE = /^(\s*)(\S.*)$/;
const WORD_CHAR_RE = /[\p{L}\p{N}_-]/u;
const WORD_CORE_RE = /[\p{L}\p{N}_]/u;
const BLANK_LINE_BREAK_RE = /\r?\n[ \t]*\r?\n/;

export type CheckboxLineInput = {
  from: number;
  text: string;
};

/**
 * Compute edits to toggle Markdown task checkboxes across one or more lines:
 * - Checked (`- [x]`) -> unchecked (`- [ ]`) when all target lines are checked.
 * - Unchecked (`- [ ]`) -> checked (`- [x]`) when all target lines already have checkboxes.
 * - Plain list items (`- foo`, `1. foo`) -> `- [ ] foo`, `1. [ ] foo`.
 * - Plain text lines (`  foo`) -> `  - [ ] foo`.
 * - Blank/whitespace line(s) when no non-empty line is selected -> `<indent>- [ ] `.
 */
export const computeToggleCheckboxEdits = (lines: readonly CheckboxLineInput[]): TextChange[] => {
  if (lines.length === 0) return [];
  const nonEmpty = lines.filter((line) => line.text.trim().length > 0);
  if (nonEmpty.length === 0) {
    return lines.map((line) => {
      const at = line.from + line.text.length;
      return { from: at, to: at, insert: "- [ ] " };
    });
  }

  const parsed = nonEmpty.map((line) => {
    const cb = line.text.match(CHECKBOX_LINE_RE);
    if (cb) {
      return {
        line,
        kind: "checkbox" as const,
        prefixLen: cb[1]!.length,
        checked: cb[2]!.toLowerCase() === "x",
      };
    }
    const list = line.text.match(LIST_LINE_RE);
    if (list) {
      return { line, kind: "list" as const, prefixLen: list[1]!.length };
    }
    const plain = line.text.match(INDENTED_TEXT_RE)!;
    return { line, kind: "plain" as const, indentLen: plain[1]!.length };
  });

  const allCheckboxes = parsed.every((p) => p.kind === "checkbox");
  const allChecked = allCheckboxes && parsed.every((p) => p.kind === "checkbox" && p.checked);

  const edits: TextChange[] = [];
  for (const item of parsed) {
    if (item.kind === "checkbox") {
      if (!allCheckboxes) continue;
      const targetChar = allChecked ? " " : "x";
      if ((allChecked && item.checked) || (!allChecked && !item.checked)) {
        const markPos = item.line.from + item.prefixLen + 1;
        edits.push({ from: markPos, to: markPos + 1, insert: targetChar });
      }
    } else if (item.kind === "list") {
      const at = item.line.from + item.prefixLen;
      edits.push({ from: at, to: at, insert: "[ ] " });
    } else {
      const at = item.line.from + item.indentLen;
      edits.push({ from: at, to: at, insert: "- [ ] " });
    }
  }
  return edits;
};

const countBefore = (text: string, pos: number, ch: string): number => {
  let count = 0;
  let i = pos - 1;
  while (i >= 0 && text[i] === ch) {
    count += 1;
    i -= 1;
  }
  return count;
};

const countAfter = (text: string, pos: number, ch: string): number => {
  let count = 0;
  let i = pos;
  while (i < text.length && text[i] === ch) {
    count += 1;
    i += 1;
  }
  return count;
};

const hasOutsideMarker = (
  text: string,
  from: number,
  to: number,
  marker: InlineFormatMarker,
): boolean => {
  if (marker === "*") {
    return countBefore(text, from, "*") % 2 === 1 && countAfter(text, to, "*") % 2 === 1;
  }
  const len = marker.length;
  return (
    from >= len &&
    to + len <= text.length &&
    text.slice(from - len, from) === marker &&
    text.slice(to, to + len) === marker
  );
};

const hasOddStarRun = (text: string): boolean => {
  let i = 0;
  while (i < text.length) {
    if (text[i] === "*") {
      let run = 0;
      while (i < text.length && text[i] === "*") {
        run += 1;
        i += 1;
      }
      if (run % 2 === 1) return true;
    } else {
      i += 1;
    }
  }
  return false;
};

const hasInsideMarker = (selected: string, marker: InlineFormatMarker): boolean => {
  const len = marker.length;
  if (selected.length < len * 2) return false;
  if (marker === "*") {
    let lead = 0;
    while (lead < selected.length && selected[lead] === "*") lead += 1;
    let trail = 0;
    while (trail < selected.length - lead && selected[selected.length - 1 - trail] === "*") {
      trail += 1;
    }
    if (lead % 2 !== 1 || trail % 2 !== 1 || selected.length <= lead + trail) return false;
    return !hasOddStarRun(selected.slice(lead, selected.length - trail));
  }
  if (!selected.startsWith(marker) || !selected.endsWith(marker)) return false;
  return !selected.slice(len, selected.length - len).includes(marker);
};

const findWordBoundsAt = (
  text: string,
  pos: number,
): { start: number; end: number } | undefined => {
  let start = pos;
  let end = pos;
  while (start > 0 && WORD_CHAR_RE.test(text[start - 1]!)) start -= 1;
  while (end < text.length && WORD_CHAR_RE.test(text[end]!)) end += 1;
  while (start < end && text[start] === "-") start += 1;
  while (end > start && text[end - 1] === "-") end -= 1;
  if (start >= end || pos < start || pos > end) return undefined;
  const word = text.slice(start, end);
  return WORD_CORE_RE.test(word) ? { start, end } : undefined;
};

const formatSingleSpan = (
  text: string,
  baseFrom: number,
  relFrom: number,
  relTo: number,
  marker: InlineFormatMarker,
): FormatRangeResult => {
  const len = marker.length;
  const selected = text.slice(relFrom, relTo);

  // Strip accidental outer whitespace (including trailing `\n` from Cmd+L) first so
  // both wrap and unwrap operate on the actual content span.
  const leadWs = selected.match(/^[ \t\r\n]+/)?.[0].length ?? 0;
  const trailWs = selected.match(/[ \t\r\n]+$/)?.[0].length ?? 0;
  const hasCore = leadWs + trailWs < selected.length;
  const innerFrom = hasCore ? relFrom + leadWs : relFrom;
  const innerTo = hasCore ? relTo - trailWs : relTo;

  if (hasOutsideMarker(text, innerFrom, innerTo, marker)) {
    return {
      changes: [
        { from: baseFrom + innerFrom - len, to: baseFrom + innerFrom, insert: "" },
        { from: baseFrom + innerTo, to: baseFrom + innerTo + len, insert: "" },
      ],
      selectionFrom: baseFrom + innerFrom - len,
      selectionTo: baseFrom + innerTo - len,
    };
  }

  const innerSelected = text.slice(innerFrom, innerTo);
  if (hasInsideMarker(innerSelected, marker)) {
    return {
      changes: [
        { from: baseFrom + innerFrom, to: baseFrom + innerFrom + len, insert: "" },
        { from: baseFrom + innerTo - len, to: baseFrom + innerTo, insert: "" },
      ],
      selectionFrom: baseFrom + innerFrom,
      selectionTo: baseFrom + innerTo - len * 2,
    };
  }

  return {
    changes: [
      { from: baseFrom + innerFrom, to: baseFrom + innerFrom, insert: marker },
      { from: baseFrom + innerTo, to: baseFrom + innerTo, insert: marker },
    ],
    selectionFrom: baseFrom + innerFrom + len,
    selectionTo: baseFrom + innerTo + len,
  };
};

/**
 * Compute edits and resulting selection to toggle `**bold**`, `*italic*`, or `~~strikethrough~~`
 * on a slice `[relFrom, relTo]` (offsets relative to `text`, shifted by `baseFrom`).
 */
export const computeInlineFormatRange = (
  text: string,
  baseFrom: number,
  relFrom: number,
  relTo: number,
  marker: InlineFormatMarker,
): FormatRangeResult => {
  const len = marker.length;

  if (relFrom === relTo) {
    // Cursor directly between empty delimiters (e.g. `**|**`): remove the pair.
    if (hasOutsideMarker(text, relFrom, relFrom, marker)) {
      return {
        changes: [{ from: baseFrom + relFrom - len, to: baseFrom + relFrom + len, insert: "" }],
        selectionFrom: baseFrom + relFrom - len,
        selectionTo: baseFrom + relFrom - len,
      };
    }

    // Cursor inside or touching a word: toggle formatting on the word while preserving cursor offset.
    const word = findWordBoundsAt(text, relFrom);
    if (word) {
      if (hasOutsideMarker(text, word.start, word.end, marker)) {
        return {
          changes: [
            { from: baseFrom + word.start - len, to: baseFrom + word.start, insert: "" },
            { from: baseFrom + word.end, to: baseFrom + word.end + len, insert: "" },
          ],
          selectionFrom: baseFrom + relFrom - len,
          selectionTo: baseFrom + relFrom - len,
        };
      }
      return {
        changes: [
          { from: baseFrom + word.start, to: baseFrom + word.start, insert: marker },
          { from: baseFrom + word.end, to: baseFrom + word.end, insert: marker },
        ],
        selectionFrom: baseFrom + relFrom + len,
        selectionTo: baseFrom + relFrom + len,
      };
    }

    // Not on a word: insert an empty pair and place the cursor inside.
    return {
      changes: [{ from: baseFrom + relFrom, to: baseFrom + relFrom, insert: `${marker}${marker}` }],
      selectionFrom: baseFrom + relFrom + len,
      selectionTo: baseFrom + relFrom + len,
    };
  }

  const selected = text.slice(relFrom, relTo);
  // Multi-paragraph selection spanning blank lines: format each non-empty paragraph separately
  // because CommonMark inline emphasis cannot cross blank lines.
  if (BLANK_LINE_BREAK_RE.test(selected)) {
    const paragraphs: Array<{ from: number; to: number }> = [];
    const sepRe = /\r?\n[ \t]*\r?\n+/g;
    let cursor = 0;
    let sep: RegExpExecArray | null;
    while ((sep = sepRe.exec(selected)) !== null) {
      const seg = selected.slice(cursor, sep.index);
      if (seg.trim().length > 0) {
        paragraphs.push({ from: relFrom + cursor, to: relFrom + sep.index });
      }
      cursor = sep.index + sep[0].length;
    }
    const tail = selected.slice(cursor);
    if (tail.trim().length > 0) {
      paragraphs.push({ from: relFrom + cursor, to: relTo });
    }
    if (paragraphs.length > 1) {
      const changes: TextChange[] = [];
      let totalDelta = 0;
      let firstFrom: number | undefined;
      let lastTo: number | undefined;
      for (const para of paragraphs) {
        const res = formatSingleSpan(text, baseFrom, para.from, para.to, marker);
        changes.push(...res.changes);
        if (firstFrom === undefined) firstFrom = res.selectionFrom + totalDelta;
        lastTo = res.selectionTo + totalDelta;
        for (const c of res.changes) totalDelta += c.insert.length - (c.to - c.from);
      }
      return {
        changes,
        selectionFrom: firstFrom ?? baseFrom + relFrom,
        selectionTo: lastTo ?? baseFrom + relTo,
      };
    }
  }

  return formatSingleSpan(text, baseFrom, relFrom, relTo, marker);
};
