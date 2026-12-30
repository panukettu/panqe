import { describe, expect, test } from "bun:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { EditorState, type ChangeSpec } from "@codemirror/state";
import { mayChangeFences } from "../src/mainview/fence-changes";
import { createFrameReader, createLanguageServer, findTsServer, frame } from "../src/bun/lsp";
import { maskFences } from "../src/shared/fences";

describe("LSP framing", () => {
  test("splits frames across chunk boundaries, multibyte text included", () => {
    const got: string[] = [];
    const read = createFrameReader((m) => got.push(m));
    const bytes = new TextEncoder().encode(frame('{"a":"ä€"}') + frame('{"b":1}'));
    for (let i = 0; i < bytes.length; i += 3) read(bytes.subarray(i, i + 3));
    expect(got).toEqual(['{"a":"ä€"}', '{"b":1}']);
  });

  test("reads frames whole, byte by byte, and in big split bodies; skips unknown headers", () => {
    const big = JSON.stringify({ items: "x€".repeat(300_000) });
    const stream = new TextEncoder().encode(
      `X-Junk: 1\r\n\r\n${frame('{"a":1}')}${frame(big)}${frame('{"b":2}')}`,
    );
    for (const size of [stream.length, 1, 4096]) {
      const got: string[] = [];
      const read = createFrameReader((m) => got.push(m));
      for (let i = 0; i < stream.length; i += size) read(stream.subarray(i, i + size));
      expect(got).toEqual(['{"a":1}', big, '{"b":2}']);
    }
  });

  test("handles empty and contiguous frames followed by a fragmented multibyte body", () => {
    const messages: string[] = [];
    const read = createFrameReader((message) => messages.push(message));
    const data = new TextEncoder().encode(frame("") + frame("one") + frame("ä€"));
    read(data.subarray(0, -1));
    read(data.subarray(-1));
    expect(messages).toEqual(["", "one", "ä€"]);
  });

  test("frame counts bytes, not characters", () => {
    expect(frame("€")).toBe("Content-Length: 3\r\n\r\n€");
  });
});

const binary = findTsServer(process.execPath, process.cwd());

/** Like @codemirror/lsp-client: answer the server's own requests with MethodNotFound. */
const serverWith = (
  onMessage: (message: string) => void,
  onExit: (reason: string) => void = () => {},
  hiddenMs?: number,
) => {
  const server = createLanguageServer({
    ...(hiddenMs !== undefined && { hiddenMs }),
    binary: () => binary,
    onMessage: (message) => {
      const parsed = JSON.parse(message) as { id?: number; method?: string };
      if (parsed.id !== undefined && parsed.method) {
        server.send(
          JSON.stringify({
            jsonrpc: "2.0",
            id: parsed.id,
            error: { code: -32601, message: "Method not implemented" },
          }),
        );
        return;
      }
      onMessage(message);
    },
    onExit,
  });
  return server;
};

describe("Markdown fences for the language server", () => {
  test("ordinary edits skip language detection unless an old or new marker can change", () => {
    const scan = (doc: string, changes: ChangeSpec) => {
      const state = EditorState.create({ doc });
      const tr = state.update({ changes });
      return mayChangeFences(state.doc, tr.newDoc, tr.changes);
    };
    expect(scan("~~~ts\nconst a = 1;\n~~~", { from: 6, insert: " " })).toBe(false);
    expect(scan("prose\ntext", { from: 1, insert: "`" })).toBe(false);
    expect(scan("  ``ts", { from: 2, insert: "`" })).toBe(true);
    expect(scan("```ts", { from: 5, insert: "x" })).toBe(true);
    expect(scan("   ~~~", { from: 0, insert: " " })).toBe(true);
    expect(scan("a```js", { from: 1, insert: "\n" })).toBe(true);
    expect(scan("a\n```js", { from: 1, to: 2 })).toBe(true);
    expect(
      scan("a\n~~~ts", [
        { from: 0, insert: "a" },
        { from: 2, to: 3 },
      ]),
    ).toBe(true);
  });

  test("masking keeps UTF-16 offsets, CRLFs in code, and unscoped exports", () => {
    const md = "🌿\r\n```ts\r\nexport const x = '🌿';\r\n```\r\n~~~js\r\nx;\r\n~~~";
    const masked = maskFences(md)!;
    expect(masked.text).toBe(
      "   \n      \nexport const x = '🌿';\r\n    \n{     \nx;\r\n}  \nexport {};\n",
    );
    expect(masked.text.indexOf("x;")).toBe(md.indexOf("x;"));
    expect(maskFences("```ts")?.text).toBe("{    \n}\nexport {};\n");
  });

  test("keeps fence code at its line and column and blanks the rest", () => {
    const md = "# T\n\n```ts\nconst a = 1;\n```\ntext\n  ```js\nimport x from 'y';\n  ```\n";
    const masked = maskFences(md)!;
    expect(masked.ext).toBe("ts");
    expect(masked.text.split("\n")).toEqual([
      "   ",
      "",
      "{    ",
      "const a = 1;",
      "}  ",
      "    ",
      "       ",
      "import x from 'y';",
      "     ",
      "",
      "export {};",
      "",
    ]);
    expect(maskFences("# no code\n```py\nx = 1\n```\n")).toBeUndefined();
  });

  test("closes an unclosed fence's block and picks tsx for JSX", () => {
    const masked = maskFences("```tsx\nconst e = <b />;\n")!;
    expect(masked.ext).toBe("tsx");
    expect(masked.text).toBe("{     \nconst e = <b />;\n\n}\nexport {};\n");
  });
});

