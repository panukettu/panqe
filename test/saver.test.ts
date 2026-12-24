import { describe, expect, test } from "bun:test";
import { createSaver } from "../src/mainview/saver";

/** A saver whose writes and dirty reports are recorded. */
const setup = (autoSave: boolean, autoSaveDelay = 5) => {
  const writes: [string, string][] = [];
  const dirty: boolean[] = [];
  const saver = createSaver({
    write: async (path, content) => void writes.push([path, content]),
    onDirty: (value) => dirty.push(value),
    onError: (message) => {
      throw new Error(message);
    },
  });
  saver.configure({ autoSave, autoSaveDelay });
  return { saver, writes, dirty };
};

const later = () => Bun.sleep(25);

describe("autosave on", () => {
  test("opening a CRLF sketch in the LF editor leaves the original file untouched", async () => {
    const { saver, writes, dirty } = setup(true);
    const path = "/a.sketch.svg";
    const disk = "<svg>\r\n</svg>\r\n";
    saver.show(path, disk);
    saver.track(path, { text: () => disk.replaceAll("\r\n", "\n"), version: () => 1 });
    await saver.autoSaveNow();
    expect(dirty).toEqual([false]);
    expect(writes).toEqual([]);
    expect(saver.isSaved(path, disk)).toBe(true);
  });

  test("writes the last change once, autoSaveDelay ms after it", async () => {
    const { saver, writes, dirty } = setup(true);
    saver.show("/a.md", "");
    saver.change("/a.md", "x");
    saver.change("/a.md", "xy");
    expect(writes).toEqual([]);
    await later();
    expect(writes).toEqual([["/a.md", "xy"]]);
    expect(dirty).toEqual([false, true, false]);
  });
  test("switching away saves right away", async () => {
    const { saver, writes } = setup(true, 10_000);
    saver.show("/a.md", "");
    saver.change("/a.md", "x");
    await saver.autoSaveNow();
    expect(writes).toEqual([["/a.md", "x"]]);
  });
});

describe("autosave off", () => {
  test("clearing sketch source saves a blank SVG and recognizes its disk notification", async () => {
    const { saver, writes } = setup(false);
    const path = "/ideas.sketch.svg";
    saver.show(path, "<svg/>");
    let version = 1;
    const source = { text: () => (version === 1 ? "<svg/>" : ""), version: () => version };
    saver.track(path, source);
    version++;
    saver.change(path, source);
    await saver.save(true);
    const saved = writes[0][1];
    expect(saved).toContain("<svg ");
    expect(saver.isSaved(path, saved)).toBe(true);
    expect(saver.isDirty(path)).toBe(false);
  });

  test("nothing is written until save(), not even when switching away", async () => {
    const { saver, writes, dirty } = setup(false);
    saver.show("/a.md", "");
    saver.change("/a.md", "x");
    await saver.autoSaveNow();
    await later();
    expect(writes).toEqual([]);
    expect(saver.isDirty("/a.md")).toBe(true);
    await saver.save();
    expect(writes).toEqual([["/a.md", "x"]]);
    expect(dirty).toEqual([false, true, false]);
  });
  test("unsaved text survives showing another file and coming back", () => {
    const { saver, dirty } = setup(false);
    saver.show("/a.md", "disk");
    saver.change("/a.md", "edited");
    expect(saver.show("/settings.json", "{}")).toBe("{}");
    expect(saver.show("/a.md", "disk")).toBe("edited");
    // Each show reports the shown file's own state.
    expect(dirty).toEqual([false, true, false, true]);
  });
  test("undoing back to the saved text is clean again", () => {
    const { saver, dirty } = setup(false);
    saver.show("/a.md", "disk");
    saver.change("/a.md", "diskx");
    saver.change("/a.md", "disk");
    expect(saver.isDirty("/a.md")).toBe(false);
    expect(dirty).toEqual([false, true, false]);
  });
  test("turning autosave back on saves pending edits", async () => {
    const { saver, writes } = setup(false);
    saver.show("/a.md", "");
    saver.change("/a.md", "x");
    saver.configure({ autoSave: true, autoSaveDelay: 5 });
    await later();
    expect(writes).toEqual([["/a.md", "x"]]);
  });
});

