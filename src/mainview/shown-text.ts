/** WebKit lays out all of a long text, at up to 100 times its size. Show this much of it at first. */
export const SHOWN_CHARS = 200_000;

/** Where to cut `text` to show its start: after a line, unless the last one is very long. */
export const headLength = (text: string) => {
  if (text.length <= SHOWN_CHARS) return text.length;
  const lineEnd = text.lastIndexOf("\n", SHOWN_CHARS - 1) + 1;
  return lineEnd > SHOWN_CHARS - 10_000 ? lineEnd : SHOWN_CHARS;
};

/**
 * Remove at least `count` characters from the start of `target`'s spans of text,
 * on to the end of that line if it's near. Returns how many went.
 */
export const trimStart = (target: Element, count: number) => {
  let removed = 0;
  while (removed < count && target.firstChild) {
    const span = target.firstChild;
    const text = span.firstChild as Text | null;
    if (!text) {
      span.remove();
      continue;
    }
    const left = count - removed;
    if (text.length <= left) {
      removed += text.length;
      text.remove();
      continue;
    }
    const lineEnd = text.data.slice(left, left + 1000).indexOf("\n");
    const cut = left + lineEnd + 1;
    text.deleteData(0, cut);
    removed += cut;
  }
  return removed;
};