/** A started server and a way to wait for the reply to a request id. */
const session = async (options: { initializationOptions?: unknown } = {}) => {
  const inbox: { id?: number; result?: unknown }[] = [];
  const server = serverWith((m) => inbox.push(JSON.parse(m) as { id?: number }));
  let nextId = 1;
  const request = async (method: string, params: unknown) => {
    const id = nextId++;
    server.send(JSON.stringify({ jsonrpc: "2.0", id, method, params }));
    for (let i = 0; i < 300; i++) {
      const found = inbox.find((m) => m.id === id && "result" in m);
      if (found) return found.result;
      await Bun.sleep(10);
    }
    throw new Error(`no reply to ${method}`);
  };
  const notify = (method: string, params: unknown) =>
    server.send(JSON.stringify({ jsonrpc: "2.0", method, params }));
  await request("initialize", {
    processId: null,
    rootUri: null,
    capabilities: {},
    ...options,
  });
  notify("initialized", {});
  const open = (uri: string, languageId: string, text: string) =>
    notify("textDocument/didOpen", { textDocument: { uri, languageId, version: 1, text } });
  const hover = async (uri: string, line: number, character: number) =>
    (
      (await request("textDocument/hover", {
        textDocument: { uri },
        position: { line, character },
      })) as { contents: { value: string } } | null
    )?.contents.value ?? "";
  return { open, hover, request, stop: () => server.stop() };
};

