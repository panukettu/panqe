import { describe, expect, test } from "bun:test";
import { executeHttp, sendHttp } from "../src/bun/http";
import { emptyHttp, isHttp, prepareHttp, readHttp, writeHttp } from "../src/shared/http";
import { exportCurl, importCurl } from "../src/shared/http-curl";

describe(".http documents", () => {
  test("opens empty files and preserves drafts and environment selection through the saver format", () => {
    expect(isHttp("scratch.HTTP")).toBe(true);
    expect(isHttp("scratch.http.md")).toBe(false);
    expect(readHttp("")).toEqual(emptyHttp());
    const draft = {
      ...emptyHttp(),
      comments: ["# demo"],
      environment: "test",
      environments: { default: "", test: "base=http://localhost\nname=Test\n" },
      params: "q={{name}}\nq=two\n",
      headers: "Content-Type: application/json\n\nX-Test: value\n",
      assertions: "status = 201\n",
      body: "\nhello\n\n# @env untouched\n",
    };
    expect(readHttp(writeHttp(draft))).toEqual(draft);
    expect(readHttp(writeHttp(draft).replaceAll("\n", "\r\n"))).toEqual(draft);
    expect(() => readHttp("# @env dev\n# @use prod\nGET http://localhost")).toThrow("environment");
  });

  test("request line versions and blank GET/HEAD bodies are ignored without trimming other bodies", () => {
    for (const method of ["GET", "HEAD"]) {
      for (const version of ["HTTP/1.0", "HTTP/1.1", "HTTP/2", "HTTP/3"]) {
        const doc = readHttp(`${method} http://localhost/HTTP/1.1?q=x ${version}  \r\n\r\n \t\r\n`);
        expect(doc.url).toBe("http://localhost/HTTP/1.1?q=x");
        expect(prepareHttp(doc).body).toBe("");
        expect(() => prepareHttp({ ...doc, body: " x " })).toThrow("cannot send a body");
      }
    }
    expect(prepareHttp(readHttp("POST http://localhost\n\n \n")).body).toBe(" \n");
  });

  test("invalid inputs and missing values fail before any fetch", () => {
    for (const source of [
      "GET file:///tmp/example",
      "GET https://user:pass@localhost/",
      "GET http://localhost/{{missing}}",
      "GET http://localhost/{{previous.body.foo}}",
      "GET http://localhost/\nHost: elsewhere",
      "GET http://localhost/\n\nunexpected",
      "# @auth bearer\nGET http://localhost",
      "# @param invalid\nGET http://localhost",
      "# @assert unknown\nGET http://localhost",
    ])
      expect(() => prepareHttp(readHttp(source))).toThrow();
  });

  test("cURL rejects shell expansions and preserves quoted or escaped literals", () => {
    for (const argument of ["$'a\\nb'", '"$VAR"', "$VAR", "${VAR}", '"$(whoami)"', '"`whoami`"'])
      expect(() => importCurl("curl http://localhost -d " + argument)).toThrow();
    expect(importCurl(`curl http://localhost -d '$VAR' -d "\\$VAR"`).request.body).toBe(
      "$VAR&$VAR",
    );
  });

  test("HEAD and bodies round-trip through cURL without URL.parse", () => {
    const descriptor = Object.getOwnPropertyDescriptor(URL, "parse");
    try {
      Reflect.deleteProperty(URL, "parse");
      const head = exportCurl(readHttp("HEAD http://localhost/ HTTP/1.1\n\n\n"));
      expect(head).toContain("--head");
      expect(head).not.toContain("-X HEAD");
      expect(importCurl(head).request.method).toBe("HEAD");
      expect(importCurl("curl -I http://localhost").request.method).toBe("HEAD");
      const doc = readHttp("PATCH http://localhost/\n\n@it's $5");
      const command = exportCurl(doc);
      expect(command).toContain("-H 'Content-Type:'");
      expect(importCurl(command).request).toEqual(doc);
      const typed = { ...doc, headers: "content-type: text/plain" };
      expect(importCurl(exportCurl(typed)).request).toEqual(typed);
      expect(importCurl("curl -d foo http://localhost").request.headers).toContain(
        "application/x-www-form-urlencoded",
      );
    } finally {
      if (descriptor) Object.defineProperty(URL, "parse", descriptor);
    }
  });

  test("cURL parses quoted literals without a shell, keeps credentials private and round-trips the body", () => {
    const { request, credential } = importCurl(
      'curl -XPUT \'http://localhost/path?q=1&b=2\' \\\n -H \'Authorization: Bearer private\' --json "{\\"name\\":\\"O\'Neil\\"}"',
    );
    expect(request.auth).toBe("bearer");
    expect(credential).toBe("private");
    expect(writeHttp(request)).not.toContain("private");
    const exported = exportCurl(request);
    expect(exported).not.toContain("private");
    expect(importCurl(exported).request.body).toBe(`{"name":"O'Neil"}`);
    expect(importCurl(exported).request.method).toBe("PUT");
    expect(importCurl("curl http://localhost -u 'me:p w'").credential).toBe("me:p w");
    expect(importCurl("curl http://localhost -H 'X-API-Key: secret'").credential).toBe("secret");
    expect(importCurl("curl http://localhost -H 'Authorization: Basic bWU6cHc='").credential).toBe(
      "me:pw",
    );
    for (const command of [
      "curl -d @file http://localhost",
      "curl http://localhost; echo no",
      "curl http://localhost -H 'Cookie: x'",
      "curl -H 'X-Test: x\nAuthorization: secret' http://localhost",
      "curl -L http://localhost",
      "curl http://localhost http://localhost",
    ])
      expect(() => importCurl(command)).toThrow();
  });
});

