import { describe, expect, test } from "bun:test";
import { filterFiles, stepPaletteIndex } from "../src/mainview/palette";

describe("palette navigation", () => {
  test("stepPaletteIndex clamps at top and bottom instead of wrapping", () => {
    expect(stepPaletteIndex(0, -1, 24)).toBe(0);
    expect(stepPaletteIndex(0, 1, 24)).toBe(1);
    expect(stepPaletteIndex(22, 1, 24)).toBe(23);
    expect(stepPaletteIndex(23, 1, 24)).toBe(23);
    expect(stepPaletteIndex(23, -1, 24)).toBe(22);
    expect(stepPaletteIndex(0, 1, 1)).toBe(0);
    expect(stepPaletteIndex(0, 1, 0)).toBe(0);
  });

  test("filterFiles preserves original order for empty query and ranks matches", () => {
    const themes = ["overload", "overload-abyss", "overload-violet"];
    expect(filterFiles(themes, "")).toEqual(themes);
    expect(filterFiles(themes, "vio")).toEqual(["overload-violet"]);
  });
});
