import { describe, expect, test } from "bun:test";
import { filterFiles, scoreFile } from "../src/mainview/palette";
import {
  findAdjacentPlaceholder,
  findPlaceholders,
  formatStats,
  textStats,
} from "../src/shared/templates";

describe("placeholders", () => {
  test("finds single-line non-empty {{placeholder}} tokens", () => {
    const doc = "Role: {{role}}\nEmpty: {{}} {{   }}\nTask: {{task name}}\nMulti: {{a\nb}}";
    expect(findPlaceholders(doc)).toEqual([
      { from: 6, to: 14, name: "role" },
      { from: 41, to: 54, name: "task name" },
    ]);
  });

  test("jumps forward and backward across placeholders with wrap-around", () => {
    const doc = "A {{one}} B {{two}} C {{three}}";
    const first = findAdjacentPlaceholder(doc, 0, 0, true);
    expect(first?.name).toBe("one");
    const second = findAdjacentPlaceholder(doc, first!.from, first!.to, true);
    expect(second?.name).toBe("two");
    const third = findAdjacentPlaceholder(doc, second!.from, second!.to, true);
    expect(third?.name).toBe("three");
    // Wraps to first.
    expect(findAdjacentPlaceholder(doc, third!.from, third!.to, true)?.name).toBe("one");
    // Backward wraps from first to last.
    expect(findAdjacentPlaceholder(doc, first!.from, first!.to, false)?.name).toBe("three");
    expect(findAdjacentPlaceholder(doc, third!.from, third!.to, false)?.name).toBe("two");
  });
});

describe("textStats", () => {
  test("counts lines, words, and characters", () => {
    expect(textStats("")).toEqual({ lines: 0, words: 0, chars: 0 });
    expect(textStats("hello")).toEqual({ lines: 1, words: 1, chars: 5 });
    expect(formatStats("hello")).toBe("1 word · 5 chars");
    expect(formatStats("hello world\nsecond line", true)).toBe("2 lines · 4 words · 23 chars");
  });
});

describe("filterFiles", () => {
  const files = ["scratch.md", "play.ts", "prompt-review.md", "notes.md", "pr.ts"];

  test("empty query keeps original recency order", () => {
    expect(filterFiles(files, "")).toEqual(files);
  });

  test("ranks exact > prefix > substring > subsequence", () => {
    expect(filterFiles(files, "pr.ts")[0]).toBe("pr.ts");
    expect(filterFiles(files, "pr")).toEqual(["pr.ts", "prompt-review.md"]);
    expect(scoreFile("prompt-review.md", "prv")).toBeGreaterThan(0);
    expect(filterFiles(files, "xyz")).toEqual([]);
  });
});
