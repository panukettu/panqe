import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { chmod, mkdir, mkdtemp, readdir, rm, stat, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createCloudFiles } from "../src/bun/cloud";
import { listLocalTasks } from "../src/bun/store";
import {
  cloudTemplates,
  createFromTemplate,
  deleteTemplate,
  listTemplates,
  localTemplates,
  saveTemplate,
  updateTemplateList,
} from "../src/bun/task-templates";
import { createSaver } from "../src/mainview/saver";
import { addTemplateCheckbox, saveTemplateSources } from "../src/mainview/template-files";
import { cloudFolders, cloudPath } from "../src/shared/cloud";
import { initialContent } from "../src/shared/sketch-format";
import { copiedText, uncheckMarkdown } from "../src/shared/task-templates";
import type { CloudLocation, Drive } from "../src/shared/types";

test("unchecks nested and numbered boxes, but not code, prose or line endings", () => {
  const note = "- [x] a\r\n  1. [X] b [x]\r\n- [ ] c\r\n```\r\n- [x] code\r\n```\r\nsee [x]\r\n";
  expect(uncheckMarkdown(note)).toBe(
    "- [ ] a\r\n  1. [ ] b [x]\r\n- [ ] c\r\n```\r\n- [x] code\r\n```\r\nsee [x]\r\n",
  );
});

test("only the main note's own title is renamed", () => {
  expect(copiedText("a.md", "# a\n\na [x]\n", "a", "$& b")).toBe("# $& b\n\na [x]\n");
  expect(copiedText("a.md", "# about a\n", "a", "b")).toBe("# about a\n");
  expect(copiedText("other.md", "# a\n", "a", "b")).toBe("# a\n");
});

const manualSaver = (write: Parameters<typeof createSaver>[0]["write"]) => {
  const saver = createSaver({
    write,
    onDirty: () => {},
    onError: (message) => {
      throw new Error(message);
    },
  });
  saver.configure({ autoSave: false, autoSaveDelay: 1 });
  return saver;
};

const unexpected = () => {
  throw new Error("wrong list writer");
};