describe.skipIf(!binary)("TypeScript language server", () => {
  test("answers a hover with the inferred type", async () => {
    const { open, hover, stop } = await session();
    try {
      const uri = "file:///cloud/r2/panqe/scratch.ts";
      open(uri, "typescript", "const xs = [1, 2].map((n) => ({ n, s: String(n) }));\n");
      const value = await hover(uri, 0, 7);
      expect(value).toContain("const xs: {");
      expect(value).toContain("s: string;");
    } finally {
      stop();
    }
  });

  test("returns member completions and signature help for an open TypeScript document", async () => {
    const { open, request, stop } = await session();
    try {
      const uri = "file:///cloud/r2/panqe/scratch.ts";
      open(
        uri,
        "typescript",
        "const point = { longitude: 1 };\npoint.longitude;\nfunction f(value: number) {}\nf(1);",
      );
      const at = (line: number, character: number) => ({
        textDocument: { uri },
        position: { line, character },
      });
      const completions = await request("textDocument/completion", at(1, 6));
      expect(JSON.stringify(completions)).toContain('"label":"longitude"');
      const signatures = await request("textDocument/signatureHelp", at(3, 2));
      expect(JSON.stringify(signatures)).toContain("value: number");
    } finally {
      stop();
    }
  });

  test("hovers in Markdown fences: each fence has its own scope", async () => {
    const { open, hover, stop } = await session();
    try {
      const md = [
        "# Notes",
        "```ts",
        "const x = [1, 2].map(String);",
        "```",
        "Some prose with const words.",
        "```ts",
        "const x = { n: 1 };",
        "x;",
        "```",
      ].join("\n");
      const uri = "file:///tmp/panqe-notes/.notes.md.panqe.ts";
      open(uri, "typescript", maskFences(md)!.text);
      expect(await hover(uri, 2, 6)).toContain("const x: string[]");
      expect(await hover(uri, 7, 0)).toContain("const x: {");
      expect(await hover(uri, 4, 16)).toBe("");
    } finally {
      stop();
    }
  });

  test("after a crash, drops messages until a new client initializes", async () => {
    const exits: string[] = [];
    const inbox: string[] = [];
    const server = serverWith(
      (m) => inbox.push(m),
      (reason) => exits.push(reason),
    );
    const init = (id: number) =>
      JSON.stringify({
        jsonrpc: "2.0",
        id,
        method: "initialize",
        params: { processId: null, rootUri: null, capabilities: {} },
      });
    server.send(init(1));
    const waitFor = async (check: () => boolean) => {
      for (let i = 0; i < 300 && !check(); i++) await Bun.sleep(10);
      expect(check()).toBe(true);
    };
    await waitFor(() => inbox.some((m) => m.includes('"id":1')));
    server.send(JSON.stringify({ jsonrpc: "2.0", method: "initialized", params: {} }));
    // A shutdown + exit stands in for a crash.
    server.send(JSON.stringify({ jsonrpc: "2.0", id: 2, method: "shutdown" }));
    server.send(JSON.stringify({ jsonrpc: "2.0", method: "exit" }));
    await waitFor(() => exits.length === 1);
    inbox.length = 0;
    server.send(
      JSON.stringify({ jsonrpc: "2.0", id: 3, method: "textDocument/hover", params: {} }),
    );
    await Bun.sleep(100);
    expect(inbox).toEqual([]);
    server.send(init(4));
    await waitFor(() => inbox.some((m) => m.includes('"id":4')));
    server.stop();
  });
  test("stopped (turned off), it stays down until a new client initializes", async () => {
    const inbox: string[] = [];
    const exits: string[] = [];
    const server = serverWith(
      (m) => inbox.push(m),
      (reason) => exits.push(reason),
    );
    const waitFor = async (check: () => boolean) => {
      for (let i = 0; i < 300 && !check(); i++) await Bun.sleep(10);
      expect(check()).toBe(true);
    };
    const init = (id: number) =>
      JSON.stringify({
        jsonrpc: "2.0",
        id,
        method: "initialize",
        params: { processId: null, rootUri: null, capabilities: {} },
      });
    server.send(init(1));
    await waitFor(() => inbox.some((m) => m.includes('"id":1')));
    server.stop();
    inbox.length = 0;
    server.send(
      JSON.stringify({ jsonrpc: "2.0", id: 2, method: "textDocument/hover", params: {} }),
    );
    await Bun.sleep(100);
    expect(inbox).toEqual([]);
    expect(exits).toEqual([]);
    server.send(init(3));
    await waitFor(() => inbox.some((m) => m.includes('"id":3')));
    server.stop();
  });

  test("stops while the window is hidden and asks for a new client once it's shown", async () => {
    const inbox: string[] = [];
    const exits: string[] = [];
    const server = serverWith(
      (m) => inbox.push(m),
      (reason) => exits.push(reason),
      200,
    );
    const answered = async (id: number) => {
      server.send(
        JSON.stringify({
          jsonrpc: "2.0",
          id,
          method: "initialize",
          params: { processId: null, rootUri: null, capabilities: {} },
        }),
      );
      for (let i = 0; i < 300; i++) {
        if (inbox.some((m) => m.includes(`"id":${id}`))) return true;
        await Bun.sleep(10);
      }
      return false;
    };
    try {
      expect(await answered(1)).toBe(true);
      // A short visit to another app changes nothing.
      server.setHidden(true);
      await Bun.sleep(50);
      server.setHidden(false);
      await Bun.sleep(250);
      expect(exits).toEqual([]);
      expect(await answered(2)).toBe(true);
      server.setHidden(true);
      await Bun.sleep(300);
      expect(exits).toEqual([]);
      inbox.length = 0;
      server.send(JSON.stringify({ jsonrpc: "2.0", id: 3, method: "shutdown" }));
      await Bun.sleep(100);
      expect(inbox).toEqual([]);
      server.setHidden(false);
      expect(exits).toHaveLength(1);
      expect(await answered(4)).toBe(true);
      server.setHidden(false);
      expect(exits).toHaveLength(1);
    } finally {
      server.stop();
    }
  });

  test("suggests names from other files only with includeCompletionsForModuleExports", async () => {
    const root = await mkdtemp(join(tmpdir(), "panqe-lsp-"));
    try {
      await writeFile(join(root, "tsconfig.json"), "{}");
      await writeFile(join(root, "other.ts"), "export const exportedElsewhere = 1;\n");
      const text = "exportedE";
      await writeFile(join(root, "main.ts"), text);
      const uri = pathToFileURL(join(root, "main.ts")).href;
      const suggested = async (includeCompletionsForModuleExports: boolean) => {
        const { open, request, stop } = await session({
          initializationOptions: { userPreferences: { includeCompletionsForModuleExports } },
        });
        try {
          open(uri, "typescript", text);
          const reply = await request("textDocument/completion", {
            textDocument: { uri },
            position: { line: 0, character: text.length },
          });
          return JSON.stringify(reply).includes('"exportedElsewhere"');
        } finally {
          stop();
        }
      };
      expect(await Promise.all([suggested(true), suggested(false)])).toEqual([true, false]);
    } finally {
      await rm(root, { recursive: true });
    }
  });
});
