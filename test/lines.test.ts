import { describe, expect, test } from "bun:test";
import { deduplicateLinesText, sortLinesText } from "../src/shared/lines";

describe("line utilities", () => {
  test("sortLinesText sorts ascending and descending with natural numeric order and preserves trailing newline", () => {
    expect(sortLinesText("item10\nitem2\nitem1\n", "asc")).toBe("item1\nitem2\nitem10\n");
    expect(sortLinesText("apple\nBanana\ncherry", "desc")).toBe("cherry\nBanana\napple");
    expect(sortLinesText("")).toBe("");
  });

  test("deduplicateLinesText removes duplicate lines while preserving first-seen order", () => {
    expect(deduplicateLinesText("b\na\nb\nc\na\n")).toEqual({
      text: "b\na\nc\n",
      removed: 2,
    });
    expect(deduplicateLinesText("one\ntwo")).toEqual({
      text: "one\ntwo",
      removed: 0,
    });
  });
});