describe("local templates", () => {
  let dir: string;
  const at = (path: string) => join(dir, path);
  const read = (path: string) => Bun.file(at(path)).text();
  const store = () => localTemplates(dir, "/unused");
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "panqe-templates-"));
    await Bun.write(at("tasks/work/work.md"), "# work\n\n- [x] ship\n- [x] ship-2\n");
    await Bun.write(at("tasks/work/ship/ship.md"), "# ship\n\n- [x] build\n  - [x] sign\n");
    await Bun.write(at("tasks/work/ship/run.sh"), "echo '- [x] keep'\n");
    await Bun.write(at("tasks/work/ship/docs/more.md"), "- [x] nested\n");
    await Bun.write(at("tasks/work/ship/map.sketch.svg"), initialContent("map.sketch.svg"));
    await Bun.write(at("tasks/work/ship/icon.png"), new Uint8Array([0x89, 0, 0xff, 0xfe]));
    await Bun.write(at("tasks/work/ship/.env"), "SECRET=1");
    await symlink("/etc/hosts", at("tasks/work/ship/link.txt"));
    await chmod(at("tasks/work/ship/run.sh"), 0o755);
  });
  afterEach(() => rm(dir, { recursive: true, force: true }));

  test("a saved task becomes a new task with every file and unchecked boxes", async () => {
    const original = await read("tasks/work/ship/ship.md");
    expect(await saveTemplate(store(), "work", "ship", "release")).toEqual({ files: 5 });
    expect(await listTemplates(store())).toEqual(["release"]);
    expect(await read("tasks/work/ship/ship.md")).toBe(original);
    expect(await read("task-templates/release/release.md")).toBe(
      "# release\n\n- [ ] build\n  - [ ] sign\n",
    );

    // ship-2 has a checked box left from an earlier task.
    const made = await createFromTemplate(store(), "release", "work", "ship-2");
    expect(made).toMatchObject({
      relativePath: "tasks/work/ship-2/ship-2.md",
      listMainPath: at("tasks/work/work.md"),
    });
    await updateTemplateList(store(), "work", "ship-2", made.listMainPath);
    expect(await read("tasks/work/work.md")).toBe("# work\n\n- [x] ship\n- [ ] ship-2\n");
    const copy = "tasks/work/ship-2";
    expect((await readdir(at(copy))).sort()).toEqual(
      ["docs", "icon.png", "map.sketch.svg", "run.sh", "ship-2.md"].sort(),
    );
    expect(await read(`${copy}/ship-2.md`)).toBe("# ship-2\n\n- [ ] build\n  - [ ] sign\n");
    expect(await read(`${copy}/docs/more.md`)).toBe("- [ ] nested\n");
    expect(await read(`${copy}/run.sh`)).toBe("echo '- [x] keep'\n");
    expect((await stat(at(`${copy}/run.sh`))).mode & 0o777).toBe(0o755);
    expect(await Bun.file(at(`${copy}/icon.png`)).bytes()).toEqual(
      new Uint8Array([0x89, 0, 0xff, 0xfe]),
    );
    const task = (await listLocalTasks(dir, "/unused"))[0]!.tasks.find((t) => t.name === "ship-2");
    expect(task).toMatchObject({ done: false, mainFile: `${copy}/ship-2.md` });
    expect(task!.subtasks.map((sub) => sub.done)).toEqual([false, false]);
  });

  test("a list edited during copying keeps the edits and the checkbox through later saves", async () => {
    await saveTemplate(store(), "work", "ship", "release");
    const path = at("tasks/work/work.md");
    const saver = manualSaver(async (file, content) => {
      await Bun.write(file, content);
    });
    saver.show(path, await read("tasks/work/work.md"));
    const copy = createFromTemplate(store(), "release", "work", "next");
    saver.change(path, "# work\nnotes typed while copying\n");
    const { listMainPath } = await copy;
    let shown = "";
    const replace = (text: string) => {
      shown = text;
      saver.change(path, text);
    };
    expect(
      await addTemplateCheckbox(saver, listMainPath, "work", "next", replace, unexpected),
    ).toBe(true);
    expect(shown).toContain("notes typed while copying");
    expect(shown).toContain("- [ ] next");
    saver.change(path, shown + "more\n");
    await saver.save(false);
    expect(await read("tasks/work/work.md")).toBe(shown + "more\n");
  });

  test("a closed list picks up changes during the copy and refuses a different workspace", async () => {
    await saveTemplate(store(), "work", "ship", "release");
    const { listMainPath } = await createFromTemplate(store(), "release", "work", "next");
    await Bun.write(listMainPath, "# work\nchanged elsewhere\n");
    const saver = manualSaver(unexpected);
    const update = () => updateTemplateList(store(), "work", "next", listMainPath);
    await addTemplateCheckbox(saver, listMainPath, "work", "next", unexpected, update);
    expect(await read("tasks/work/work.md")).toContain("changed elsewhere\n\n- [ ] next");
    await expect(updateTemplateList(store(), "work", "other", "/other/work.md")).rejects.toThrow(
      "workspace changed",
    );
  });

  test("retitles and unchecks read-only Markdown without modifying the source", async () => {
    const source = "tasks/work/ship/ship.md";
    const original = await read(source);
    await chmod(at(source), 0o444);
    await saveTemplate(store(), "work", "ship", "release");
    expect(await read("task-templates/release/release.md")).toBe(
      "# release\n\n- [ ] build\n  - [ ] sign\n",
    );
    expect(await read(source)).toBe(original);
    expect((await stat(at(source))).mode & 0o777).toBe(0o444);
  });

  test("deleting an open template cancels queued writes without dropping a sibling's edits", async () => {
    await saveTemplate(store(), "work", "ship", "release");
    await saveTemplate(store(), "work", "ship", "release-2");
    const gate = Promise.withResolvers<void>();
    const saver = manualSaver(async (path, text) => {
      await gate.promise;
      await Bun.write(path, text);
    });
    const kept = at("task-templates/release-2/release-2.md");
    const deleted = at("task-templates/release/docs/more.md");
    saver.show(kept, await Bun.file(kept).text());
    saver.change(kept, "keep this edit");
    const first = saver.save();
    saver.show(deleted, await Bun.file(deleted).text());
    saver.change(deleted, "do not recreate");
    const queued = saver.save();
    const prefix = await deleteTemplate(store(), "release");
    expect(prefix).toBe(at("task-templates/release"));
    saver.forget((path) => path === prefix || path.startsWith(`${prefix}/`));
    expect(saver.dirtyPaths()).toEqual([kept]);
    gate.resolve();
    expect(await first).toBe(true);
    expect(await queued).toBe(false);
    expect(existsSync(prefix)).toBe(false);
    expect(await Bun.file(kept).text()).toBe("keep this edit");
  });

  test("existing tasks and templates are never written over", async () => {
    await saveTemplate(store(), "work", "ship", "release");
    await expect(saveTemplate(store(), "work", "ship", "release")).rejects.toThrow("exists");
    await mkdir(at("tasks/work/taken"));
    await expect(createFromTemplate(store(), "release", "work", "taken")).rejects.toThrow("exists");
    expect(await readdir(at("tasks/work/taken"))).toEqual([]);
    const both = await Promise.allSettled([
      createFromTemplate(store(), "release", "work", "same"),
      createFromTemplate(store(), "release", "work", "same"),
    ]);
    expect(both.map((r) => r.status).sort()).toEqual(["fulfilled", "rejected"]);
    expect(existsSync(at("tasks/work/same/same.md"))).toBe(true);
    await Bun.write(at("tasks/work/ship/other.md"), "mine");
    await expect(saveTemplate(store(), "work", "ship", "other")).rejects.toThrow("already has");
    expect(await listTemplates(store())).toEqual(["release"]);
  });

  test("names can't leave the folder, and a failed copy leaves nothing behind", async () => {
    for (const name of ["../x", ".hidden", "a/b", " "])
      await expect(saveTemplate(store(), "work", "ship", name)).rejects.toThrow("plain name");
    await expect(deleteTemplate(store(), "..")).rejects.toThrow("plain name");
    await expect(createFromTemplate(store(), "none", "work", "x")).rejects.toThrow("missing");
    await chmod(at("tasks/work/ship/run.sh"), 0o000);
    await expect(saveTemplate(store(), "work", "ship", "broken")).rejects.toThrow();
    expect(await listTemplates(store())).toEqual([]);
  });
});

