import { describe, expect, test } from "bun:test";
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
});
