import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createR2 } from "../src/bun/r2";
import {
  addLocalSubtask,
  createLocalTaskFile,
  createLocalTaskList,
  createLocalTask,
  deleteLocalTaskPath,
  listLocalTasks,
  renameLocalTaskList,
  renameLocalTask,
  toggleLocalTaskDone,
  toggleLocalSubtask,
} from "../src/bun/store";
import {
  addSubtaskInMarkdown,
  addTaskCheckboxInMarkdown,
  isValidRelativePath,
  parseTaskSubtasks,
  parseTaskChecklist,
  parseTaskContext,
  parseTaskTree,
  removeTaskCheckboxInMarkdown,
  renameTaskCheckboxInMarkdown,
  taskEdit,
  toggleSubtaskLineInMarkdown,
  toggleTaskCheckboxInMarkdown,
} from "../src/shared/tasks";

let home: string;
beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), "panqe-tasks-test-"));
});
afterEach(async () => {
  await rm(home, { recursive: true, force: true });
});

describe("live task sidebar updates", () => {
  const list = { listName: "week", relPath: "tasks/week/week.md" };
  const task = { ...list, taskName: "work", relPath: "tasks/week/work/work.md" };
  const lists = parseTaskTree([list.relPath, task.relPath]);

  test("secondary and non-Markdown files skip both text capture and React updates", () => {
    const unexpectedRead = (): string => {
      throw new Error("Secondary files should not be read");
    };
    expect(
      taskEdit({ ...list, relPath: "tasks/week/notes.md" }, unexpectedRead, lists),
    ).toBeUndefined();
    for (const name of ["script.ts", "other.md"]) {
      expect(
        taskEdit({ ...task, relPath: "tasks/week/work/" + name }, unexpectedRead, lists),
      ).toBeUndefined();
    }
  });

  test("uses the resolved primary note when the usual task file is missing", () => {
    const relPath = "tasks/week/work/notes.md";
    const fallback = parseTaskTree([list.relPath, relPath]);
    const edit = taskEdit({ ...task, relPath }, () => "- [x] first", fallback);
    expect(edit?.(fallback)[0]?.tasks[0]?.subtasks[0]?.done).toBe(true);
  });

  test("prose edits preserve state and list edits still update completion", () => {
    expect(taskEdit(list, () => "Notes\n- [ ] work", lists)!(lists)).toBe(lists);
    const toggled = taskEdit(list, () => "- [x] WORK", lists)!(lists);
    expect(toggled[0]!.tasks[0]!.done).toBe(true);
    expect(lists[0]!.tasks[0]!.done).toBe(false);
    expect(taskEdit(list, () => "", toggled)!(toggled)).toEqual(lists);
  });

  test("subtasks only change for the primary note and keep accurate line numbers", () => {
    const source = "- [ ] first\n- [x] second";
    const updated = taskEdit(task, () => source, lists)!(lists);
    expect(taskEdit(task, () => source + "\nnotes", updated)!(updated)).toBe(updated);
    const shifted = taskEdit(task, () => "\n" + source, updated)!(updated);
    expect(shifted[0]!.tasks[0]!.subtasks[1]).toMatchObject({
      line: 3,
      text: "second",
      done: true,
    });
    expect(taskEdit(task, () => "", updated)!(updated)).toEqual(lists);
  });
});

