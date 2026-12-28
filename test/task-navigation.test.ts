import { expect, test } from "bun:test";
import {
  adjacentTaskRow,
  emptyExpansion,
  isNavigableFile,
  navigableTaskLists,
  setExpanded,
  visibleTaskRows,
} from "../src/mainview/task-navigation";
import { parseTaskContext, parseTaskTree } from "../src/shared/tasks";

const lists = parseTaskTree(
  [
    "tasks/a/a.md",
    "tasks/a/notes.md",
    "tasks/a/review/review.md",
    "tasks/a/review/extra.md",
    "tasks/a/write/write.md",
    "tasks/b/b.md",
    "tasks/b/review/review.md",
    "tasks/c/c.md",
  ],
  [],
  [],
  undefined,
  new Map([
    [
      "tasks/a/review/review.md",
      [
        { line: 1, text: "first", done: true, indent: 0 },
        { line: 8, text: "nested", done: false, indent: 1 },
      ],
    ],
  ]),
);
const all = {
  lists: new Set(["a", "b", "c"]),
  tasks: new Set(["a/review"]),
  files: new Set(["a"]),
};
const ctx = (path: string) => parseTaskContext("/ws/" + path, "/ws")!;
test("UI lists omit pasted attachments without changing stored list and task files", () => {
  const image = "panqe-image-" + crypto.randomUUID() + ".svg";
  const documents = ["icon.svg", "panqe-image-custom.svg", "map.sketch.svg"];
  expect([image, ...documents].filter(isNavigableFile)).toEqual(documents);
  const stored = parseTaskTree([
    "tasks/a/" + image,
    "tasks/a/readme.md",
    "tasks/a/review/review.md",
    "tasks/a/review/" + image,
    "tasks/a/review/icon.svg",
  ]);
  const visible = navigableTaskLists(stored);
  expect(visible[0]!.files).toEqual(["tasks/a/readme.md"]);
  expect(visibleTaskRows(visible, all).map((row) => row.path)).toEqual([
    "tasks/a/readme.md",
    "tasks/a/review/review.md",
    "tasks/a/review/icon.svg",
  ]);
  expect(stored[0]!.files).toContain("tasks/a/" + image);
  expect(stored[0]!.tasks[0]!.files).toContain("tasks/a/review/" + image);
});
test("J and K reverse each other across lists, parent, first-line checkbox, nested checkbox and files", () => {
  const rows = visibleTaskRows(lists, all);
  expect(rows).toEqual([
    { path: "tasks/a/a.md" },
    { path: "tasks/a/review/review.md" },
    { path: "tasks/a/review/review.md", line: 1 },
    { path: "tasks/a/review/review.md", line: 8 },
    { path: "tasks/a/review/extra.md" },
    { path: "tasks/a/write/write.md" },
    { path: "tasks/a/notes.md" },
    { path: "tasks/b/b.md" },
    { path: "tasks/b/review/review.md" },
    { path: "tasks/c/c.md" },
  ]);
  for (const [i, row] of rows.entries()) {
    for (const step of [1, -1] as const)
      expect(adjacentTaskRow(lists, all, ctx(row.path), row.line, step)).toEqual(rows[i + step]);
  }
});
test("collapsing a task skips its lines and files even from inside one", () => {
  const folded = setExpanded(all, "tasks", "a/review", false);
  for (const path of ["tasks/a/review/review.md", "tasks/a/review/extra.md"]) {
    expect(adjacentTaskRow(lists, folded, ctx(path), 8, 1)?.path).toBe("tasks/a/write/write.md");
    expect(adjacentTaskRow(lists, folded, ctx(path), 8, -1)?.path).toBe("tasks/a/a.md");
  }
  expect(adjacentTaskRow(lists, folded, ctx("tasks/a/write/write.md"), undefined, -1)).toEqual({
    path: "tasks/a/review/review.md",
  });
  expect(visibleTaskRows(lists, setExpanded(folded, "tasks", "a/review", true))).toEqual(
    visibleTaskRows(lists, all),
  );
});
test("collapsed lists leave their headings reachable and skip everything beneath them", () => {
  const closed = emptyExpansion();
  expect(visibleTaskRows(lists, closed).map((row) => row.path)).toEqual([
    "tasks/a/a.md",
    "tasks/b/b.md",
    "tasks/c/c.md",
  ]);
  expect(adjacentTaskRow(lists, closed, ctx("tasks/a/review/extra.md"), undefined, 1)?.path).toBe(
    "tasks/b/b.md",
  );
  expect(
    adjacentTaskRow(
      lists,
      setExpanded(all, "files", "a", false),
      ctx("tasks/a/write/write.md"),
      undefined,
      1,
    )?.path,
  ).toBe("tasks/b/b.md");
});
