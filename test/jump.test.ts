import { describe, expect, test } from "bun:test";
import { findJumpMatches } from "../src/shared/jump";

describe("findJumpMatches", () => {
  const sample = "const alpha = 1;\nconst alpine = alpha + 2;\nconst Beta = alpine;";
  const line2Start = sample.indexOf("\n") + 1;
  const line2End = sample.indexOf("\n", line2Start);

  test("directional mode searches forward or backward within the visible viewport", () => {
    const twoChars = findJumpMatches(sample, 0, 0, sample.length, "al", "forward", "directional");
    expect(twoChars.scope).toBe("viewport");
    expect(twoChars.matches).toHaveLength(4);
    expect(twoChars.matches[0]).toEqual({
      from: sample.indexOf("alpha"),
      to: sample.indexOf("alpha") + 2,
    });

    const unique = findJumpMatches(
      sample,
      0,
      0,
      sample.length,
      "alpine;",
      "forward",
      "directional",
    );
    expect(unique.matches).toEqual([
      { from: sample.lastIndexOf("alpine;"), to: sample.lastIndexOf("alpine;") + 7 },
    ]);

    const backward = findJumpMatches(
      sample,
      sample.length,
      0,
      sample.length,
      "const",
      "backward",
      "directional",
    );
    expect(backward.matches.map((m) => m.from)).toEqual([
      sample.lastIndexOf("const"),
      sample.indexOf("const", 1),
      0,
    ]);
  });

  test("full mode searches the entire file bidirectionally ordered by proximity to cursor", () => {
    const cursor = line2Start + 6; // inside line 2, on "alpine"
    const res = findJumpMatches(sample, cursor, line2Start, line2End, "const", "forward", "full");
    expect(res.scope).toBe("full");
    // Line 2's "const" is closest (6 chars back), then line 1 (23 back) vs line 3 (20 forward).
    expect(res.matches.map((m) => m.from)).toEqual([line2Start, sample.lastIndexOf("const"), 0]);
  });

  test("auto mode prioritizes visible viewport matches and falls back to full file when none are visible", () => {
    const cursor = line2Start;
    // "alpha" exists on line 2 (visible) AND line 1 (off-screen): auto only sees the visible one!
    const visible = findJumpMatches(
      sample,
      cursor,
      line2Start,
      line2End,
      "alpha",
      "forward",
      "auto",
    );
    expect(visible.scope).toBe("viewport");
    expect(visible.matches).toHaveLength(1);
    expect(visible.matches[0]!.from).toBe(sample.indexOf("alpha", line2Start));

    // "Beta" is only on line 3 (outside [line2Start, line2End]): auto falls back to full file!
    const fallback = findJumpMatches(
      sample,
      cursor,
      line2Start,
      line2End,
      "beta",
      "forward",
      "auto",
    );
    expect(fallback.scope).toBe("full");
    expect(fallback.matches).toEqual([
      { from: sample.indexOf("Beta"), to: sample.indexOf("Beta") + 4 },
    ]);
  });

  test("uses smart-case and skips the cursor's own offset", () => {
    const exactMiss = findJumpMatches(sample, 0, 0, sample.length, "ALPHA", "forward", "full");
    expect(exactMiss.matches).toHaveLength(0);

    const exactHit = findJumpMatches(sample, 0, 0, sample.length, "Beta", "forward", "full");
    expect(exactHit.matches).toHaveLength(1);

    const skipSelf = findJumpMatches(
      sample,
      line2Start,
      line2Start,
      line2End,
      "const",
      "forward",
      "directional",
    );
    expect(skipSelf.matches).toEqual([]);
  });
});