describe("save backpressure and retained documents", () => {
  test("coalesces pending autosaves, preserves manual ordering, and flushes the latest edit", async () => {
    const gate = Promise.withResolvers<void>();
    const writes: [string, boolean][] = [];
    const saver = createSaver({
      write: async (_path, content, manual) => {
        writes.push([content, manual]);
        if (writes.length === 1) await gate.promise;
      },
      onDirty: () => {},
      onError: () => {},
    });
    saver.configure({ autoSave: false, autoSaveDelay: 1 });
    saver.show("/a", "");
    saver.change("/a", "first");
    void saver.save();
    await Promise.resolve();
    for (let i = 0; i < 100; i++) {
      saver.change("/a", `auto ${i}`);
      void saver.save();
    }
    saver.change("/a", "manual");
    void saver.save(true);
    for (let i = 0; i < 100; i++) {
      saver.change("/a", `later ${i}`);
      void saver.save();
    }
    gate.resolve();
    await saver.flush();
    expect(writes).toEqual([
      ["first", false],
      ["auto 99", false],
      ["manual", true],
      ["later 99", false],
    ]);
    expect(saver.isDirty("/a")).toBe(false);
  });

  test("edits and undo inspect versions without serializing the document", async () => {
    const { saver, writes } = setup(false);
    let content = "original",
      version = 1,
      reads = 0;
    const source = {
      text: () => {
        reads++;
        return content;
      },
      version: () => version,
    };
    saver.show("/a", content);
    saver.track("/a", source);
    reads = 0;
    content = "changed";
    version = 2;
    saver.change("/a", source);
    expect(saver.isDirty("/a")).toBe(true);
    content = "original";
    version = 1;
    saver.change("/a", source);
    expect(saver.isDirty("/a")).toBe(false);
    expect(reads).toBe(0);
    content = "save me";
    version = 3;
    saver.change("/a", source);
    await saver.save(true);
    expect(writes).toEqual([["/a", "save me"]]);
  });

  test("evicts old clean paths but retains dirty and in-flight documents", async () => {
    const gate = Promise.withResolvers<void>();
    const saver = createSaver({ write: () => gate.promise, onDirty: () => {}, onError: () => {} });
    saver.configure({ autoSave: false, autoSaveDelay: 1 });
    saver.show("/dirty", "");
    saver.change("/dirty", "mine");
    void saver.save();
    saver.show("/clean", "disk");
    saver.show("/current", "");
    expect(saver.retain(["/current"])).toEqual(["/dirty", "/current"]);
    gate.resolve();
    await saver.flush();
    expect(saver.retain(["/current"])).toEqual(["/current"]);
  });

  test("saveAll saves hidden documents and fails closed on errors or cloud conflicts", async () => {
    const writes: string[] = [];
    let refuse = true;
    const saver = createSaver({
      write: async (path) => {
        writes.push(path);
        if (path === "/cloud" && refuse) return false;
      },
      onDirty: () => {},
      onError: () => {},
    });
    saver.configure({ autoSave: false, autoSaveDelay: 1 });
    for (const path of ["/local", "/cloud"]) {
      saver.show(path, "");
      saver.change(path, "changed");
    }
    saver.show("/settings", "{}");
    expect(await saver.saveAll()).toBe(false);
    expect(saver.dirtyPaths()).toEqual(["/cloud"]);
    refuse = false;
    expect(await saver.saveAll()).toBe(true);
    expect(writes).toEqual(["/local", "/cloud", "/cloud"]);
  });

  test("undo during an active write still queues the restored text", async () => {
    const gate = Promise.withResolvers<void>();
    const writes: string[] = [];
    const saver = createSaver({
      write: async (_path, content) => {
        writes.push(content);
        if (writes.length === 1) await gate.promise;
      },
      onDirty: () => {},
      onError: () => {},
    });
    saver.configure({ autoSave: false, autoSaveDelay: 1 });
    saver.show("/a", "original");
    saver.change("/a", "edited");
    void saver.save();
    await Promise.resolve();
    saver.change("/a", "original");
    void saver.save();
    gate.resolve();
    await saver.flush();
    expect(writes).toEqual(["edited", "original"]);
    expect(saver.isDirty("/a")).toBe(false);
  });
});

