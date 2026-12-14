import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  createLocalTodoFile,
  createLocalTodoList,
  createLocalTodoTask,
  readLocalTree,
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