describe("task tree & path helpers", () => {
  test("parseTaskTree builds nested task lists, tasks, done states, and sibling files with primary .md pinned first", () => {
    const paths = [
      "tasks/sprint-a-tasks/sprint-a-doc.txt",
      "tasks/sprint-a-tasks/sprint-a-tasks.md",
      "tasks/sprint-a-tasks/do-task-b/do-task-b-instructions.json",
      "tasks/sprint-a-tasks/do-task-b/do-task-b.md",
      "tasks/sprint-a-tasks/do-task-a/do-task-a.md",
      "tasks/my-personal-tasks/calculate-cost.ts",
      "tasks/my-personal-tasks/my-personal-tasks.md",
      "tasks/my-personal-tasks/pay-bills/pay-bills.md",
      "scratch.md",
    ];
    const doneByList = new Map([["sprint-a-tasks", new Map([["do-task-a", true]])]]);

    const lists = parseTaskTree(paths, [], [], doneByList);
    expect(lists).toEqual([
      {
        name: "my-personal-tasks",
        mainFile: "tasks/my-personal-tasks/my-personal-tasks.md",
        files: [
          "tasks/my-personal-tasks/my-personal-tasks.md",
          "tasks/my-personal-tasks/calculate-cost.ts",
        ],
        tasks: [
          {
            name: "pay-bills",
            done: false,
            mainFile: "tasks/my-personal-tasks/pay-bills/pay-bills.md",
            files: ["tasks/my-personal-tasks/pay-bills/pay-bills.md"],
            subtasks: [],
          },
        ],
      },
      {
        name: "sprint-a-tasks",
        mainFile: "tasks/sprint-a-tasks/sprint-a-tasks.md",
        files: ["tasks/sprint-a-tasks/sprint-a-tasks.md", "tasks/sprint-a-tasks/sprint-a-doc.txt"],
        tasks: [
          {
            name: "do-task-a",
            done: true,
            mainFile: "tasks/sprint-a-tasks/do-task-a/do-task-a.md",
            files: ["tasks/sprint-a-tasks/do-task-a/do-task-a.md"],
            subtasks: [],
          },
          {
            name: "do-task-b",
            done: false,
            mainFile: "tasks/sprint-a-tasks/do-task-b/do-task-b.md",
            files: [
              "tasks/sprint-a-tasks/do-task-b/do-task-b.md",
              "tasks/sprint-a-tasks/do-task-b/do-task-b-instructions.json",
            ],
            subtasks: [],
          },
        ],
      },
    ]);
  });

  test("parseTaskChecklist and markdown checkbox mutations stay clean and preserve notes", () => {
    const initial = "# sprint-a\n\nSome context.\n\n- [ ] do-task-a\n- [x] `do-task-b` — notes\n";
    const parsed = parseTaskChecklist(initial);
    expect(parsed.get("do-task-a")).toBe(false);
    expect(parsed.get("do-task-b")).toBe(true);

    const toggled = toggleTaskCheckboxInMarkdown(initial, "do-task-a");
    expect(toggled.done).toBe(true);
    expect(toggled.content).toContain("- [x] do-task-a");
    expect(toggled.content).toContain("Some context.");

    const added = addTaskCheckboxInMarkdown(toggled.content, "do-task-c");
    expect(added).toContain("- [ ] do-task-c");

    const renamed = renameTaskCheckboxInMarkdown(added, "do-task-a", "ship-a");
    expect(renamed).toContain("- [x] ship-a");
    expect(renamed).not.toContain("do-task-a");

    const removed = removeTaskCheckboxInMarkdown(renamed, "do-task-c");
    expect(removed).not.toContain("do-task-c");

    // Case-insensitive lookup and $-safe rename in checklist markdown.
    const ciTree = parseTaskTree(
      ["tasks/s/s.md", "tasks/s/Task-A/Task-A.md"],
      ["s"],
      [{ list: "s", task: "Task-A" }],
      new Map([["s", parseTaskChecklist("- [x] task-a\n")]]),
    );
    expect(ciTree[0]?.tasks[0]?.done).toBe(true);
    expect(renameTaskCheckboxInMarkdown("- [x] task-a\n", "Task-A", "pay-$50-$&")).toBe(
      "- [x] pay-$50-$&\n",
    );
  });

  test("parseTaskContext detects active list and task for both local and cloud paths", () => {
    expect(
      parseTaskContext("/u/.panqe/tasks/sprint-a-tasks/sprint-a-tasks.md", "/u/.panqe"),
    ).toEqual({
      listName: "sprint-a-tasks",
      relPath: "tasks/sprint-a-tasks/sprint-a-tasks.md",
    });

    expect(
      parseTaskContext(
        "/cloud/r2/.panqe/tasks/sprint-a-tasks/do-task-b/do-task-b-instructions.json",
        "/cloud/r2/.panqe",
      ),
    ).toEqual({
      listName: "sprint-a-tasks",
      taskName: "do-task-b",
      relPath: "tasks/sprint-a-tasks/do-task-b/do-task-b-instructions.json",
    });

    expect(parseTaskContext("/u/.panqe/scratch.md", "/u/.panqe")).toBeUndefined();
    expect(isValidRelativePath("tasks/a/b/c.json")).toBe(true);
    expect(isValidRelativePath("tasks/../secret.txt")).toBe(false);
    expect(isValidRelativePath("/etc/passwd")).toBe(false);
  });
});

