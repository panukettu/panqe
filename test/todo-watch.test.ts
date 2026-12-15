import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { watchTodos } from "../src/bun/todo-watch";

describe("todo watcher", () => {
  let root: string;
  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), "panqe-watch-"));
  });
  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  const next = (batches: string[][], count: number) =>
    (async () => {
      for (let i = 0; i < 300 && batches.length < count; i++) await Bun.sleep(10);
      expect(batches.length).toBeGreaterThanOrEqual(count);
      return batches[count - 1]!;
    })();

  test("reports todo changes in one batch, also in a todos folder made later; ignores others", async () => {
    const batches: string[][] = [];
    const watcher = watchTodos(root, (rels) => batches.push(rels), 50);
    try {
      await Bun.sleep(50);
      await writeFile(join(root, "notes.md"), "x");
      await mkdir(join(root, "todos/sprint"), { recursive: true });
      await writeFile(join(root, "todos/sprint/sprint.md"), "- [x] a\n");
      const first = await next(batches, 1);
      expect(first).toContain("todos/sprint/sprint.md");
      expect(first.every((rel) => rel === "todos" || rel.startsWith("todos/"))).toBe(true);
      await writeFile(join(root, "todos/sprint/sprint.md"), "- [ ] a\n");
      expect(await next(batches, 2)).toContain("todos/sprint/sprint.md");
    } finally {
      watcher.stop();
    }
  });

  test("a missing workspace is no error", () => {
    expect(() => watchTodos(join(root, "missing"), () => {}).stop()).not.toThrow();
  });
});
