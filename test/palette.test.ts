import { describe, expect, test } from "bun:test";
import {
  creationFilename,
  filterCommands,
  filterFiles,
  filterTaskLists,
  parsePaletteQuery,
  shouldAcceptHoverMove,
  stepPaletteIndex,
  type PaletteCommand,
} from "../src/mainview/palette";
import { parseTaskTree } from "../src/shared/tasks";

describe("palette navigation", () => {
  test("stepPaletteIndex clamps at top and bottom instead of wrapping", () => {
    expect(stepPaletteIndex(0, -1, 24)).toBe(0);
    expect(stepPaletteIndex(0, 1, 24)).toBe(1);
    expect(stepPaletteIndex(22, 1, 24)).toBe(23);
    expect(stepPaletteIndex(23, 1, 24)).toBe(23);
    expect(stepPaletteIndex(23, -1, 24)).toBe(22);
    expect(stepPaletteIndex(0, 1, 1)).toBe(0);
    expect(stepPaletteIndex(0, 1, 0)).toBe(0);
    expect(stepPaletteIndex(7, 8, 12)).toBe(11);
    expect(stepPaletteIndex(7, -8, 12)).toBe(0);
  });

  test("typed file creation adds the appropriate suffix only once", () => {
    expect(creationFilename("notes.md", "file")).toBe("notes.md");
    expect(creationFilename("v1.map", "sketch")).toBe("v1.map.sketch.svg");
    expect(creationFilename("map.sketch.svg", "sketch")).toBe("map.sketch.svg");
    expect(creationFilename("users", "http")).toBe("users.http");
    expect(creationFilename("users.HTTP", "http")).toBe("users.HTTP");
  });

  test("long prefixes and late substrings stay ahead of fuzzy matches", () => {
    const long = "x".repeat(600);
    const names = ["a-b", long + "ab", "ab" + long, "ab"];
    expect(filterFiles(names, "ab")).toEqual([...names].reverse());
  });

  test("finds lists by their best task match without duplicating lists", () => {
    const lists = parseTaskTree(
      [],
      ["review", "sprint", "later"],
      [
        { list: "sprint", task: "review docs" },
        { list: "sprint", task: "review" },
        { list: "later", task: "review tests" },
      ],
    );
    lists.find((list) => list.name === "sprint")!.tasks[0]!.done = true;
    const matches = filterTaskLists(lists, " REVIEW ");
    expect(matches.map((item) => item.name)).toEqual(["review", "sprint", "later"]);
    expect(matches[1]).toMatchObject({
      done: 1,
      list: { name: "sprint" },
      match: { name: "review" },
    });
    expect(filterTaskLists(lists, "").map((item) => item.name)).toEqual(lists.map((l) => l.name));
  });

  test("task matches keep the create-list action last and reject invalid names", () => {
    const lists = parseTaskTree([], [], [{ list: "sprint", task: "publish" }]);
    expect(filterTaskLists(lists, "pub")).toMatchObject([
      { name: "sprint" },
      { name: "pub", create: true },
    ]);
    expect(filterTaskLists(lists, ".hidden")).toEqual([]);
    expect(filterTaskLists(lists, "a/b")).toEqual([]);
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

  test("shouldAcceptHoverMove ignores initial and stationary synthetic mousemove events", () => {
    const first = shouldAcceptHoverMove(null, { x: 200, y: 150 });
    expect(first).toEqual({ accept: false, pointer: { x: 200, y: 150 } });

    const same = shouldAcceptHoverMove(first.pointer, { x: 200, y: 150 });
    expect(same).toEqual({ accept: false, pointer: { x: 200, y: 150 } });

    const moved = shouldAcceptHoverMove(same.pointer, { x: 202, y: 150 });
    expect(moved).toEqual({ accept: true, pointer: { x: 202, y: 150 } });
  });
});