describe("local task CRUD", () => {
  test("creates, lists, toggles done in <list>.md, renames, and deletes lists, tasks, and sibling files", async () => {
    const dir = join(home, "ws");
    const listRel = await createLocalTaskList(dir, home, "sprint-a-tasks");
    expect(listRel).toBe("tasks/sprint-a-tasks/sprint-a-tasks.md");

    await createLocalTaskFile(dir, home, "sprint-a-tasks", "sprint-a-doc.txt");
    const taskARel = await createLocalTask(dir, home, "sprint-a-tasks", "do-task-a");
    expect(taskARel).toBe("tasks/sprint-a-tasks/do-task-a/do-task-a.md");
    await createLocalTask(dir, home, "sprint-a-tasks", "do-task-b");
    await createLocalTaskFile(
      dir,
      home,
      "sprint-a-tasks",
      "do-task-b-instructions.json",
      "do-task-b",
    );

    // Checkboxes were synced into sprint-a-tasks.md.
    const listMd = await Bun.file(join(dir, listRel)).text();
    expect(listMd).toContain("- [ ] do-task-a");
    expect(listMd).toContain("- [ ] do-task-b");

    // Toggle do-task-a done and verify listLocalTasks reflects it.
    const toggled = await toggleLocalTaskDone(dir, home, "sprint-a-tasks", "do-task-a");
    expect(toggled.done).toBe(true);
    expect(toggled.content).toContain("- [x] do-task-a");

    // Concurrent local toggles serialize cleanly without dropping either update.
    await Promise.all([
      toggleLocalTaskDone(dir, home, "sprint-a-tasks", "do-task-a", false),
      toggleLocalTaskDone(dir, home, "sprint-a-tasks", "do-task-b", true),
    ]);
    const afterConcurrent = await listLocalTasks(dir, home);
    expect(afterConcurrent[0]?.tasks.map((t) => [t.name, t.done])).toEqual([
      ["do-task-a", false],
      ["do-task-b", true],
    ]);
    // Restore do-task-a done for subsequent assertions.
    await toggleLocalTaskDone(dir, home, "sprint-a-tasks", "do-task-a", true);
    await toggleLocalTaskDone(dir, home, "sprint-a-tasks", "do-task-b", false);

    // Duplicate creation fails cleanly.
    await expect(createLocalTaskList(dir, home, "sprint-a-tasks")).rejects.toThrow(
      "already exists",
    );
    await expect(createLocalTask(dir, home, "sprint-a-tasks", "do-task-a")).rejects.toThrow(
      "already exists",
    );

    const listed = await listLocalTasks(dir, home);
    expect(listed).toHaveLength(1);
    expect(listed[0]!.tasks.map((t) => [t.name, t.done])).toEqual([
      ["do-task-a", true],
      ["do-task-b", false],
    ]);
    expect(listed[0]!.tasks[1]!.files).toEqual([
      "tasks/sprint-a-tasks/do-task-b/do-task-b.md",
      "tasks/sprint-a-tasks/do-task-b/do-task-b-instructions.json",
    ]);

    // Rename task and list (preserving done state in <list>.md).
    const renamedTaskMain = await renameLocalTask(
      dir,
      home,
      "sprint-a-tasks",
      "do-task-a",
      "ship-a",
    );
    expect(renamedTaskMain).toBe("tasks/sprint-a-tasks/ship-a/ship-a.md");

    const renamedListMain = await renameLocalTaskList(dir, home, "sprint-a-tasks", "sprint-b");
    expect(renamedListMain).toBe("tasks/sprint-b/sprint-b.md");

    const afterRename = await listLocalTasks(dir, home);
    expect(afterRename[0]!.name).toBe("sprint-b");
    expect(afterRename[0]!.files).toEqual([
      "tasks/sprint-b/sprint-b.md",
      "tasks/sprint-b/sprint-a-doc.txt",
    ]);
    expect(afterRename[0]!.tasks.map((t) => [t.name, t.done])).toEqual([
      ["do-task-b", false],
      ["ship-a", true],
    ]);

    // Delete sibling file, task (removes checkbox from sprint-b.md), and refuse deleting outside tasks/.
    await deleteLocalTaskPath(
      dir,
      home,
      "tasks/sprint-b/do-task-b/do-task-b-instructions.json",
      false,
    );
    await deleteLocalTaskPath(dir, home, "tasks/sprint-b/ship-a", true);
    expect(await Bun.file(join(dir, renamedListMain)).text()).not.toContain("ship-a");
    await expect(deleteLocalTaskPath(dir, home, "scratch.md", false)).rejects.toThrow(
      "Refusing to delete outside tasks/",
    );

    const afterDeletes = await listLocalTasks(dir, home);
    expect(afterDeletes[0]!.tasks).toEqual([
      {
        name: "do-task-b",
        done: false,
        mainFile: "tasks/sprint-b/do-task-b/do-task-b.md",
        files: ["tasks/sprint-b/do-task-b/do-task-b.md"],
        subtasks: [],
      },
    ]);

    await deleteLocalTaskPath(dir, home, "tasks/sprint-b", true);
    expect(await listLocalTasks(dir, home)).toEqual([]);
  });

  test("parses, toggles, and adds sub-tasks inside <task>.md while ignoring fenced code blocks", async () => {
    const sample = [
      "# PROJ-123",
      "",
      "- [x] reproduce bug",
      "  - [ ] capture stack trace",
      "1. [X] draft fix",
      "```md",
      "- [ ] ignored inside code fence",
      "```",
      "- [ ] ship release",
      "",
    ].join("\n");

    expect(parseTaskSubtasks(sample)).toEqual([
      { line: 3, text: "reproduce bug", done: true, indent: 0 },
      { line: 4, text: "capture stack trace", done: false, indent: 1 },
      { line: 5, text: "draft fix", done: true, indent: 0 },
      { line: 9, text: "ship release", done: false, indent: 0 },
    ]);

    const toggled = toggleSubtaskLineInMarkdown(sample, 4);
    expect(toggled?.done).toBe(true);
    expect(toggled?.content).toContain("  - [x] capture stack trace");
    // Non-checkbox lines return undefined cleanly.
    expect(toggleSubtaskLineInMarkdown(sample, 1)).toBeUndefined();

    const added = addSubtaskInMarkdown(toggled!.content, "update docs");
    expect(added.line).toBe(10);
    expect(added.content).toContain("- [ ] ship release\n- [ ] update docs\n");

    // End-to-end local filesystem sub-task round-trip + serialization.
    const dir = join(home, "ws-sub");
    await createLocalTaskList(dir, home, "2026-12-06");
    const taskRel = await createLocalTask(dir, home, "2026-12-06", "PROJ-123");

    const a1 = await addLocalSubtask(dir, home, taskRel, "reproduce bug");
    const a2 = await addLocalSubtask(dir, home, taskRel, "write tests");
    expect(a1.subtasks).toHaveLength(1);
    expect(a2.subtasks).toEqual([
      { line: 3, text: "reproduce bug", done: false, indent: 0 },
      { line: 4, text: "write tests", done: false, indent: 0 },
    ]);

    await Promise.all([
      toggleLocalSubtask(dir, home, taskRel, 3, true),
      toggleLocalSubtask(dir, home, taskRel, 4, true),
    ]);

    const listed = await listLocalTasks(dir, home);
    expect(listed[0]?.tasks[0]?.subtasks).toEqual([
      { line: 3, text: "reproduce bug", done: true, indent: 0 },
      { line: 4, text: "write tests", done: true, indent: 0 },
    ]);

    await expect(toggleLocalSubtask(dir, home, "scratch.md", 1)).rejects.toThrow(
      "Refusing to edit outside tasks/",
    );
    await expect(addLocalSubtask(dir, home, "scratch.md", "nope")).rejects.toThrow(
      "Refusing to edit outside tasks/",
    );
    await expect(
      addLocalSubtask(dir, home, "tasks/2026-12-06/PROJ-123/payload.json", "nope"),
    ).rejects.toThrow("only supported in Markdown files");
  });

  test("sub-task helpers handle inline triple-backticks, indented fences, trailing spaces, newlines, and unclosed fences", () => {
    const tricky = [
      "```inline``` helper",
      "- [ ] first  ",
      "    ```md",
      "    - [ ] inside indented fence",
      "    ```",
      "- [ ] after fence",
      "",
    ].join("\n");

    expect(parseTaskSubtasks(tricky)).toEqual([
      { line: 2, text: "first", done: false, indent: 0 },
      { line: 6, text: "after fence", done: false, indent: 0 },
    ]);

    // Toggling preserves Markdown two-space hard break and rejects fenced lines.
    const toggled = toggleSubtaskLineInMarkdown(tricky, 2);
    expect(toggled?.content.split("\n")[1]).toBe("- [x] first  ");
    expect(toggleSubtaskLineInMarkdown(tricky, 4)).toBeUndefined();

    // Collapses newlines in added text and inserts outside an unclosed trailing code fence.
    const unclosed = "# Notes\n\n```ts\nconst x = 1;\n";
    const added = addSubtaskInMarkdown(unclosed, "line1\nline2");
    expect(parseTaskSubtasks(added.content)).toEqual([
      { line: 3, text: "line1 line2", done: false, indent: 0 },
    ]);
  });
});

