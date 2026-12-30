import { existsSync } from "node:fs";
import { dirname, resolve } from "node:path";

/**
 * TypeScript's native language server (`tsc --lsp --stdio`, TypeScript 7)
 * for the editor's hovers, completions and signature help. The webview's
 * @codemirror/lsp-client speaks JSON-RPC; this side only adds and strips the
 * LSP `Content-Length` framing and keeps one server process.
 */

const HEADER_END = new TextEncoder().encode("\r\n\r\n");

const indexOf = (haystack: Uint8Array, needle: Uint8Array, from = 0) => {
  outer: for (let i = from; i <= haystack.length - needle.length; i++) {
    for (let j = 0; j < needle.length; j++) if (haystack[i + j] !== needle[j]) continue outer;
    return i;
  }
  return -1;
};

/**
 * Split a byte stream of `Content-Length`-framed messages into JSON strings.
 * Decode contiguous bodies in place. Only fragmented bodies need a buffer.
 */
export const createFrameReader = (onMessage: (message: string) => void) => {
  let head = new Uint8Array(0);
  let body: Uint8Array | undefined;
  let filled = 0;
  const decoder = new TextDecoder();
  return (chunk: Uint8Array) => {
    let data = chunk;
    while (data.length) {
      if (body) {
        const n = Math.min(body.length - filled, data.length);
        body.set(data.subarray(0, n), filled);
        filled += n;
        data = data.subarray(n);
        if (filled === body.length) {
          const message = decoder.decode(body);
          body = undefined;
          onMessage(message);
        }
        continue;
      }
      let joined = data;
      if (head.length) {
        joined = new Uint8Array(head.length + data.length);
        joined.set(head);
        joined.set(data, head.length);
      }
      const headerEnd = indexOf(joined, HEADER_END, Math.max(0, head.length - HEADER_END.length));
      if (headerEnd === -1) {
        head = joined.slice();
        return;
      }
      head = new Uint8Array(0);
      const header = decoder.decode(joined.subarray(0, headerEnd));
      data = joined.subarray(headerEnd + HEADER_END.length);
      const length = Number(/content-length:\s*(\d+)/i.exec(header)?.[1]);
      // Not a frame we understand: the header is dropped and reading resyncs.
      if (!Number.isFinite(length)) continue;
      if (length <= data.length) {
        onMessage(decoder.decode(data.subarray(0, length)));
        data = data.subarray(length);
        continue;
      }
      body = new Uint8Array(length);
      filled = 0;
    }
  };
};

export const frame = (message: string) =>
  `Content-Length: ${Buffer.byteLength(message, "utf8")}\r\n\r\n${message}`;

/** The bundled `tsc` (app build), else the one in node_modules (tests, `bun src/bun/index.ts`). */
export const findTsServer = (execPath: string, projectRoot: string): string | undefined =>
  [
    resolve(dirname(execPath), "../Resources/app/typescript/tsc"),
    resolve(projectRoot, "node_modules/@typescript/typescript-darwin-arm64/lib/tsc"),
  ].find((path) => existsSync(path));

/** Restarts allowed after crashes before the server stays off for this run. */
const MAX_RESTARTS = 5;

const isInitialize = (message: string) => {
  try {
    return (JSON.parse(message) as { method?: unknown }).method === "initialize";
  } catch {
    return false;
  }
};

/**
 * One language server process, started on the first message. When it exits,
 * `onExit` lets the webview start a fresh client; until that client's
 * `initialize` arrives, the old client's messages are dropped. A new client
 * always gets a new process.
 */
export const createLanguageServer = (opts: {
  binary: () => string | undefined;
  onMessage: (message: string) => void;
  onExit: (reason: string) => void;
  /** Stop the server once the window has been hidden this long. `onExit` follows when it's shown again. */
  hiddenMs?: number;
}) => {
  let child: ReturnType<typeof Bun.spawn<"pipe", "pipe", "pipe">> | undefined;
  let needsInitialize = false;
  let exits = 0;
  let hidden = false;
  /** Stopped while hidden: the webview needs a new client once it's visible. */
  let asleep = false;
  let sleepTimer: ReturnType<typeof setTimeout> | undefined;

  const stop = () => {
    clearTimeout(sleepTimer);
    asleep = false;
    const proc = child;
    child = undefined;
    needsInitialize = true;
    proc?.kill();
  };
  const sleepWhenHidden = () => {
    clearTimeout(sleepTimer);
    if (!hidden || !child || opts.hiddenMs === undefined) return;
    sleepTimer = setTimeout(() => {
      stop();
      asleep = true;
    }, opts.hiddenMs);
  };

  const start = () => {
    const binary = opts.binary();
    if (!binary) throw new Error("TypeScript's language server isn't bundled with this build.");
    const proc = Bun.spawn([binary, "--lsp", "--stdio"], {
      // Tune only the Go-based server. On small scratchpads, tighter limits
      // raised CPU time and delayed completions (see benchmark/footprint.md).
      env: { ...process.env, GOGC: process.env["GOGC"] ?? "35" },
      stdin: "pipe",
      stdout: "pipe",
      stderr: "pipe",
    });
    child = proc;
    asleep = false;
    sleepWhenHidden();
    const read = createFrameReader(opts.onMessage);
    void (async () => {
      for await (const chunk of proc.stdout) if (child === proc) read(chunk);
    })();
    void (async () => {
      const decoder = new TextDecoder();
      for await (const chunk of proc.stderr) {
        const text = decoder.decode(chunk).trim();
        if (text) console.error(`tsc --lsp: ${text}`);
      }
    })();
    void proc.exited.then((code) => {
      if (child !== proc) return;
      clearTimeout(sleepTimer);
      child = undefined;
      needsInitialize = true;
      exits += 1;
      opts.onExit(`TypeScript language server exited (${code ?? "signal"})`);
    });
    return proc;
  };

  return {
    send: (message: string) => {
      // Only look for the method near the start: document text can be large.
      if (child && message.slice(0, 200).includes('"initialize"') && isInitialize(message)) stop();
      if (!child) {
        if (needsInitialize && !isInitialize(message)) return;
        if (exits > MAX_RESTARTS) return;
      }
      needsInitialize = false;
      const proc = child ?? start();
      proc.stdin.write(frame(message));
      void proc.stdin.flush();
    },
    /** Stop the server; only a new client's `initialize` starts it again. */
    stop,
    setHidden: (next: boolean) => {
      hidden = next;
      sleepWhenHidden();
      if (hidden || !asleep) return;
      asleep = false;
      opts.onExit("TypeScript language server stopped while the window was hidden");
    },
  };
};
