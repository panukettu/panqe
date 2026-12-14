import { describe, expect, test } from "bun:test";
import { createFrameReader, createLanguageServer, findTsServer, frame } from "../src/bun/lsp";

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

  test("frame counts bytes, not characters", () => {
    expect(frame("€")).toBe("Content-Length: 3\r\n\r\n€");
  });
});

const binary = findTsServer(process.execPath, process.cwd());

/** Like @codemirror/lsp-client: answer the server's own requests with MethodNotFound. */
const serverWith = (
  onMessage: (message: string) => void,
  onExit: (reason: string) => void = () => {},
) => {
  const server = createLanguageServer({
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

describe.skipIf(!binary)("TypeScript language server", () => {
  test("answers a hover with the inferred type", async () => {
    const inbox: { id?: number; result?: unknown }[] = [];
    const server = serverWith((m) => inbox.push(JSON.parse(m) as { id?: number }));
    const reply = async (id: number) => {
      for (let i = 0; i < 200; i++) {
        const found = inbox.find((m) => m.id === id && "result" in m);
        if (found) return found.result;
        await Bun.sleep(10);
      }
      throw new Error(`no reply to ${id}`);
    };
    try {
      server.send(
        JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "initialize",
          params: { processId: null, rootUri: null, capabilities: {} },
        }),
      );
      await reply(1);
      server.send(JSON.stringify({ jsonrpc: "2.0", method: "initialized", params: {} }));
      const uri = "file:///cloud/r2/panqe/scratch.ts";
      server.send(
        JSON.stringify({
          jsonrpc: "2.0",
          method: "textDocument/didOpen",
          params: {
            textDocument: {
              uri,
              languageId: "typescript",
              version: 1,
              text: "const xs = [1, 2].map((n) => ({ n, s: String(n) }));\n",
            },
          },
        }),
      );
      server.send(
        JSON.stringify({
          jsonrpc: "2.0",
          id: 2,
          method: "textDocument/hover",
          params: { textDocument: { uri }, position: { line: 0, character: 7 } },
        }),
      );
      const hover = (await reply(2)) as { contents: { value: string } };
      expect(hover.contents.value).toContain("const xs: {");
      expect(hover.contents.value).toContain("s: string;");
    } finally {
      server.stop();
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
});