describe("R2 task tree operations", () => {
  test("listTree, renamePrefix, and deletePath manage nested tasks prefixes", async () => {
    const objects = new Map<string, string>([
      ["panqe/tasks/sprint-a/sprint-a.md", "# sprint-a\n"],
      ["panqe/tasks/sprint-a/do-task-a/do-task-a.md", "# task a\n"],
    ]);

    const r2 = createR2(
      {
        accountId: "acc",
        bucket: "bkt",
        accessKeyId: "ak",
        secretAccessKey: "sk",
      },
      async (input, init) => {
        const url = new URL(input);
        const method = init?.method ?? "GET";
        const path = url.pathname.replace(/^\/bkt\/?/, "");
        if (method === "GET" && url.searchParams.get("list-type") === "2") {
          const prefix = url.searchParams.get("prefix") ?? "";
          const contents = [...objects.keys()]
            .filter((k) => k.startsWith(prefix))
            .map((k) => `<Contents><Key>${k}</Key></Contents>`)
            .join("");
          return new Response(
            `<ListBucketResult><IsTruncated>false</IsTruncated>${contents}</ListBucketResult>`,
            { status: 200 },
          );
        }
        if (method === "GET") {
          const val = objects.get(path);
          return val !== undefined
            ? new Response(val, { status: 200 })
            : new Response("", { status: 404 });
        }
        if (method === "PUT") {
          objects.set(path, String(init?.body ?? ""));
          return new Response(null, { status: 200 });
        }
        if (method === "DELETE") {
          objects.delete(path);
          return new Response(null, { status: 204 });
        }
        return new Response(null, { status: 405 });
      },
    );

    expect((await r2.listTree?.("panqe", "tasks"))?.sort()).toEqual([
      "tasks/sprint-a/do-task-a/do-task-a.md",
      "tasks/sprint-a/sprint-a.md",
    ]);

    await r2.renamePrefix?.("panqe", "tasks/sprint-a", "tasks/sprint-b", {
      oldName: "sprint-a.md",
      newName: "sprint-b.md",
    });
    expect([...objects.keys()].sort()).toEqual([
      "panqe/tasks/sprint-b/do-task-a/do-task-a.md",
      "panqe/tasks/sprint-b/sprint-b.md",
    ]);

    await r2.deletePath?.("panqe", "tasks/sprint-b", true);
    expect([...objects.keys()]).toEqual([]);
  });
});
