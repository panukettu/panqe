import { describe, expect, test } from "bun:test";
import { createCloudFiles } from "../src/bun/cloud";
import { createDrive, quote } from "../src/bun/google-drive";
import type { CloudLocation, DriveFile } from "../src/shared/types";

type Call = { method: string; url: URL; body?: string; auth: string | null };

/** A fake Drive API: `search` answers each files.list query by its q. */
const setup = (search: (q: string) => DriveFile[], status: number[] = []) => {
  const calls: Call[] = [];
  let created = 0;
  const fetcher = async (input: string, init: RequestInit = {}) => {
    const url = new URL(input);
    const call: Call = {
      method: init.method ?? "GET",
      url,
      body: init.body as string | undefined,
      auth: new Headers(init.headers).get("authorization"),
    };
    calls.push(call);
    const next = status.shift();
    if (next) return Response.json({ error: { message: "nope" } }, { status: next });
    if (call.method === "POST") {
      const meta = JSON.parse(call.body ?? "{}") as { mimeType: string; name: string };
      return Response.json({ id: `new${++created}`, name: meta.name, mimeType: meta.mimeType });
    }
    return Response.json({ files: search(url.searchParams.get("q") ?? "") });
  };
  const invalidated: number[] = [];
  const tokens = { get: async () => "tok", invalidate: () => void invalidated.push(1) };
  return { drive: createDrive(tokens, fetcher), calls, invalidated };
};

const location = (defaultFilename: string): CloudLocation => ({
  provider: "gdrive",
  workingDirectory: "/panqe/sub/",
  defaultFilename,
});