describe("cloud templates", () => {
  const location: CloudLocation = {
    provider: "r2",
    workingDirectory: "notes",
    defaultFilename: "s.md",
  };
  const setup = (seed: Record<string, string>) => {
    const objects = new Map(Object.entries(seed).map(([k, v]) => [`notes/${k}`, v]));
    let failing: string | undefined;
    const under = (path: string) => [...objects.keys()].filter((k) => k.startsWith(`${path}/`));
    const drive: Drive = {
      open: async (at) => {
        const id = [...cloudFolders(at.workingDirectory), at.defaultFilename].join("/");
        if (!objects.has(id)) objects.set(id, initialContent(id));
        return { id, mimeType: "text/plain", path: cloudPath(at) };
      },
      createFile: async (at, content) => {
        const id = [...cloudFolders(at.workingDirectory), at.defaultFilename].join("/");
        if (objects.has(id)) throw new Error("already exists");
        const md5 = await drive.upload(id, content, "text/plain");
        return {
          id,
          md5,
          remove: async () => {
            objects.delete(id);
          },
        };
      },
      md5: async (id) => Bun.hash(objects.get(id)!).toString(),
      download: async (id) => objects.get(id)!,
      upload: async (id, content) => {
        if (id === failing) throw new Error("offline");
        objects.set(id, content);
        return Bun.hash(content).toString();
      },
      listDir: async (root, dir) => {
        const prefix = `${root}/${dir}`;
        const names = under(prefix).map((k) => k.slice(prefix.length + 1).split("/"));
        return [...new Map(names.map((n) => [n[0]!, n.length > 1]))].map(([name, isDir]) => ({
          name,
          dir: isDir,
        }));
      },
      listTree: async (root, dir) => under(`${root}/${dir}`),
      readMany: async (root, paths) => new Map(paths.map((p) => [p, objects.get(`${root}/${p}`)!])),
      deletePath: async (root, path, recursive) => {
        for (const key of recursive ? under(`${root}/${path}`) : [`${root}/${path}`])
          objects.delete(key);
      },
    };
    const notices: string[] = [];
    const cloud = createCloudFiles(drive, ({ path }) => notices.push(path));
    const store = cloudTemplates(
      cloud,
      location,
      (path) => {
        const parts = path.split("/");
        const defaultFilename = parts.pop()!;
        return { ...location, workingDirectory: ["notes", ...parts].join("/"), defaultFilename };
      },
      (_key, task) => task(),
    );
    return { objects, store, cloud, drive, notices, fail: (id?: string) => (failing = id) };
  };
  const task = {
    "tasks/work/work.md": "# work\n\n- [x] ship\n",
    "tasks/work/ship/ship.md": "# ship\n- [x] build\n",
    "tasks/work/ship/run.ts": "run()",
    "tasks/work/ship/deep/a/b/c/d.md": "- [x] deep\n",
  };

  test("retaining only editor documents during a copy and closed list edit cannot evict writes", async () => {
    const { cloud, drive, store, objects } = setup(task);
    const create = drive.createFile!;
    const download = drive.download;
    drive.createFile = async (at, content) => {
      cloud.retain(new Set());
      return create(at, content);
    };
    drive.download = async (id) => {
      cloud.retain(new Set());
      return download(id);
    };
    await saveTemplate(store, "work", "ship", "release");
    const { listMainPath } = await createFromTemplate(store, "release", "work", "next");
    await updateTemplateList(store, "work", "next", listMainPath);
    expect(objects.get("notes/tasks/work/next/deep/a/b/c/d.md")).toBe("- [ ] deep\n");
    expect(objects.get("notes/tasks/work/work.md")).toContain("- [ ] next");
  });

  test("rollback preserves a colliding empty file and unlisted deep files", async () => {
    const { drive, store, objects } = setup(task);
    const dir = "notes/task-templates/release";
    const read = drive.readMany!;
    drive.readMany = async (...args) => {
      // Another client adds files after the sibling check.
      objects.set(`${dir}/run.ts`, "");
      objects.set(`${dir}/x/y/z/u/v/foreign.md`, "mine");
      return read(...args);
    };
    drive.listTree = async () => [];
    await expect(saveTemplate(store, "work", "ship", "release")).rejects.toThrow("exists");
    expect(objects.has(`${dir}/release.md`)).toBe(false);
    expect(objects.get(`${dir}/run.ts`)).toBe("");
    expect(objects.get(`${dir}/x/y/z/u/v/foreign.md`)).toBe("mine");
  });

  test("rollback skips a modified copy but continues removing other owned files", async () => {
    const { drive, store, objects, fail } = setup(task);
    const dir = "notes/task-templates/release";
    fail(`${dir}/deep/a/b/c/d.md`);
    const create = drive.createFile!;
    drive.createFile = async (at, content) => {
      if (at.defaultFilename === "d.md") objects.set(`${dir}/run.ts`, "their edit");
      return create(at, content);
    };
    await expect(saveTemplate(store, "work", "ship", "release")).rejects.toThrow(
      "Part of the copy",
    );
    expect(objects.get(`${dir}/run.ts`)).toBe("their edit");
    expect(objects.has(`${dir}/release.md`)).toBe(false);
    expect(objects.has(`${dir}/deep/a/b/c/d.md`)).toBe(false);
  });

  test("saving template sources stops at an announced conflict and preserves the remote file", async () => {
    const { cloud, objects, notices } = setup(task);
    const { doc } = await cloud.open({
      ...location,
      workingDirectory: "notes/tasks/work/ship",
      defaultFilename: "ship.md",
    });
    const saver = manualSaver(cloud.save);
    saver.show(doc.path, doc.content);
    saver.change(doc.path, "mine");
    objects.set("notes/tasks/work/ship/ship.md", "theirs");
    await cloud.check(doc.path);
    expect(await saveTemplateSources(saver, "/cloud/r2/notes/tasks/work/ship")).toBe(false);
    expect(saver.isDirty(doc.path)).toBe(true);
    expect(objects.get("notes/tasks/work/ship/ship.md")).toBe("theirs");
    expect(notices).toEqual([doc.path]);
  });

  test("an autosave in flight cannot overwrite the checkbox or subsequent typing", async () => {
    const { cloud, store, objects } = setup(task);
    await saveTemplate(store, "work", "ship", "release");
    const { doc } = await cloud.open({
      ...location,
      workingDirectory: "notes/tasks/work",
      defaultFilename: "work.md",
    });
    const gate = Promise.withResolvers<void>();
    const saver = manualSaver(async (path, text, manual) => {
      await gate.promise;
      return cloud.save(path, text, manual);
    });
    saver.show(doc.path, doc.content);
    const copy = createFromTemplate(store, "release", "work", "next");
    let text = doc.content;
    let version = 0;
    const source = { text: () => text, version: () => version };
    saver.track(doc.path, source);
    const replace = (next: string) => {
      text = next;
      version++;
      saver.change(doc.path, source);
    };
    replace(text + "first edit\n");
    const saving = saver.save(false);
    const { listMainPath } = await copy;
    replace(text + "second edit\n");
    const checkbox = addTemplateCheckbox(saver, listMainPath, "work", "next", replace, unexpected);
    replace(text + "third edit\n");
    const latest = saver.save(false);
    gate.resolve();
    expect(await Promise.all([saving, checkbox, latest])).toEqual([true, true, true]);
    expect(text).toContain("- [ ] next");
    expect(text).toContain("first edit\nsecond edit");
    expect(text).toContain("third edit");
    expect(objects.get("notes/tasks/work/work.md")).toBe(text);
    expect(saver.isDirty(doc.path)).toBe(false);
  });

  test("a cloud copy does not rebase edits made while copying, even after switching away", async () => {
    const { cloud, store, objects, notices } = setup(task);
    await saveTemplate(store, "work", "ship", "release");
    const { doc } = await cloud.open({
      ...location,
      workingDirectory: "notes/tasks/work",
      defaultFilename: "work.md",
    });
    const saver = manualSaver(cloud.save);
    saver.show(doc.path, doc.content);
    const copy = createFromTemplate(store, "release", "work", "next");
    saver.change(doc.path, "# work\nmy edit\n");
    objects.set("notes/tasks/work/work.md", "# work\ntheir edit\n");
    saver.show("/other/scratch.md", "unrelated");
    const { listMainPath } = await copy;
    expect(
      await addTemplateCheckbox(saver, listMainPath, "work", "next", unexpected, unexpected),
    ).toBe(false);
    expect(await saver.savePath(doc.path, false)).toBe(false);
    expect(notices).toEqual([doc.path]);
    expect(objects.get("notes/tasks/work/work.md")).toBe("# work\ntheir edit\n");
    expect(saver.isSaved(doc.path, doc.content)).toBe(true);
    expect(saver.dirtyPaths()).toEqual([doc.path]);
    const pending = saver.show(doc.path, doc.content);
    expect(pending).toContain("my edit");
    expect(pending).toContain("- [ ] next");
  });

  test("deletion evicts nested template files and leaves similarly named files open", async () => {
    const { cloud, store } = setup(task);
    await saveTemplate(store, "work", "ship", "release");
    await saveTemplate(store, "work", "ship", "release-2");
    const open = async (name: string) =>
      (
        await cloud.open({
          ...location,
          workingDirectory: `notes/task-templates/${name}/deep/a/b/c`,
          defaultFilename: "d.md",
        })
      ).doc.path;
    const deleted = await open("release");
    const kept = await open("release-2");
    expect(await deleteTemplate(store, "release")).toBe("/cloud/r2/notes/task-templates/release");
    await expect(cloud.save(deleted, "gone", false)).rejects.toThrow("Not an open cloud file");
    expect(await cloud.save(kept, "still here", false)).toBe(true);
  });

  test("round trip, without writing over an existing name in any case", async () => {
    const { objects, store } = setup(task);
    await saveTemplate(store, "work", "ship", "release");
    expect(await listTemplates(store)).toEqual(["release"]);
    const made = await createFromTemplate(store, "release", "work", "next");
    expect(made).toMatchObject({
      relativePath: "tasks/work/next/next.md",
      listMainPath: "/cloud/r2/notes/tasks/work/work.md",
    });
    expect(objects.get("notes/tasks/work/next/next.md")).toBe("# next\n- [ ] build\n");
    expect(objects.get("notes/tasks/work/next/deep/a/b/c/d.md")).toBe("- [ ] deep\n");
    await updateTemplateList(store, "work", "next", made.listMainPath);
    expect(objects.get("notes/tasks/work/work.md")).toBe("# work\n\n- [x] ship\n- [ ] next\n");
    const before = new Map(objects);
    await expect(createFromTemplate(store, "release", "work", "SHIP")).rejects.toThrow("exists");
    await expect(saveTemplate(store, "work", "ship", "Release")).rejects.toThrow("exists");
    expect(objects).toEqual(before);
    await deleteTemplate(store, "release");
    expect(await listTemplates(store)).toEqual([]);
  });

  test("a failed upload removes the partial copy, and binary files are refused", async () => {
    const { objects, store, fail } = setup(task);
    const before = new Map(objects);
    fail("notes/task-templates/release/release.md");
    await expect(saveTemplate(store, "work", "ship", "release")).rejects.toThrow("offline");
    expect(objects).toEqual(before);
    fail();
    objects.set("notes/tasks/work/ship/icon.png", "\uFFFDPNG");
    await expect(saveTemplate(store, "work", "ship", "release")).rejects.toThrow("Only text");
    expect(await listTemplates(store)).toEqual([]);
  });
});
