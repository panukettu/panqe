import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  createLocalTodoFile,
  createLocalTodoList,
  createLocalTodoTask,
  listLocalDir,
  makeLocalDir,
  readLocalTree,
  removeLocalPath,
  writeLocalFiles,
} from "../src/bun/store";

describe("local todo tree copy", () => {
  let src: string;
  let dst: string;
  beforeEach(async () => {
    src = await mkdtemp(join(tmpdir(), "panqe-move-src-"));
    dst = await mkdtemp(join(tmpdir(), "panqe-move-dst-"));
  });
  afterEach(async () => {
    await rm(src, { recursive: true, force: true });
    await rm(dst, { recursive: true, force: true });
  });

  test("reads every file of a list and writes it into another workspace", async () => {
    await createLocalTodoList(src, "/home", "sprint");
    await createLocalTodoTask(src, "/home", "sprint", "task-a");
    await createLocalTodoFile(src, "/home", "sprint", "notes.json", "task-a");
    await createLocalTodoList(src, "/home", "sprint-2");
    await Bun.write(join(src, "todos/sprint/.DS_Store"), "x");

    const files = await readLocalTree(src, "/home", "todos/sprint");
    expect([...files.keys()].sort()).toEqual([
      "todos/sprint/sprint.md",
      "todos/sprint/task-a/notes.json",
      "todos/sprint/task-a/task-a.md",
    ]);
    expect(files.get("todos/sprint/sprint.md")).toContain("- [ ] task-a");

    await writeLocalFiles(dst, "/home", files);
    expect(await readLocalTree(dst, "/home", "todos/sprint")).toEqual(files);
  });

  test("a missing folder reads as empty", async () => {
    expect((await readLocalTree(src, "/home", "todos/nope")).size).toBe(0);
  });

  test("refuses paths outside the workspace", async () => {
    await expect(writeLocalFiles(dst, "/home", new Map([["../escape.md", "x"]]))).rejects.toThrow();
  });
});

describe("local workspace folders", () => {
  let ws: string;
  beforeEach(async () => {
    ws = await mkdtemp(join(tmpdir(), "panqe-ws-"));
  });
  afterEach(async () => {
    await rm(ws, { recursive: true, force: true });
  });

  test("ls, mkdir and rm", async () => {
    await Bun.write(join(ws, "b.md"), "b");
    await Bun.write(join(ws, "a.ts"), "a");
    await Bun.write(join(ws, ".hidden"), "h");
    await makeLocalDir(ws, "/home", "notes/deep");
    await expect(makeLocalDir(ws, "/home", "notes")).rejects.toThrow("already exists");
    expect(await listLocalDir(ws, "/home", "")).toEqual([
      { name: "notes", dir: true },
      { name: "a.ts", dir: false },
      { name: "b.md", dir: false },
    ]);
    expect(await listLocalDir(ws, "/home", "notes")).toEqual([{ name: "deep", dir: true }]);

    await removeLocalPath(ws, "/home", "a.ts", false);
    await expect(removeLocalPath(ws, "/home", "a.ts", false)).rejects.toThrow("doesn't exist");
    await expect(removeLocalPath(ws, "/home", "notes", false)).rejects.toThrow("rm -r");
    await removeLocalPath(ws, "/home", "notes", true);
    await expect(removeLocalPath(ws, "/home", "../x", true)).rejects.toThrow();
    expect(await listLocalDir(ws, "/home", "")).toEqual([{ name: "b.md", dir: false }]);
  });
});
