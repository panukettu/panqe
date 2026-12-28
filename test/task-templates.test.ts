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
} from "../src/bun/task-templates";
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
      listMainContent: "# work\n\n- [x] ship\n- [ ] ship-2\n",
    });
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
    const store = cloudTemplates(
      createCloudFiles(drive, () => {}),
      location,
      (path) => {
        const parts = path.split("/");
        const defaultFilename = parts.pop()!;
        return { ...location, workingDirectory: ["notes", ...parts].join("/"), defaultFilename };
      },
      (_key, task) => task(),
    );
    return { objects, store, fail: (id?: string) => (failing = id) };
  };
  const task = {
    "tasks/work/work.md": "# work\n\n- [x] ship\n",
    "tasks/work/ship/ship.md": "# ship\n- [x] build\n",
    "tasks/work/ship/run.ts": "run()",
    "tasks/work/ship/deep/a/b/c/d.md": "- [x] deep\n",
  };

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