describe("google drive", () => {
  test("quote escapes backslashes and quotes", () => {
    expect(quote("it's a\\b")).toBe("'it\\'s a\\\\b'");
  });

  test("open finds existing folders, creates missing ones, then the file as text/plain", async () => {
    const { drive, calls } = setup((q) =>
      q.includes("name = 'panqe'") && q.includes("'root' in parents")
        ? [{ id: "p", name: "panqe", mimeType: "application/vnd.google-apps.folder" }]
        : [],
    );
    expect(await drive.open(location("s.ts"))).toEqual({
      id: "new2",
      mimeType: "text/plain",
      path: "/cloud/gdrive/panqe/sub/s.ts",
    });
    const posts = calls.filter((c) => c.method === "POST").map((c) => JSON.parse(c.body ?? ""));
    expect(posts).toEqual([
      { name: "sub", mimeType: "application/vnd.google-apps.folder", parents: ["p"] },
      { name: "s.ts", mimeType: "text/plain", parents: ["new1"] },
    ]);
    expect(calls.every((c) => c.auth === "Bearer tok")).toBe(true);
    expect(calls[0]?.url.searchParams.get("q")).toContain("trashed = false");
  });

  test("open takes an existing plain file and refuses a Google Doc of that name", async () => {
    const folder = { id: "d", name: "x", mimeType: "application/vnd.google-apps.folder" };
    const doc = { id: "g", name: "s.md", mimeType: "application/vnd.google-apps.document" };
    const plain = { id: "f", name: "s.md", mimeType: "text/markdown", md5Checksum: "m" };
    const both = setup((q) => (q.includes("folder") ? [folder] : [doc, plain]));
    expect((await both.drive.open(location("s.md"))).id).toBe("f");
    const onlyDoc = setup((q) => (q.includes("folder") ? [folder] : [doc]));
    await expect(onlyDoc.drive.open(location("s.md"))).rejects.toThrow(
      "is a document, not a plain file",
    );
  });

  test("a refused token is dropped and the call retried once", async () => {
    const { drive, invalidated } = setup(() => [], [401]);
    expect(await drive.download("f")).toBe('{"files":[]}');
    expect(invalidated).toEqual([1]);
    const failing = setup(() => [], [401, 401]);
    await expect(failing.drive.download("f")).rejects.toThrow("Google Drive: nope");
  });

  test("list returns plain files in the folder without creating missing folders", async () => {
    const folder = { id: "p", name: "panqe", mimeType: "application/vnd.google-apps.folder" };
    const { drive, calls } = setup((q) => {
      if (q.includes("'root' in parents")) return [folder];
      return [
        { id: "1", name: "scratch.md", mimeType: "text/plain" },
        { id: "2", name: "Doc", mimeType: "application/vnd.google-apps.document" },
        { id: "3", name: "sub", mimeType: "application/vnd.google-apps.folder" },
        { id: "4", name: "play.ts", mimeType: "text/plain" },
        { id: "5", name: "scratch.md", mimeType: "text/plain" },
      ];
    });
    expect(await drive.list?.("panqe")).toEqual(["scratch.md", "play.ts"]);
    expect(calls.some((c) => c.method === "POST")).toBe(false);
    const missing = setup(() => []);
    expect(await missing.drive.list?.("nope")).toEqual([]);
    expect(missing.calls.some((c) => c.method === "POST")).toBe(false);
  });

  test("list paginates via nextPageToken, readMany reads existing files without creating, and rename rejects collisions", async () => {
    const calls: Call[] = [];
    const fetcher = async (input: string, init: RequestInit = {}) => {
      const url = new URL(input);
      calls.push({
        method: init.method ?? "GET",
        url,
        body: init.body as string | undefined,
        auth: null,
      });
      const q = url.searchParams.get("q") ?? "";
      const pageToken = url.searchParams.get("pageToken");
      if (url.pathname.endsWith("/f1") && url.searchParams.get("fields") === "parents") {
        return Response.json({ parents: ["p"] });
      }
      if (url.searchParams.get("alt") === "media") {
        return new Response(url.pathname.endsWith("/md1") ? "- [x] t1\n" : "other");
      }
      if (q.includes("name = 'panqe'")) {
        return Response.json({
          files: [{ id: "p", name: "panqe", mimeType: "application/vnd.google-apps.folder" }],
        });
      }
      if (q.includes("name = 'tasks'")) {
        return Response.json({
          files: [{ id: "td", name: "tasks", mimeType: "application/vnd.google-apps.folder" }],
        });
      }
      if (q.includes("name = 'sprint'")) {
        return Response.json({
          files: [{ id: "sp", name: "sprint", mimeType: "application/vnd.google-apps.folder" }],
        });
      }
      if (q.includes("name = 'sprint.md'")) {
        return Response.json({ files: [{ id: "md1", name: "sprint.md", mimeType: "text/plain" }] });
      }
      if (q.includes("name = 'taken.md'")) {
        return Response.json({ files: [{ id: "f2", name: "taken.md", mimeType: "text/plain" }] });
      }
      if (q.includes("'p' in parents")) {
        return pageToken
          ? Response.json({ files: [{ id: "b", name: "page2.md", mimeType: "text/plain" }] })
          : Response.json({
              files: [{ id: "a", name: "page1.md", mimeType: "text/plain" }],
              nextPageToken: "tok2",
            });
      }
      return Response.json({ files: [] });
    };
    const drive = createDrive({ get: async () => "tok", invalidate: () => {} }, fetcher);
    expect(await drive.list?.("panqe")).toEqual(["page1.md", "page2.md"]);
    const batch = await drive.readMany?.("panqe", ["tasks/sprint/sprint.md", "tasks/gone/gone.md"]);
    expect(batch?.get("tasks/sprint/sprint.md")).toBe("- [x] t1\n");
    expect(batch?.has("tasks/gone/gone.md")).toBe(false);
    expect(calls.some((c) => c.method === "POST")).toBe(false);
    await expect(
      drive.rename?.(
        { id: "f1", mimeType: "text/plain", path: "/cloud/gdrive/panqe/a.md" },
        "taken.md",
      ),
    ).rejects.toThrow("already exists");
  });
});

test("new Drive sketches start with a blank SVG", async () => {
  const { drive, calls } = setup(() => []);
  await drive.open(location("notes.sketch.svg"));
  expect(calls.find((c) => c.method === "PATCH")?.body).toStartWith("<svg ");
});

