import { describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { createR2, encodeRfc3986, signS3Request } from "../src/bun/r2";
import type { CloudLocation, R2Config } from "../src/shared/types";

const config: R2Config = {
  accountId: "acc123",
  bucket: "my-bucket",
  accessKeyId: "AKID",
  secretAccessKey: "SECRET",
};

const fixedClock = () => new Date("2026-11-28T02:00:00.000Z");

type Call = { method: string; url: URL; headers: Headers; body?: string };

const setup = (handler: (call: Call) => Response) => {
  const calls: Call[] = [];
  const fetcher = async (input: string, init: RequestInit = {}) => {
    const call: Call = {
      method: init.method ?? "GET",
      url: new URL(input),
      headers: new Headers(init.headers),
      body: init.body as string | undefined,
    };
    calls.push(call);
    return handler(call);
  };
  return { r2: createR2(config, fetcher, fixedClock), calls };
};

const location = (defaultFilename: string): CloudLocation => ({
  provider: "r2",
  workingDirectory: "/panqe/sub/",
  defaultFilename,
});

describe("cloudflare r2", () => {
  test("encodeRfc3986 encodes sub-delimiters and signS3Request produces AWS4 headers", () => {
    expect(encodeRfc3986("a b!c'd(e)f*g")).toBe("a%20b%21c%27d%28e%29f%2Ag");
    const url = new URL(
      "https://acc123.r2.cloudflarestorage.com/my-bucket?prefix=panqe%2F&list-type=2",
    );
    const headers = signS3Request(config, "GET", url, {}, "", fixedClock());
    expect(headers.get("x-amz-date")).toBe("20261128T020000Z");
    expect(headers.get("x-amz-content-sha256")).toBe(createHash("sha256").update("").digest("hex"));
    const auth = headers.get("authorization") ?? "";
    expect(auth).toStartWith(
      "AWS4-HMAC-SHA256 Credential=AKID/20261128/auto/s3/aws4_request, SignedHeaders=host;x-amz-content-sha256;x-amz-date, Signature=",
    );
    expect(auth.split("Signature=")[1]).toMatch(/^[0-9a-f]{64}$/);
  });

  test("open returns an existing object from HEAD without issuing PUT", async () => {
    const { r2, calls } = setup(
      () => new Response(null, { status: 200, headers: { "content-type": "text/markdown" } }),
    );
    expect(await r2.open(location("s.md"))).toEqual({
      id: "panqe/sub/s.md",
      mimeType: "text/markdown",
      path: "/cloud/r2/panqe/sub/s.md",
    });
    expect(calls.map((c) => c.method)).toEqual(["HEAD"]);
    expect(calls[0]?.url.pathname).toBe("/my-bucket/panqe/sub/s.md");
  });

  test("open creates an empty text/plain object on 404 with if-none-match: * and tolerates 412", async () => {
    const { r2, calls } = setup((call) =>
      call.method === "HEAD"
        ? new Response(null, { status: 404 })
        : new Response(null, {
            status: 200,
            headers: { etag: '"d41d8cd98f00b204e9800998ecf8427e"' },
          }),
    );
    expect(await r2.open(location("new.ts"))).toEqual({
      id: "panqe/sub/new.ts",
      mimeType: "text/plain",
      path: "/cloud/r2/panqe/sub/new.ts",
      lastModifiedMs: expect.any(Number),
    });
    expect(calls.map((c) => c.method)).toEqual(["HEAD", "PUT"]);
    expect(calls[1]?.headers.get("if-none-match")).toBe("*");
    expect(calls[1]?.headers.get("content-type")).toBe("text/plain");
    expect(calls[1]?.body).toBe("");

    const raced = setup((call) =>
      call.method === "HEAD"
        ? new Response(null, { status: 404 })
        : new Response(null, { status: 412 }),
    );
    expect((await raced.r2.open(location("race.md"))).id).toBe("panqe/sub/race.md");
  });

  test("list paginates ListObjectsV2, skips folders, decodes XML, and sorts newest first", async () => {
    const pages = [
      `<?xml version="1.0" encoding="UTF-8"?>
      <ListBucketResult>
        <IsTruncated>true</IsTruncated>
        <NextContinuationToken>tok2</NextContinuationToken>
        <Contents><Key>panqe/</Key><LastModified>2026-11-28T01:00:00.000Z</LastModified></Contents>
        <Contents><Key>panqe/older.md</Key><LastModified>2026-11-20T00:00:00.000Z</LastModified></Contents>
        <Contents><Key>panqe/nested/skip.md</Key><LastModified>2026-11-28T02:00:00.000Z</LastModified></Contents>
      </ListBucketResult>`,
      `<?xml version="1.0" encoding="UTF-8"?>
      <ListBucketResult>
        <IsTruncated>false</IsTruncated>
        <Contents><Key>panqe/a &amp; b.ts</Key><LastModified>2026-11-25T00:00:00.000Z</LastModified></Contents>
      </ListBucketResult>`,
    ];
    const { r2, calls } = setup(() => new Response(pages.shift() ?? "", { status: 200 }));
    expect(await r2.list?.("panqe")).toEqual(["a & b.ts", "older.md"]);
    expect(calls).toHaveLength(2);
    expect(calls[0]?.url.searchParams.get("prefix")).toBe("panqe/");
    expect(calls[0]?.url.searchParams.get("delimiter")).toBe("/");
    expect(calls[1]?.url.searchParams.get("continuation-token")).toBe("tok2");
  });

  test("md5 strips ETag quotes and throws when deleted; download and upload work", async () => {
    const { r2, calls } = setup((call) => {
      if (call.method === "HEAD") {
        return call.url.pathname.endsWith("/gone.md")
          ? new Response(null, { status: 404 })
          : new Response(null, { status: 200, headers: { etag: '"abc123"' } });
      }
      if (call.method === "GET") return new Response("hello world", { status: 200 });
      return new Response(null, { status: 200, headers: { etag: '"def456"' } });
    });
    expect(await r2.md5("panqe/s.md")).toBe("abc123");
    await expect(r2.md5("panqe/gone.md")).rejects.toThrow("gone.md was deleted from Cloudflare R2");
    expect(await r2.download("panqe/s.md")).toBe("hello world");
    expect(await r2.upload("panqe/s.md", "updated", "text/markdown")).toBe("def456");
    const put = calls.find((c) => c.method === "PUT");
    expect(put?.headers.get("content-type")).toBe("text/markdown");
    expect(put?.body).toBe("updated");
  });

  test("surfaces XML error messages from R2", async () => {
    const { r2 } = setup(
      () =>
        new Response("<Error><Code>AccessDenied</Code><Message>Bad key</Message></Error>", {
          status: 403,
        }),
    );
    await expect(r2.download("panqe/s.md")).rejects.toThrow("Cloudflare R2: Bad key");
  });

  test("rename checks destination, copies content, and deletes old key", async () => {
    const { r2, calls } = setup((call) => {
      if (call.method === "HEAD") return new Response(null, { status: 404 });
      if (call.method === "GET") return new Response("body", { status: 200 });
      return new Response(null, { status: 200 });
    });
    const renamed = await r2.rename?.(
      { id: "panqe/old.md", mimeType: "text/plain", path: "/cloud/r2/panqe/old.md" },
      "new.md",
    );
    expect(renamed).toEqual({
      id: "panqe/new.md",
      mimeType: "text/plain",
      path: "/cloud/r2/panqe/new.md",
    });
    expect(calls.map((c) => `${c.method} ${c.url.pathname}`)).toEqual([
      "HEAD /my-bucket/panqe/new.md",
      "GET /my-bucket/panqe/old.md",
      "PUT /my-bucket/panqe/new.md",
      "DELETE /my-bucket/panqe/old.md",
    ]);
  });

  test("openWithContent opens an existing object in one GET with content, md5, and lastModifiedMs", async () => {
    const modified = "Mon, 30 Nov 2026 12:00:00 GMT";
    const { r2, calls } = setup(
      () =>
        new Response("# sprint\n- [x] ship\n", {
          status: 200,
          headers: {
            "content-type": "text/markdown",
            etag: '"abc999"',
            "last-modified": modified,
          },
        }),
    );
    const opened = await r2.openWithContent?.(location("sprint.md"));
    expect(opened).toEqual({
      file: {
        id: "panqe/sub/sprint.md",
        mimeType: "text/markdown",
        path: "/cloud/r2/panqe/sub/sprint.md",
        lastModifiedMs: Date.parse(modified),
      },
      md5: "abc999",
      content: "# sprint\n- [x] ship\n",
    });
    expect(calls.map((c) => c.method)).toEqual(["GET"]);
  });

  test("openWithContent creates an empty object on 404 and readMany fetches files in parallel", async () => {
    const { r2, calls } = setup((call) => {
      if (call.method === "GET" && call.url.pathname.endsWith("/missing.md")) {
        return new Response(null, { status: 404 });
      }
      if (call.method === "PUT") {
        return new Response(null, { status: 200, headers: { etag: '"emptyetag"' } });
      }
      if (call.url.pathname.endsWith("/a.md")) return new Response("content-a", { status: 200 });
      if (call.url.pathname.endsWith("/b.md")) return new Response("content-b", { status: 200 });
      return new Response(null, { status: 404 });
    });
    const created = await r2.openWithContent?.(location("missing.md"));
    expect(created?.content).toBe("");
    expect(created?.md5).toBe("emptyetag");
    expect(calls.map((c) => c.method)).toEqual(["GET", "PUT"]);

    const batch = await r2.readMany?.("panqe", ["a.md", "b.md", "nope.md"]);
    expect(batch?.get("a.md")).toBe("content-a");
    expect(batch?.get("b.md")).toBe("content-b");
    expect(batch?.has("nope.md")).toBe(false);
  });

  test("listDir lists folders (common prefixes) and files under a folder; mkdir writes a folder marker", async () => {
    const { r2, calls } = setup((call) => {
      if (call.method === "PUT") return new Response(null, { status: 200 });
      return new Response(
        `<ListBucketResult><IsTruncated>false</IsTruncated>
        <Contents><Key>panqe/sub/notes/b.md</Key><LastModified>2026-11-28T00:00:00Z</LastModified></Contents>
        <Contents><Key>panqe/sub/notes/a.md</Key><LastModified>2026-11-28T00:00:00Z</LastModified></Contents>
        <Contents><Key>panqe/sub/notes/</Key><LastModified>2026-11-28T00:00:00Z</LastModified></Contents>
        <CommonPrefixes><Prefix>panqe/sub/notes/z/</Prefix></CommonPrefixes>
        <CommonPrefixes><Prefix>panqe/sub/notes/empty/</Prefix></CommonPrefixes>
        </ListBucketResult>`,
        { status: 200 },
      );
    });
    expect(await r2.listDir!("/panqe/sub/", "notes")).toEqual([
      { name: "empty", dir: true },
      { name: "z", dir: true },
      { name: "a.md", dir: false },
      { name: "b.md", dir: false },
    ]);
    expect(calls[0]!.url.searchParams.get("prefix")).toBe("panqe/sub/notes/");
    expect(calls[0]!.url.searchParams.get("delimiter")).toBe("/");

    await r2.mkdir!("/panqe/sub/", "notes/new");
    expect(calls[1]!.method).toBe("PUT");
    expect(calls[1]!.url.pathname).toBe("/my-bucket/panqe/sub/notes/new/");
  });
});

test("new R2 sketches start with the SVG stored in the bucket", async () => {
  const { r2, calls } = setup(
    ({ method }) => new Response(null, { status: method === "GET" ? 404 : 200 }),
  );
  const opened = await r2.openWithContent!(location("plans.sketch.svg"));
  expect(opened.content).toStartWith("<svg ");
  expect(calls[1].body).toBe(opened.content);
});

test("new cloud files use one conditional PUT with the final content, including on conflict", async () => {
  const at = location("panqe-image-test.svg");
  for (const status of [200, 412, 503]) {
    const { r2, calls } = setup(() => new Response(null, { status, headers: { etag: '"abc"' } }));
    const write = r2.createFile!(at, "<svg/>");
    if (status === 200) expect((await write).md5).toBe("abc");
    else await expect(write).rejects.toThrow(status === 412 ? "already exists" : "Cloudflare R2");
    expect(calls).toHaveLength(1);
    expect(calls[0]?.method).toBe("PUT");
    expect(calls[0]?.headers.get("if-none-match")).toBe("*");
    expect(calls[0]?.body).toBe("<svg/>");
  }
});
