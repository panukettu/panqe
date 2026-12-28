import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtemp, readdir, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { checkCode } from "../src/bun/checker";
import { createRunner } from "../src/bun/runner";
import type { BlockResult, RunExit, RunOutput, ScriptHost } from "../src/shared/types";

let dir: string;
let path: string;
beforeEach(async () => {
  dir = await realpath(await mkdtemp(join(tmpdir(), "panqe-dynamic-test-")));
  path = join(dir, "notes.md");
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

const setup = (overrides: Partial<ScriptHost> = {}) => {
  const output: RunOutput[] = [];
  const exits: RunExit[] = [];
  const results: BlockResult[] = [];
  const calls: string[] = [];
  const host: ScriptHost = {
    read: async (doc, file) => {
      calls.push(`read ${doc} ${file}`);
      if (file === "missing.md") throw new Error("missing.md doesn't exist.");
      return `saved ${file}`;
    },
    list: async (_doc, folder) => [{ name: folder || "root", dir: true }],
    tasks: async () => [
      {
        name: "work",
        mainFile: "tasks/work/work.md",
        files: [],
        tasks: [
          {
            name: "ship",
            done: true,
            mainFile: "tasks/work/ship/ship.md",
            files: [],
            subtasks: [],
          },
        ],
      },
    ],
    http: async (source) => ({ body: { source }, status: 201, headers: { a: "b" } }),
    ...overrides,
  };
  const runner = createRunner(
    { output: (o) => output.push(o), exit: (e) => exits.push(e), block: (r) => results.push(r) },
    process.execPath,
    host,
  );
  const block = (name: string, code: string) => ({
    name,
    code,
    ext: "ts",
    lang: "ts",
    startLine: 2,
  });
  const runBlocks = async (...blocks: ReturnType<typeof block>[]) => {
    await (
      await runner.runAll(1, path, blocks, true)
    ).done;
    return results.map(({ outcome }) => outcome);
  };
  const text = (stream: RunOutput["stream"]) =>
    output
      .filter((o) => o.stream === stream)
      .map((o) => o.text)
      .join("");
  return { runner, block, runBlocks, text, exits, results, calls };
};

describe("named Markdown blocks", () => {
  test("awaits promises in nested arrays and reports rejected items", async () => {
    const { block, runBlocks } = setup();
    expect(
      await runBlocks(
        block("array", 'export default [panqe.files.read("one.md"), [Promise.resolve(2n)]]'),
        block("failure", 'export default [Promise.reject(new Error("array item failed"))]'),
      ),
    ).toEqual([
      { ok: true, value: ["saved one.md", ["2"]] },
      { ok: false, error: "array item failed" },
    ]);
  });

  for (const detached of [false, true]) {
    const group = detached ? "a separate group" : "the block's group";
    test.skipIf(process.platform === "win32")(
      `inherited output pipes in ${group} do not delay the next block`,
      async () => {
        const { block, runBlocks, exits, text } = setup();
        const [parent, next] = await runBlocks(
          block(
            "parent",
            `const child = Bun.spawn(["/bin/sleep", "3"], {
  detached: ${detached}, stdout: "inherit", stderr: "inherit"
});
child.unref();
console.log("before exit");
export default child.pid;`,
          ),
          block("next", "export default 2"),
        );
        if (!parent?.ok) throw new Error("no child pid");
        const pid = Number(parent.value);
        try {
          expect(exits[0]?.ms).toBeLessThan(2000);
          expect(exits[0]?.code).toBe(0);
          expect(next).toEqual({ ok: true, value: 2 });
          expect(text("stdout")).toContain("before exit");
          expect(await readdir(dir)).toEqual([]);
          if (detached) expect(process.kill(pid, 0)).toBe(true);
          else expect(() => process.kill(pid, 0)).toThrow();
        } finally {
          if (detached) {
            try {
              process.kill(pid, "SIGTERM");
            } catch {
              // Already exited.
            }
          }
        }
      },
    );
  }

  test("report their default export as data, with relative imports, and leave no files", async () => {
    await Bun.write(join(dir, "dep.ts"), "export const items = [1, 2];");
    const { block, runBlocks, exits, text } = setup();
    const outcomes = await runBlocks(
      block(
        "users",
        `import { items } from "./dep";
console.log("log");
setInterval(() => {}, 1000);
export default { items, total: items.length, at: new Date(0), big: 10n, map: new Map([["k", new Set([1])]]) };`,
      ),
      block("lazy", `export default async () => new Blob(["x"], { type: "image/png" });`),
    );
    expect(outcomes).toEqual([
      {
        ok: true,
        value: {
          items: [1, 2],
          total: 2,
          at: "1970-01-01T00:00:00.000Z",
          big: "10",
          map: { k: [1] },
        },
      },
      { ok: true, value: "data:image/png;base64,eA==" },
    ]);
    expect(exits).toMatchObject([{ code: 0, signal: null }]);
    expect(text("stdout")).toContain("log\n");
    expect(await readdir(dir)).toEqual(["dep.ts"]);
  });

  test("a failing block reports why and the next one still runs", async () => {
    const { block, runBlocks, exits, text } = setup();
    const outcomes = await runBlocks(
      block("a", `throw new Error("boom")`),
      block("b", `export const x = 1;`),
      block("c", `const o: any = {}; o.o = o; export default o;`),
      block("d", `process.exit(4)`),
      block("e", `export default "x".repeat(2_000_001)`),
      block("f", `export default undefined`),
    );
    expect(outcomes).toEqual([
      { ok: false, error: "boom" },
      { ok: false, error: "the block has no `export default`." },
      { ok: false, error: "the default export has a circular reference." },
      { ok: false, error: "exited with code 4 before returning a value." },
      { ok: false, error: "the default export is over 2 MB as JSON." },
      { ok: true, value: null },
    ]);
    expect(exits[0]?.code).toBe(1);
    expect(text("stderr")).toContain("boom");
  });

  test("panqe reaches saved requests, workspace files and tasks, even behind a proxy", async () => {
    const previous = process.env["HTTP_PROXY"];
    process.env["HTTP_PROXY"] = process.env["http_proxy"] = "http://127.0.0.1:1";
    try {
      const { block, runBlocks, calls } = setup();
      const outcomes = await runBlocks(
        block(
          "all",
          `const fails = async (run: () => Promise<unknown>) => run().then(() => "no error", (e) => e.message);
export default {
  http: await panqe.http("users.http"),
  text: await panqe.files.read("a/b.md"),
  root: await panqe.files.list(),
  tasks: (await panqe.tasks.list())[0].tasks[0].done,
  task: await panqe.tasks.read("work", "ship"),
  errors: [
    await fails(() => panqe.http("users.txt")),
    await fails(() => panqe.files.read("missing.md")),
    await fails(() => panqe.tasks.read("work", "nope")),
  ],
};`,
        ),
      );
      expect(outcomes).toEqual([
        {
          ok: true,
          value: {
            http: { body: { source: "saved users.http" }, status: 201, headers: { a: "b" } },
            text: "saved a/b.md",
            root: [{ name: "root", dir: true }],
            tasks: true,
            task: "saved tasks/work/ship/ship.md",
            errors: [
              "users.txt isn't a .http file.",
              "missing.md doesn't exist.",
              'no task "nope" in "work".',
            ],
          },
        },
      ]);
      expect(calls[0]).toBe(`read ${path} users.http`);
    } finally {
      delete process.env["http_proxy"];
      if (previous === undefined) delete process.env["HTTP_PROXY"];
      else process.env["HTTP_PROXY"] = previous;
    }
  });

  test("stopping mid-request ends the run without a result", async () => {
    let called = () => {};
    const reached = new Promise<void>((resolve) => (called = resolve));
    const { runner, block, results, exits } = setup({
      http: () => {
        called();
        return new Promise(() => {});
      },
    });
    const { done } = await runner.runAll(
      1,
      path,
      [block("slow", `export default await panqe.http("slow.http")`)],
      true,
    );
    await reached;
    runner.stop();
    await done;
    expect(results).toEqual([]);
    expect(exits).toMatchObject([{ code: null, signal: "SIGTERM" }]);
  });

  test("ordinary scripts and tests keep running as before, with panqe available", async () => {
    const { runner, text, exits, results } = setup();
    await (
      await runner.run(
        1,
        path,
        `console.log(import.meta.main, process.argv.length, process.env.PANQE_API_SOCKET, await panqe.files.read("x.md"));`,
        true,
        "ts",
      )
    ).done;
    expect(text("stdout")).toBe("true 2 undefined saved x.md\n");
    await (
      await runner.run(
        2,
        path,
        `import { test, expect } from "bun:test"; test("reads", async () => { expect(await panqe.files.read("x")).toBe("saved x"); });`,
        true,
        "ts",
      )
    ).done;
    expect(text("stderr")).toContain("1 pass");
    expect(exits.map(({ code }) => code)).toEqual([0, 0]);
    expect(results).toEqual([]);
  });

  test("type-checking a block knows the panqe global", async () => {
    const check = (code: string) =>
      checkCode({ path, content: `\`\`\`ts #a\n${code}\n\`\`\`\n`, local: true, cursorOffset: 0 });
    const good = await check(`export default (await panqe.http<{ n: number }>("a.http")).body.n;`);
    expect(good).toMatchObject({ ok: true, diagnostics: "" });
    const bad = await check(`export default await panqe.files.read(1);`);
    expect(bad.errors).toBe(1);
    expect(bad.diagnostics).toContain("notes.md(2,");
    expect(await readdir(dir)).toEqual([]);
  }, 30_000);
});