test("scripts, assertions and chained requests see exact integer IDs and every cookie", async () => {
  const cookies = ["first=1; Expires=Wed, 21 Oct 2037 07:28:00 GMT", "second=2; HttpOnly"];
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch(request) {
      const path = new URL(request.url).pathname;
      if (path !== "/") return Response.json({ path, type: request.headers.get("content-type") });
      const headers = new Headers({ "content-type": "application/json" });
      for (const cookie of cookies) headers.append("Set-Cookie", cookie);
      return new Response(
        '{"id":9223372036854775807,"items":[-9007199254740993,9007199254740991,1.25,1e20]}',
        { headers },
      );
    },
  });
  try {
    const response = await executeHttp(`# @assert body.id = 9223372036854775807
# @assert headers.set-cookie contains first=1
# @assert headers.set-cookie contains second=2
GET ${server.url} HTTP/1.1\n\n\n`);
    expect(response.body).toEqual({
      id: "9223372036854775807",
      items: ["-9007199254740993", Number.MAX_SAFE_INTEGER, 1.25, 1e20],
    });
    expect(response.headers["set-cookie"]).toBe(cookies.join("\n"));
    expect(response.assertions.map(({ passed }) => passed)).toEqual([true, true, true]);
    const chained = await sendHttp(`POST ${server.url}{{previous.body.id}}\n\nplain`, {
      previous: response,
    });
    expect(chained.body).toEqual({ path: "/9223372036854775807", type: null });
  } finally {
    server.stop(true);
  }
});

test("standalone executor and playground use real loopback requests, including chaining, private auth and checks", async () => {
  let calls = 0;
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(request) {
      calls++;
      const url = new URL(request.url);
      if (url.pathname === "/redirect") return Response.redirect(url.origin + "/next");
      if (url.pathname === "/large") return new Response("x".repeat(1024 * 1024 + 1));
      if (url.pathname === "/text") return new Response("not JSON", { status: 418 });
      return Response.json(
        {
          id: 12,
          items: [{ name: "test" }],
          method: request.method,
          path: url.pathname,
          query: url.searchParams.getAll("name"),
          body: await request.text(),
          header: request.headers.get("x-test"),
          auth: request.headers.get("authorization") ?? request.headers.get("x-api-key"),
        },
        { status: 201, headers: { "X-Request": "fixture" } },
      );
    },
  });
  const base = `http://127.0.0.1:${server.port}`;
  try {
    const first = await executeHttp(`# @use dev
# @env other
# @var base=invalid
# @env dev
# @var base=${base}
# @var name=A & B
# @param name={{name}}
# @assert status = 201
# @assert headers.Content-Type contains json
# @assert body.items.0.name = test
# @assert body.missing = missing
POST {{base}}/start?name=first
X-Test: {{name}}

Hello {{name}}`);
    expect(first.body).toMatchObject({
      method: "POST",
      query: ["first", "A & B"],
      body: "Hello A & B",
      header: "A & B",
    });
    expect(first.status).toBe(201);
    expect(first.headers["x-request"]).toBe("fixture");
    expect(first.elapsedMs).toBeGreaterThanOrEqual(0);
    expect(first.bytes).toBeGreaterThan(0);
    expect(first.assertions.map((check) => check.passed)).toEqual([true, true, true, false]);
    const second = await sendHttp(
      `# @auth bearer
GET ${base}/{{previous.body.id}}
X-Test: {{previous.headers.x-request}}-{{previous.status}}`,
      { previous: first, credential: "private" },
    );
    expect(second.body).toMatchObject({
      path: "/12",
      header: "fixture-201",
      auth: "Bearer private",
    });
    const basic = await sendHttp(`# @auth basic\nGET ${base}`, { credential: "user:pass" });
    expect(basic.body).toMatchObject({ auth: "Basic " + btoa("user:pass") });
    const key = await sendHttp(`# @auth api-key\nGET ${base}`, { credential: "key" });
    expect(key.body).toMatchObject({ auth: "key" });
    expect(await executeHttp(`GET ${base}/text`)).toMatchObject({ body: "not JSON", status: 418 });
    expect((await executeHttp(`GET ${base}/redirect`)).status).toBe(302);
    await expect(executeHttp(`GET ${base}/large`)).rejects.toThrow("1 MiB");
    await expect(executeHttp(`# @assert bad\nGET ${base}`)).rejects.toThrow("assertion");
    expect(calls).toBe(7);
  } finally {
    server.stop(true);
  }
});
