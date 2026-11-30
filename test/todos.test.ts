import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createR2 } from "../src/bun/r2";
import {
  createLocalTodoFile,
  createLocalTodoList,
  createLocalTodoTask,
  deleteLocalTodoPath,
  listLocalTodos,
  renameLocalTodoList,
  renameLocalTodoTask,
  toggleLocalTodoDone,
} from "../src/bun/store";
import {
  addTodoCheckboxInMarkdown,
  isValidRelativePath,
  parseTodoChecklist,
  parseTodoContext,
  parseTodoTree,
  removeTodoCheckboxInMarkdown,
  renameTodoCheckboxInMarkdown,
  toggleTodoCheckboxInMarkdown,
} from "../src/shared/todos";

let home: string;
beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), "panqe-todos-test-"));
});
afterEach(async () => {
  await rm(home, { recursive: true, force: true });
});

describe("todo tree & path helpers", () => {
  test("parseTodoTree builds nested todo lists, tasks, done states, and sibling files with primary .md pinned first", () => {
    const paths = [
      "todos/sprint-a-todos/sprint-a-doc.txt",
      "todos/sprint-a-todos/sprint-a-todos.md",
      "todos/sprint-a-todos/do-task-b/do-task-b-instructions.json",
      "todos/sprint-a-todos/do-task-b/do-task-b.md",
      "todos/sprint-a-todos/do-task-a/do-task-a.md",
      "todos/my-personal-todos/calculate-cost.ts",
      "todos/my-personal-todos/my-personal-todos.md",
      "todos/my-personal-todos/pay-bills/pay-bills.md",
      "scratch.md",
    ];
    const doneByList = new Map([["sprint-a-todos", new Map([["do-task-a", true]])]]);

    const lists = parseTodoTree(paths, [], [], doneByList);
    expect(lists).toEqual([
      {
        name: "my-personal-todos",
        mainFile: "todos/my-personal-todos/my-personal-todos.md",
        files: [
          "todos/my-personal-todos/my-personal-todos.md",
          "todos/my-personal-todos/calculate-cost.ts",
        ],
        tasks: [
          {
            name: "pay-bills",
            done: false,
            mainFile: "todos/my-personal-todos/pay-bills/pay-bills.md",
            files: ["todos/my-personal-todos/pay-bills/pay-bills.md"],
          },
        ],
      },
      {
        name: "sprint-a-todos",
        mainFile: "todos/sprint-a-todos/sprint-a-todos.md",
        files: ["todos/sprint-a-todos/sprint-a-todos.md", "todos/sprint-a-todos/sprint-a-doc.txt"],
        tasks: [
          {
            name: "do-task-a",
            done: true,
            mainFile: "todos/sprint-a-todos/do-task-a/do-task-a.md",
            files: ["todos/sprint-a-todos/do-task-a/do-task-a.md"],
          },
          {
            name: "do-task-b",
            done: false,
            mainFile: "todos/sprint-a-todos/do-task-b/do-task-b.md",
            files: [
              "todos/sprint-a-todos/do-task-b/do-task-b.md",
              "todos/sprint-a-todos/do-task-b/do-task-b-instructions.json",
            ],
          },
        ],
      },
    ]);
  });

  test("parseTodoChecklist and markdown checkbox mutations stay clean and preserve notes", () => {
    const initial = "# sprint-a\n\nSome context.\n\n- [ ] do-task-a\n- [x] `do-task-b` — notes\n";
    const parsed = parseTodoChecklist(initial);
    expect(parsed.get("do-task-a")).toBe(false);
    expect(parsed.get("do-task-b")).toBe(true);

    const toggled = toggleTodoCheckboxInMarkdown(initial, "do-task-a");
    expect(toggled.done).toBe(true);
    expect(toggled.content).toContain("- [x] do-task-a");
    expect(toggled.content).toContain("Some context.");

    const added = addTodoCheckboxInMarkdown(toggled.content, "do-task-c");
    expect(added).toContain("- [ ] do-task-c");

    const renamed = renameTodoCheckboxInMarkdown(added, "do-task-a", "ship-a");
    expect(renamed).toContain("- [x] ship-a");
    expect(renamed).not.toContain("do-task-a");

    const removed = removeTodoCheckboxInMarkdown(renamed, "do-task-c");
    expect(removed).not.toContain("do-task-c");

    // Case-insensitive lookup and $-safe rename in checklist markdown.
    const ciTree = parseTodoTree(
      ["todos/s/s.md", "todos/s/Task-A/Task-A.md"],
      ["s"],
      [{ list: "s", task: "Task-A" }],
      new Map([["s", parseTodoChecklist("- [x] task-a\n")]]),
    );
    expect(ciTree[0]?.tasks[0]?.done).toBe(true);
    expect(renameTodoCheckboxInMarkdown("- [x] task-a\n", "Task-A", "pay-$50-$&")).toBe(
      "- [x] pay-$50-$&\n",
    );
  });

  test("parseTodoContext detects active list and task for both local and cloud paths", () => {
    expect(
      parseTodoContext("/u/.panqe/todos/sprint-a-todos/sprint-a-todos.md", "/u/.panqe"),
    ).toEqual({
      listName: "sprint-a-todos",
      relPath: "todos/sprint-a-todos/sprint-a-todos.md",
    });

    expect(
      parseTodoContext(
        "/cloud/r2/.panqe/todos/sprint-a-todos/do-task-b/do-task-b-instructions.json",
        "/cloud/r2/.panqe",
      ),
    ).toEqual({
      listName: "sprint-a-todos",
      taskName: "do-task-b",
      relPath: "todos/sprint-a-todos/do-task-b/do-task-b-instructions.json",
    });

    expect(parseTodoContext("/u/.panqe/scratch.md", "/u/.panqe")).toBeUndefined();
    expect(isValidRelativePath("todos/a/b/c.json")).toBe(true);
    expect(isValidRelativePath("todos/../secret.txt")).toBe(false);
    expect(isValidRelativePath("/etc/passwd")).toBe(false);
  });
});

