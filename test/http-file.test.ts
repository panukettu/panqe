import { expect, test } from "bun:test";
import { httpHistory } from "../src/mainview/http-history";
import { executeHttp, sendHttp } from "../src/bun/http";
import { emptyHttp, prepareHttp } from "../src/shared/http";
import { exportCurl } from "../src/shared/http-curl";
import {
  httpItem,
  readHttpFile,
  selectedHttp,
  summarizeHttp,
  writeHttpFile,
} from "../src/shared/http-file";

const collection = `# @base https://example.com/v1/
# @use local
# @env local
# @var name=foobar
### user
GET /someapi/user?name={{name}}
### register
POST /someapi/register
Content-Type: application/json

{"name":"{{name}}"}
### items
PUT /someapi/items

a=b`;

test("shared settings and separate methods, headers and bodies round trip", () => {
  const file = readHttpFile(collection.replaceAll("\n", "\r\n"));
  expect(writeHttpFile(file)).toBe(collection);
  const [get, post, put] = file.requests.map(({ id }) => prepareHttp(selectedHttp(file, id)));
  expect(get!.url.href).toBe("https://example.com/v1/someapi/user?name=foobar");
  expect(get!.body).toBe("");
  expect(post!.method).toBe("POST");
  expect(post!.body).toBe('{"name":"foobar"}');
  expect(post!.headers.get("content-type")).toBe("application/json");
  expect(put!.method).toBe("PUT");
  expect(put!.headers.has("content-type")).toBe(false);
  expect(put!.body).toBe("a=b");
  expect(exportCurl(selectedHttp(file, "items"))).toContain("https://example.com/v1/someapi/items");
  expect(() => selectedHttp(file, "missing")).toThrow("existing");
  expect(() => readHttpFile(collection + "\n### user\nGET /")).toThrow("unique");
  expect(() => readHttpFile("### a\n# @base https://localhost\nGET /")).toThrow("shared");
});

test("file lists show each request with a URL and skip invalid text", () => {
  expect(summarizeHttp(collection)).toEqual([
    { id: "user", method: "GET", url: "/someapi/user?name={{name}}" },
    { id: "register", method: "POST", url: "/someapi/register" },
    { id: "items", method: "PUT", url: "/someapi/items" },
  ]);
  expect(summarizeHttp("")).toEqual([]);
  expect(summarizeHttp("### draft\nGET ")).toEqual([]);
  expect(summarizeHttp("GE")).toBeUndefined();
});

test("paths append to the base, absolute URLs override it, and incomplete input cannot send", () => {
  const request = selectedHttp(readHttpFile(collection));
  const resolve = (url: string, baseUrl = request.baseUrl) =>
    prepareHttp({ ...request, url, baseUrl }).url.href;
  expect(resolve("users")).toBe("https://example.com/v1/users");
  expect(resolve("//other.example/items")).toBe("https://example.com/v1/other.example/items");
  expect(resolve("http://localhost:3000/api")).toBe("http://localhost:3000/api");
  expect(() => resolve("")).toThrow("path");
  expect(() => resolve("/api", "")).toThrow("base URL");
  expect(() => resolve("/api", "http://example.org?q=1")).toThrow("query");
  expect(() => resolve("/api", "http://user:pass@example.org")).toThrow("credentials");
  expect(() => resolve("file:///etc/hosts")).toThrow("HTTP");
});

test("adding another request preserves literal separators, comments, body whitespace and drafts", () => {
  const single = "# keep\nPOST https://example.org\n\n###\n### test\n\\###\n\n";
  const file = readHttpFile(single);
  expect(writeHttpFile(file)).toBe(single);
  file.requests.push(httpItem(emptyHttp(), "request-2"));
  expect(readHttpFile(writeHttpFile(file))).toEqual(file);
  file.requests.shift();
  expect(readHttpFile(writeHttpFile(file))).toEqual(file);
});

test("sending one section never executes its neighbors or mixes their private auth", async () => {
  const calls: string[] = [];
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(req) {
      calls.push(
        [
          req.method,
          new URL(req.url).pathname,
          req.headers.get("authorization") ?? "-",
          await req.text(),
        ].join(" "),
      );
      return Response.json({ ok: true });
    },
  });
  try {
    const source = collection
      .replace("https://example.com/", server.url.href)
      .replace("POST /", "# @auth bearer\nPOST /");
    await sendHttp(source, { requestId: "items" });
    await sendHttp(source, { requestId: "register", credential: "fixture" });
    await executeHttp(source);
    expect(calls).toEqual([
      "PUT /v1/someapi/items - a=b",
      'POST /v1/someapi/register Bearer fixture {"name":"foobar"}',
      "GET /v1/someapi/user - ",
    ]);
  } finally {
    server.stop(true);
  }
});

test("multi-word section titles cannot become part of a POST body", () => {
  const text =
    '### Create user\nPOST https://example.com/register\n\n{"a":1}\n\n### Update items\nPUT https://example.com/items\n\n{"b":2}';
  const file = readHttpFile(text);
  expect(file.requests.map((r) => r.id)).toEqual(["Create user", "Update items"]);
  expect(selectedHttp(file).body).toBe('{"a":1}\n');
  expect(writeHttpFile(file)).toBe(text);
});

test("rapid sends preserve sibling responses and bound retained history", () => {
  const key = {
    workspace: "local",
    path: "collection.http",
    environment: "default",
    response: { bytes: 100 },
  };
  const put = { ...key, requestId: "items" };
  const get = { ...key, requestId: "user" };
  const post = { ...key, requestId: "register" };
  const repeated = Array(40).fill(post);
  const recent = httpHistory([...repeated, put, get]);
  expect(recent).toEqual([...repeated.slice(0, 12), put, get]);
  const distinct = Array.from({ length: 100 }, (_, i) => ({ ...key, requestId: String(i) }));
  expect(httpHistory(distinct)).toEqual(distinct.slice(0, 12));
  const MiB = 1024 * 1024;
  const large = distinct.map((entry) => ({ ...entry, response: { bytes: MiB } }));
  expect(httpHistory(large)).toEqual(large.slice(0, 8));
  // The response just received stays, whatever its size.
  const huge = { ...put, response: { bytes: 9 * MiB } };
  expect(httpHistory([huge, get])).toEqual([huge]);
  // One that doesn't fit leaves room for smaller ones.
  const half = { ...get, response: { bytes: 5 * MiB } };
  expect(httpHistory([half, { ...half, requestId: "other" }, post])).toEqual([half, post]);
});