test("autosave catches an undo made while the previous version is being written", async () => {
  const gate = Promise.withResolvers<void>();
  const writes: string[] = [];
  const saver = createSaver({
    write: async (_path, content) => {
      writes.push(content);
      if (writes.length === 1) await gate.promise;
    },
    onDirty: () => {},
    onError: () => {},
  });
  saver.configure({ autoSave: true, autoSaveDelay: 1 });
  saver.show("/a", "original");
  saver.change("/a", "edited");
  await Bun.sleep(10);
  saver.change("/a", "original");
  gate.resolve();
  await Bun.sleep(20);
  await saver.flush();
  expect(writes).toEqual(["edited", "original"]);
  expect(saver.isDirty("/a")).toBe(false);
  saver.dispose();
});

test("switching away and back preserves the saved undo version of a dirty model", () => {
  const { saver } = setup(false);
  let content = "saved",
    version = 1;
  const source = { text: () => content, version: () => version };
  saver.show("/a", "saved");
  saver.track("/a", source);
  content = "edited";
  version = 2;
  saver.change("/a", source);
  saver.show("/settings", "{}");
  expect(saver.show("/a", "saved")).toBe("edited");
  saver.track("/a", source);
  content = "saved";
  version = 1;
  saver.change("/a", source);
  expect(saver.isDirty("/a")).toBe(false);
});

test("rename preserves dirty state, saved content baseline, and future saves target the new path", async () => {
  const { saver, writes } = setup(false);
  let content = "saved",
    version = 1;
  const source = { text: () => content, version: () => version };
  saver.show("/dir/a.md", "saved");
  saver.track("/dir/a.md", source);
  content = "unsaved edits";
  version = 2;
  saver.change("/dir/a.md", source);
  expect(saver.isDirty("/dir/a.md")).toBe(true);

  saver.rename("/dir/a.md", "/dir/b.mdx", "saved");
  expect(saver.isDirty("/dir/a.md")).toBe(false);
  expect(saver.isDirty("/dir/b.mdx")).toBe(true);
  expect(saver.dirtyPaths()).toEqual(["/dir/b.mdx"]);

  await saver.save(true);
  expect(writes).toEqual([["/dir/b.mdx", "unsaved edits"]]);
  expect(saver.isDirty("/dir/b.mdx")).toBe(false);
});

test("forget drops dirty deleted documents and savePath flushes only the target file", async () => {
  const { saver, writes } = setup(false);
  saver.show("/ws/scratch.md", "scratch");
  saver.change("/ws/scratch.md", "scratch edited");
  saver.show("/ws/tasks/sprint/sprint.md", "- [ ] a\n");
  saver.change("/ws/tasks/sprint/sprint.md", "- [ ] a\nnotes\n");
  saver.show("/ws/tasks/sprint/task-a/task-a.md", "# a\n");
  saver.change("/ws/tasks/sprint/task-a/task-a.md", "# a dirty\n");

  // Flushing only sprint.md leaves scratch.md and task-a.md untouched.
  expect(await saver.savePath("/ws/tasks/sprint/sprint.md", false)).toBe(true);
  expect(writes).toEqual([["/ws/tasks/sprint/sprint.md", "- [ ] a\nnotes\n"]]);
  expect(saver.isDirty("/ws/scratch.md")).toBe(true);
  expect(saver.isDirty("/ws/tasks/sprint/task-a/task-a.md")).toBe(true);

  // Deleting task-a forgets its dirty entry so saveAll never attempts to write a deleted path.
  saver.forget((p) => p === "/ws/tasks/sprint/task-a" || p.startsWith("/ws/tasks/sprint/task-a/"));
  expect(saver.dirtyPaths()).toEqual(["/ws/scratch.md"]);
  expect(await saver.saveAll()).toBe(true);
  expect(writes).toEqual([
    ["/ws/tasks/sprint/sprint.md", "- [ ] a\nnotes\n"],
    ["/ws/scratch.md", "scratch edited"],
  ]);
});
