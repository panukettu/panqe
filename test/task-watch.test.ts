import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { watchTasks } from "../src/bun/task-watch";

describe("task watcher", () => {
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

  test("reports task changes in one batch, also in a tasks folder made later; ignores others", async () => {
    const batches: string[][] = [];
    const watcher = watchTasks(root, (rels) => batches.push(rels), 50);
    try {
      await Bun.sleep(50);
      await writeFile(join(root, "notes.md"), "x");
      await mkdir(join(root, "tasks/sprint"), { recursive: true });
      await writeFile(join(root, "tasks/sprint/sprint.md"), "- [x] a\n");
      const first = await next(batches, 1);
      expect(first).toContain("tasks/sprint/sprint.md");
      expect(first.every((rel) => rel === "tasks" || rel.startsWith("tasks/"))).toBe(true);
      await writeFile(join(root, "tasks/sprint/sprint.md"), "- [ ] a\n");
      expect(await next(batches, 2)).toContain("tasks/sprint/sprint.md");
    } finally {
      watcher.stop();
    }
  });

  test("a missing workspace is no error", () => {
    expect(() => watchTasks(join(root, "missing"), () => {}).stop()).not.toThrow();
  });
});
