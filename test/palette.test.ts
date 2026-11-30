import { describe, expect, test } from "bun:test";
import {
  filterCommands,
  filterFiles,
  parsePaletteQuery,
  stepPaletteIndex,
  type PaletteCommand,
} from "../src/mainview/palette";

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

  test("parsePaletteQuery switches between files, commands (>), and symbols (@)", () => {
    expect(parsePaletteQuery("scratch.md")).toEqual({ mode: "files", query: "scratch.md" });
    expect(parsePaletteQuery(">theme")).toEqual({ mode: "commands", query: "theme" });
    expect(parsePaletteQuery(">")).toEqual({ mode: "commands", query: "" });
    expect(parsePaletteQuery("@heading")).toEqual({ mode: "symbols", query: "heading" });
  });

  test("filterCommands matches labels and keywords", () => {
    const noop = () => {};
    const commands: PaletteCommand[] = [
      { id: "settings:theme", label: "settings: change theme", keywords: "color", run: noop },
      { id: "run:code", label: "run: code", keywords: "execute bun", run: noop },
      { id: "workspace:r2", label: "workspace: r2", keywords: "cloudflare", run: noop },
    ];
    expect(filterCommands(commands, "")).toHaveLength(3);
    expect(filterCommands(commands, "cloudflare").map((c) => c.id)).toEqual(["workspace:r2"]);
    expect(filterCommands(commands, "run:").map((c) => c.id)).toEqual(["run:code"]);
  });
});