describe("local todo CRUD", () => {
  test("creates, lists, toggles done in <list>.md, renames, and deletes lists, tasks, and sibling files", async () => {
    const dir = join(home, "ws");
    const listRel = await createLocalTodoList(dir, home, "sprint-a-todos");
    expect(listRel).toBe("todos/sprint-a-todos/sprint-a-todos.md");

    await createLocalTodoFile(dir, home, "sprint-a-todos", "sprint-a-doc.txt");
    const taskARel = await createLocalTodoTask(dir, home, "sprint-a-todos", "do-task-a");
    expect(taskARel).toBe("todos/sprint-a-todos/do-task-a/do-task-a.md");
    await createLocalTodoTask(dir, home, "sprint-a-todos", "do-task-b");
    await createLocalTodoFile(
      dir,
      home,
      "sprint-a-todos",
      "do-task-b-instructions.json",
      "do-task-b",
    );

    // Checkboxes were synced into sprint-a-todos.md.
    const listMd = await Bun.file(join(dir, listRel)).text();
    expect(listMd).toContain("- [ ] do-task-a");
    expect(listMd).toContain("- [ ] do-task-b");

    // Toggle do-task-a done and verify listLocalTodos reflects it.
    const toggled = await toggleLocalTodoDone(dir, home, "sprint-a-todos", "do-task-a");
    expect(toggled.done).toBe(true);
    expect(toggled.content).toContain("- [x] do-task-a");

    // Concurrent local toggles serialize cleanly without dropping either update.
    await Promise.all([
      toggleLocalTodoDone(dir, home, "sprint-a-todos", "do-task-a", false),
      toggleLocalTodoDone(dir, home, "sprint-a-todos", "do-task-b", true),
    ]);
    const afterConcurrent = await listLocalTodos(dir, home);
    expect(afterConcurrent[0]?.tasks.map((t) => [t.name, t.done])).toEqual([
      ["do-task-a", false],
      ["do-task-b", true],
    ]);
    // Restore do-task-a done for subsequent assertions.
    await toggleLocalTodoDone(dir, home, "sprint-a-todos", "do-task-a", true);
    await toggleLocalTodoDone(dir, home, "sprint-a-todos", "do-task-b", false);

    // Duplicate creation fails cleanly.
    await expect(createLocalTodoList(dir, home, "sprint-a-todos")).rejects.toThrow(
      "already exists",
    );
    await expect(createLocalTodoTask(dir, home, "sprint-a-todos", "do-task-a")).rejects.toThrow(
      "already exists",
    );

    const listed = await listLocalTodos(dir, home);
    expect(listed).toHaveLength(1);
    expect(listed[0]!.tasks.map((t) => [t.name, t.done])).toEqual([
      ["do-task-a", true],
      ["do-task-b", false],
    ]);
    expect(listed[0]!.tasks[1]!.files).toEqual([
      "todos/sprint-a-todos/do-task-b/do-task-b.md",
      "todos/sprint-a-todos/do-task-b/do-task-b-instructions.json",
    ]);

    // Rename task and list (preserving done state in <list>.md).
    const renamedTaskMain = await renameLocalTodoTask(
      dir,
      home,
      "sprint-a-todos",
      "do-task-a",
      "ship-a",
    );
    expect(renamedTaskMain).toBe("todos/sprint-a-todos/ship-a/ship-a.md");

    const renamedListMain = await renameLocalTodoList(dir, home, "sprint-a-todos", "sprint-b");
    expect(renamedListMain).toBe("todos/sprint-b/sprint-b.md");

    const afterRename = await listLocalTodos(dir, home);
    expect(afterRename[0]!.name).toBe("sprint-b");
    expect(afterRename[0]!.files).toEqual([
      "todos/sprint-b/sprint-b.md",
      "todos/sprint-b/sprint-a-doc.txt",
    ]);
    expect(afterRename[0]!.tasks.map((t) => [t.name, t.done])).toEqual([
      ["do-task-b", false],
      ["ship-a", true],
    ]);

    // Delete sibling file, task (removes checkbox from sprint-b.md), and refuse deleting outside todos/.
    await deleteLocalTodoPath(
      dir,
      home,
      "todos/sprint-b/do-task-b/do-task-b-instructions.json",
      false,
    );
    await deleteLocalTodoPath(dir, home, "todos/sprint-b/ship-a", true);
    expect(await Bun.file(join(dir, renamedListMain)).text()).not.toContain("ship-a");
    await expect(deleteLocalTodoPath(dir, home, "scratch.md", false)).rejects.toThrow(
      "Refusing to delete outside todos/",
    );

    const afterDeletes = await listLocalTodos(dir, home);
    expect(afterDeletes[0]!.tasks).toEqual([
      {
        name: "do-task-b",
        done: false,
        mainFile: "todos/sprint-b/do-task-b/do-task-b.md",
        files: ["todos/sprint-b/do-task-b/do-task-b.md"],
      },
    ]);

    await deleteLocalTodoPath(dir, home, "todos/sprint-b", true);
    expect(await listLocalTodos(dir, home)).toEqual([]);
  });
});

describe("R2 todo tree operations", () => {
  test("listTree, renamePrefix, and deletePath manage nested todos prefixes", async () => {
    const objects = new Map<string, string>([
      ["panqe/todos/sprint-a/sprint-a.md", "# sprint-a\n"],
      ["panqe/todos/sprint-a/do-task-a/do-task-a.md", "# task a\n"],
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

    expect((await r2.listTree?.("panqe", "todos"))?.sort()).toEqual([
      "todos/sprint-a/do-task-a/do-task-a.md",
      "todos/sprint-a/sprint-a.md",
    ]);

    await r2.renamePrefix?.("panqe", "todos/sprint-a", "todos/sprint-b", {
      oldName: "sprint-a.md",
      newName: "sprint-b.md",
    });
    expect([...objects.keys()].sort()).toEqual([
      "panqe/todos/sprint-b/do-task-a/do-task-a.md",
      "panqe/todos/sprint-b/sprint-b.md",
    ]);

    await r2.deletePath?.("panqe", "todos/sprint-b", true);
    expect([...objects.keys()]).toEqual([]);
  });
});
