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
} from "../src/bun/store";
import { isValidRelativePath, parseTodoContext, parseTodoTree } from "../src/shared/todos";

let home: string;
beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), "panqe-todos-test-"));
});
afterEach(async () => {
  await rm(home, { recursive: true, force: true });
});

describe("todo tree & path helpers", () => {
  test("parseTodoTree builds nested todo lists, tasks, and sibling files with primary .md pinned first", () => {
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

    const lists = parseTodoTree(paths);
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
            mainFile: "todos/sprint-a-todos/do-task-a/do-task-a.md",
            files: ["todos/sprint-a-todos/do-task-a/do-task-a.md"],
          },
          {
            name: "do-task-b",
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
  test("creates, lists, renames, and deletes lists, tasks, and sibling files", async () => {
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

    // Duplicate creation fails cleanly.
    await expect(createLocalTodoList(dir, home, "sprint-a-todos")).rejects.toThrow(
      "already exists",
    );
    await expect(createLocalTodoTask(dir, home, "sprint-a-todos", "do-task-a")).rejects.toThrow(
      "already exists",
    );

    const listed = await listLocalTodos(dir, home);
    expect(listed).toHaveLength(1);
    expect(listed[0]!.tasks.map((t) => t.name)).toEqual(["do-task-a", "do-task-b"]);
    expect(listed[0]!.tasks[1]!.files).toEqual([
      "todos/sprint-a-todos/do-task-b/do-task-b.md",
      "todos/sprint-a-todos/do-task-b/do-task-b-instructions.json",
    ]);

    // Rename task and list (including their primary .md files).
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
    expect(afterRename[0]!.tasks.map((t) => t.name)).toEqual(["do-task-b", "ship-a"]);

    // Delete sibling file, task, and refuse deleting outside todos/.
    await deleteLocalTodoPath(
      dir,
      home,
      "todos/sprint-b/do-task-b/do-task-b-instructions.json",
      false,
    );
    await deleteLocalTodoPath(dir, home, "todos/sprint-b/ship-a", true);
    await expect(deleteLocalTodoPath(dir, home, "scratch.md", false)).rejects.toThrow(
      "Refusing to delete outside todos/",
    );

    const afterDeletes = await listLocalTodos(dir, home);
    expect(afterDeletes[0]!.tasks).toEqual([
      {
        name: "do-task-b",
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