test("listTree includes deeply nested list files and visits each folder ID once", async () => {
  const folder = (id: string) => ({ id, name: id, mimeType: "application/vnd.google-apps.folder" });
  const file = (id: string) => ({ id, name: id, mimeType: "text/plain" });
  const tree: Record<string, DriveFile[]> = {
    root: [folder("tasks")],
    tasks: [folder("work")],
    work: [file("work.md"), folder("ship")],
    ship: [folder("docs")],
    docs: [folder("a")],
    a: [folder("b")],
    b: [folder("c")],
    c: [
      file("note.md"),
      folder("ship"),
      { id: "s", name: "link", mimeType: "application/vnd.google-apps.shortcut" },
    ],
  };
  const { drive, calls } = setup((q) => {
    if (calls.length > Object.keys(tree).length) throw new Error("Repeated folder lookup");
    return tree[q.match(/'([^']+)' in parents/)![1]!]!;
  });
  expect(await drive.listTree!("", "tasks/work")).toEqual([
    "tasks/work/work.md",
    "tasks/work/ship/docs/a/b/c/note.md",
  ]);
  expect(calls).toHaveLength(Object.keys(tree).length);
});

test("Drive creates the pasted SVG in one upload while retention is queued", async () => {
  const at = { ...location("panqe-image-test.svg"), workingDirectory: "" };
  const svg = "<svg>image</svg>";
  const methods: string[] = [];
  const drive = createDrive(
    { get: async () => "tok", invalidate: () => {} },
    async (input, init) => {
      methods.push(init?.method ?? "GET");
      if (init?.method !== "POST") {
        cloud.retain(new Set());
        return Response.json({ files: [] });
      }
      expect(new URL(input).searchParams.get("uploadType")).toBe("multipart");
      const boundary = new Headers(init.headers).get("content-type")!.split("boundary=")[1]!;
      const parts = String(init.body).split("--" + boundary);
      expect(JSON.parse(parts[1]!.split("\r\n\r\n")[1]!)).toEqual({
        name: at.defaultFilename,
        parents: ["root"],
        mimeType: "text/plain",
      });
      expect(parts[2]).toEndWith("\r\n\r\n" + svg + "\r\n");
      return Response.json({ id: "image", md5Checksum: "m1" });
    },
  );
  const cloud = createCloudFiles(drive, () => {});
  await cloud.writeNew(at, svg);
  expect(methods).toEqual(["GET", "POST"]);
  await expect(cloud.save("/cloud/gdrive/panqe-image-test.svg", "x", false)).rejects.toThrow(
    "Not an open",
  );
  const existing = setup(() => [{ id: "other", name: at.defaultFilename, mimeType: "text/plain" }]);
  await expect(existing.drive.createFile!(at, svg)).rejects.toThrow("already exists");
  expect(existing.calls.map((c) => c.method)).toEqual(["GET"]);
});

test("a failed Drive upload never creates a placeholder image", async () => {
  const { drive, calls } = setup(() => [], [0, 503]);
  const cloud = createCloudFiles(drive, () => {});
  const at = { ...location("panqe-image-test.svg"), workingDirectory: "" };
  await expect(cloud.writeNew(at, "<svg/>")).rejects.toThrow("Google Drive: nope");
  expect(calls.map((c) => c.method)).toEqual(["GET", "POST"]);
  expect(calls[1]?.url.searchParams.get("uploadType")).toBe("multipart");
  expect(calls[1]?.body).toContain("<svg/>");
});

test("Drive rollback trashes the created ID and keeps folders containing someone else's files", async () => {
  const trashed: string[] = [];
  const drive = createDrive(
    { get: async () => "tok", invalidate: () => {} },
    async (input, init) => {
      const url = new URL(input);
      if (init?.method === "POST") {
        if (url.searchParams.has("uploadType"))
          return Response.json({ id: "copy", md5Checksum: "created" });
        return Response.json({ id: JSON.parse(String(init.body)).name });
      }
      if (init?.method === "PATCH") {
        trashed.push(url.pathname.split("/").at(-1)!);
        return Response.json({});
      }
      if (url.pathname.endsWith("/copy")) return Response.json({ md5Checksum: "created" });
      const q = url.searchParams.get("q")!;
      // Drive-native files are invisible to listTree, but must prevent folder deletion.
      const files = q.startsWith("'panqe' in parents")
        ? [{ id: "doc", name: "other", mimeType: "application/vnd.google-apps.document" }]
        : [];
      return Response.json({ files });
    },
  );
  const cloud = createCloudFiles(drive, () => {});
  const undo = await cloud.writeNew(location("copy.md"), "text");
  await undo();
  expect(trashed).toEqual(["copy", "sub"]);
});
