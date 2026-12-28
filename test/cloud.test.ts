import { describe, expect, test } from "bun:test";
import { createCloudFiles } from "../src/bun/cloud";
import type { CloudChange, CloudLocation, Drive } from "../src/shared/types";

const location: CloudLocation = {
  provider: "gdrive",
  workingDirectory: "panqe",
  defaultFilename: "s.md",
};
const path = "/cloud/gdrive/panqe/s.md";

/** One file in a fake Drive; `edit` changes it as another machine would. */
const setup = () => {
  const remote = { content: "one", md5: "m1" };
  let version = 1;
  const bump = (content: string) => {
    remote.content = content;
    remote.md5 = `m${++version}`;
    return remote.md5;
  };
  const uploads: string[] = [];
  const drive: Drive = {
    open: async () => ({ id: "f1", mimeType: "text/markdown", path }),
    md5: async () => remote.md5,
    download: async () => remote.content,
    upload: async (_id, content) => {
      uploads.push(content);
      return bump(content);
    },
  };
  const sent: CloudChange[] = [];
  const files = createCloudFiles(drive, (change) => sent.push(change));
  return { files, uploads, sent, edit: bump };
};

describe("cloud files", () => {
  test("open reads the file; a save with no cloud change uploads", async () => {
    const { files, uploads } = setup();
    expect((await files.open(location)).doc).toEqual({ kind: "cloud", path, content: "one" });
    expect(await files.save(path, "two", false)).toBe(true);
    expect(await files.save(path, "three", false)).toBe(true);
    expect(uploads).toEqual(["two", "three"]);
  });

  test("a check sends a cloud change once; once loaded it is the new base", async () => {
    const { files, sent, edit } = setup();
    await files.open(location);
    await files.check(path);
    expect(sent).toEqual([]);
    const md5 = edit("theirs");
    await files.check(path);
    await files.check(path);
    expect(sent).toEqual([{ path, md5, content: "theirs" }]);
    files.loaded(path, md5);
    expect(await files.save(path, "mine", false)).toBe(true);
  });

  test("autosave never writes over a cloud change; Cmd+S does once it was sent", async () => {
    const { files, uploads, sent, edit } = setup();
    await files.open(location);
    edit("theirs");
    // Not sent yet: even Cmd+S stops and sends it.
    expect(await files.save(path, "mine", true)).toBe(false);
    expect(sent).toHaveLength(1);
    expect(await files.save(path, "mine", false)).toBe(false);
    expect(sent).toHaveLength(1);
    expect(uploads).toEqual([]);
    expect(await files.save(path, "mine", true)).toBe(true);
    expect(uploads).toEqual(["mine"]);
    // A newer cloud change after that is new again.
    edit("theirs 2");
    expect(await files.save(path, "mine 2", true)).toBe(false);
    expect(sent).toHaveLength(2);
  });

  test("reopening with unsaved edits keeps their base and says the cloud moved on", async () => {
    const { files, edit } = setup();
    await files.open(location);
    expect((await files.open(location, path)).changed).toBe(false);
    edit("theirs");
    const reopened = await files.open(location, path);
    expect(reopened.changed).toBe(true);
    expect(reopened.doc.content).toBe("theirs");
    // The reopen's notice counts as sent: Cmd+S writes, autosave doesn't.
    expect(await files.save(path, "mine", false)).toBe(false);
    expect(await files.save(path, "mine", true)).toBe(true);
    // Without unsaved edits a reopen starts from the cloud's text.
    edit("theirs 2");
    expect((await files.open(location)).changed).toBe(false);
    expect(await files.save(path, "fresh", false)).toBe(true);
  });

  test("uses single-request openWithContent when supported and propagates lastModifiedMs", async () => {
    let headCalls = 0;
    let fastCalls = 0;
    const mtime = Date.parse("2026-11-30T10:00:00.000Z");
    const drive: Drive = {
      open: async () => {
        headCalls++;
        return { id: "f1", mimeType: "text/markdown", path };
      },
      openWithContent: async () => {
        fastCalls++;
        return {
          file: { id: "f1", mimeType: "text/markdown", path, lastModifiedMs: mtime },
          md5: "etag1",
          content: "fast body",
        };
      },
      md5: async () => {
        headCalls++;
        return "etag1";
      },
      download: async () => {
        headCalls++;
        return "fast body";
      },
      upload: async () => "etag2",
    };
    const files = createCloudFiles(drive, () => {});
    const { doc } = await files.open(location);
    expect(doc).toEqual({
      kind: "cloud",
      path,
      content: "fast body",
      lastModifiedMs: mtime,
    });
    expect(fastCalls).toBe(1);
    expect(headCalls).toBe(0);
  });

  test("rename refreshes entry.base from remote md5 so subsequent saves succeed", async () => {
    let remoteMd5 = "m1";
    let remoteText = "old text";
    const drive: Drive = {
      open: async () => ({ id: "f1", mimeType: "text/plain", path }),
      md5: async () => remoteMd5,
      download: async () => remoteText,
      upload: async (_id, content) => {
        remoteText = content;
        remoteMd5 = "m3";
        return remoteMd5;
      },
      rename: async (file, newName) => {
        // Remote md5 changed concurrently before/during rename.
        remoteMd5 = "m2";
        remoteText = "updated text";
        return {
          ...file,
          path: file.path.replace(/\/[^/]+$/, `/${newName}`),
          lastModifiedMs: 12345,
        };
      },
    };
    const files = createCloudFiles(drive, () => {});
    await files.open(location);
    const renamed = await files.rename(path, "renamed.md");
    expect(renamed).toEqual({
      kind: "cloud",
      path: "/cloud/gdrive/panqe/renamed.md",
      content: "updated text",
      lastModifiedMs: 12345,
    });
    expect(await files.save(renamed.path, "next edit", false)).toBe(true);
  });
  test("deletePath forgets only the removed path and what is below it", async () => {
    const drive: Drive = {
      open: async (at) => ({
        id: at.defaultFilename,
        mimeType: "text/markdown",
        path: `/cloud/gdrive/${at.workingDirectory}/${at.defaultFilename}`,
      }),
      md5: async () => "m1",
      download: async () => "text",
      upload: async () => "m2",
      deletePath: async () => {},
    };
    const files = createCloudFiles(drive, () => {});
    const at = (workingDirectory: string, defaultFilename: string) =>
      files.open({ provider: "gdrive", workingDirectory, defaultFilename });
    await at("panqe", "notes.md");
    await at("panqe/sub", "notes.md");
    await at("panqe/dir", "a.md");
    await files.deletePath("panqe", "notes.md", false);
    await files.deletePath("panqe", "dir", true);
    await expect(files.save("/cloud/gdrive/panqe/notes.md", "x", false)).rejects.toThrow();
    await expect(files.save("/cloud/gdrive/panqe/dir/a.md", "x", false)).rejects.toThrow();
    expect(await files.save("/cloud/gdrive/panqe/sub/notes.md", "x", false)).toBe(true);
  });
});

