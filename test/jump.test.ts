import { describe, expect, test } from "bun:test";
import { findJumpMatches } from "../src/shared/jump";

describe("findJumpMatches", () => {
  const sample = "const alpha = 1;\nconst alpine = alpha + 2;\nconst Beta = alpine;";

  test("finds forward matches after cursor and narrows to a unique match start", () => {
    // Cursor at 0 ("c" of first const): "al" matches 4 times forward.
    const twoChars = findJumpMatches(sample, 0, 0, sample.length, "al", "forward");
    expect(twoChars).toHaveLength(4);
    expect(twoChars[0]).toEqual({ from: sample.indexOf("alpha"), to: sample.indexOf("alpha") + 2 });

    // Typing "alpi" narrows to 2 matches ("alpine" twice).
    const fourChars = findJumpMatches(sample, 0, 0, sample.length, "alpi", "forward");
    expect(fourChars).toHaveLength(2);

    // Typing "alpine;" narrows to a single match and gives its exact start offset.
    const unique = findJumpMatches(sample, 0, 0, sample.length, "alpine;", "forward");
    expect(unique).toEqual([
      { from: sample.lastIndexOf("alpine;"), to: sample.lastIndexOf("alpine;") + 7 },
    ]);
  });

  test("searches backward from cursor in nearest-first order", () => {
    const cursor = sample.length;
    const matches = findJumpMatches(sample, cursor, 0, sample.length, "const", "backward");
    expect(matches.map((m) => m.from)).toEqual([
      sample.lastIndexOf("const"),
      sample.indexOf("const", 1),
      0,
    ]);
  });

  test("uses smart-case (case-insensitive for lowercase, exact when uppercase is present)", () => {
    const lower = findJumpMatches(sample, 0, 0, sample.length, "beta", "forward");
    expect(lower).toHaveLength(1);
    expect(lower[0]!.from).toBe(sample.indexOf("Beta"));

    const exactMiss = findJumpMatches(sample, 0, 0, sample.length, "ALPHA", "forward");
    expect(exactMiss).toHaveLength(0);

    const exactHit = findJumpMatches(sample, 0, 0, sample.length, "Beta", "forward");
    expect(exactHit).toHaveLength(1);
  });

  test("respects visible viewport bounds and skips the cursor's own offset", () => {
    const line2Start = sample.indexOf("\n") + 1;
    const line2End = sample.indexOf("\n", line2Start);
    // Only search within line 2; cursor at start of line 2 skips "const" at line2Start.
    const matches = findJumpMatches(sample, line2Start, line2Start, line2End, "const", "forward");
    expect(matches).toEqual([]);
  });
});