test("internal edits leave the editor's base and pending conflicts intact", async () => {
  const { files, uploads, sent } = setup();
  await files.open(location);
  expect(await files.edit(location, (text) => text + " updated")).toBe(true);
  expect(await files.save(path, "old buffer", false)).toBe(false);
  expect(sent).toEqual([{ path, md5: "m2", content: "one updated" }]);
  expect(await files.edit(location, () => "overwrite")).toBe(false);
  expect(uploads).toEqual(["one updated"]);
  expect(await files.save(path, "explicit", true)).toBe(true);
});

test("internal edits recheck the read version before upload and leave no editor entry", async () => {
  const { files, edit, uploads, sent } = setup();
  const saved = await files.edit(location, (text) => {
    edit("concurrent change");
    return text + " updated";
  });
  expect(saved).toBe(false);
  expect(uploads).toEqual([]);
  expect(sent).toEqual([]);
  await expect(files.save(path, "x", false)).rejects.toThrow("Not an open cloud file");
});

test("an editor open queued during an internal edit sees the completed write", async () => {
  const { files } = setup();
  let reopened: ReturnType<typeof files.open> | undefined;
  await files.edit(location, (text) => {
    files.retain(new Set());
    reopened = files.open(location);
    return text + " updated";
  });
  expect((await reopened)?.doc.content).toBe("one updated");
  expect(await files.save(path, "next", false)).toBe(true);
});
