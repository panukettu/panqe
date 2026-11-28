import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtemp, readdir, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createRunner } from "../src/bun/runner";
import type { RunExit, RunOutput } from "../src/shared/types";

let dir: string;
beforeEach(async () => {
  dir = await realpath(await mkdtemp(join(tmpdir(), "panqe-run-test-")));
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

const setup = () => {
  const output: RunOutput[] = [];
  const exits: RunExit[] = [];
  const runner = createRunner({ output: (o) => output.push(o), exit: (e) => exits.push(e) });
  const text = (stream: RunOutput["stream"]) =>
    output
      .filter((o) => o.stream === stream)
      .map((o) => o.text)
      .join("");
  return { runner, output, exits, text };
};

describe("runner", () => {
  test("runs a saved TypeScript file in its folder: stdout, stderr and the exit code", async () => {
    const path = join(dir, "a.ts");
    const source = `const n: number = 2;\nconsole.log("out", n, process.cwd());\nconsole.error("err");\nprocess.exit(3);\n`;
    await Bun.write(path, source);
    const { runner, exits, text } = setup();
    await (
      await runner.run(1, path, source, true)
    ).done;
    expect(text("stdout")).toBe(`out 2 ${dir}\n`);
    expect(text("stderr")).toBe("err\n");
    expect(exits).toEqual([{ id: 1, code: 3, signal: null, ms: expect.any(Number) }]);
  });

  test("unsaved text runs from a hidden copy beside the file, removed afterwards", async () => {
    const path = join(dir, "b.tsx");
    await Bun.write(path, "console.log('saved')");
    await Bun.write(join(dir, "dep.ts"), "export const dep = 'imported';");
    const { runner, text } = setup();
    const edited = "import { dep } from './dep';\nconsole.log('unsaved', dep, import.meta.file);";
    await (
      await runner.run(2, path, edited, true)
    ).done;
    expect(text("stdout")).toMatch(/^unsaved imported \.b\.panqe-run-2-[a-f0-9-]+\.tsx\n$/);
    expect((await readdir(dir)).sort()).toEqual(["b.tsx", "dep.ts"]);
  });

  test("cloud text runs from a temp folder; a thrown error ends in stderr and exit 1", async () => {
    const { runner, exits, text } = setup();
    await (
      await runner.run(3, "/cloud/gdrive/panqe/c.mjs", "throw new Error('boom')", false)
    ).done;
    expect(text("stderr")).toContain("boom");
    expect(exits[0]?.code).toBe(1);
  });

  test("stop ends the run with a signal; only runnable files run", async () => {
    const path = join(dir, "slow.js");
    const { runner, exits } = setup();
    const { done } = await runner.run(4, path, "setInterval(() => {}, 1000)", true);
    runner.stop();
    await done;
    expect(exits[0]).toMatchObject({ id: 4, code: null, signal: "SIGTERM" });
    await expect(runner.run(5, join(dir, "notes.md"), "# hi", true)).rejects.toThrow(
      "notes.md doesn't run",
    );
  });

  test("runs a Markdown fenced block with an explicit extension beside the local file", async () => {
    const md = join(dir, "scratch.md");
    await Bun.write(md, "# scratch\n```ts\nconsole.log(1)\n```\n");
    await Bun.write(join(dir, "helper.ts"), "export const val = 99;");
    const { runner, exits, text } = setup();
    await (
      await runner.run(
        6,
        md,
        "import { val } from './helper';\nconst n: number = val;\nconsole.log('fence', n);",
        true,
        "ts",
      )
    ).done;
    expect(text("stdout")).toBe("fence 99\n");
    expect(exits[0]?.code).toBe(0);
    expect((await readdir(dir)).sort()).toEqual(["helper.ts", "scratch.md"]);
  });
});

test("only the latest concurrent start launches, and stop cancels preparation", async () => {
  const { runner, exits, text } = setup();
  const source = "console.log('ran'); setTimeout(() => {}, 1500)";
  try {
    const jobs = await Promise.all([
      runner.run(100, join(dir, "a.js"), source, true),
      runner.run(101, join(dir, "b.js"), source, true),
    ]);
    runner.stop();
    await Promise.all(jobs.map((job) => job.done));
    expect(exits.map((e) => e.id).sort()).toEqual([100, 101]);
    expect(exits.every((e) => e.signal === "SIGTERM")).toBe(true);
    expect(text("stdout").split("ran").length - 1).toBeLessThanOrEqual(1);
    const pending = runner.run(102, join(dir, "c.js"), source, true);
    runner.stop();
    await (
      await pending
    ).done;
    expect(exits.at(-1)).toMatchObject({ id: 102, signal: "SIGTERM" });
    expect(await readdir(dir)).toEqual([]);
  } finally {
    runner.stop();
  }
});

test("spawn failure removes the prepared file", async () => {
  const runner = createRunner({ output: () => {}, exit: () => {} }, join(dir, "missing-bun"));
  await expect(runner.run(103, join(dir, "a.js"), "", true)).rejects.toThrow();
  expect(await readdir(dir)).toEqual([]);
});

test("stop escalates when a script ignores SIGTERM", async () => {
  const ready = Promise.withResolvers<void>();
  const runner = createRunner({ output: () => ready.resolve(), exit: () => {} });
  try {
    const job = await runner.run(
      104,
      join(dir, "ignore.js"),
      "process.on('SIGTERM', () => {}); console.log('ready'); setInterval(() => {}, 1000)",
      true,
    );
    await ready.promise;
    runner.stop();
    await job.done;
    expect(await readdir(dir)).toEqual([]);
  } finally {
    runner.stop();
  }
});

test("shutdown waits for preparation cancellation and temporary-file cleanup", async () => {
  const { runner, exits } = setup();
  const launch = runner.run(105, join(dir, "shutdown.js"), "setInterval(() => {}, 1000)", true);
  const shutdown = runner.shutdown();
  await expect(runner.run(107, join(dir, "late.js"), "", true)).rejects.toThrow("shutting down");
  await shutdown;
  await (
    await launch
  ).done;
  expect(exits).toHaveLength(1);
  expect(exits[0]?.signal).toBe("SIGTERM");
  expect(await readdir(dir)).toEqual([]);
});

test.skipIf(process.platform === "win32")(
  "shutdown stops descendants that inherit the run's process group",
  async () => {
    const ready = Promise.withResolvers<void>();
    const output: string[] = [];
    const runner = createRunner({
      output: (chunk) => {
        output.push(chunk.text);
        if (output.join("").includes("descendant")) ready.resolve();
      },
      exit: () => {},
    });
    const source = `process.on('SIGTERM', () => {}); Bun.spawn([process.execPath, '-e', "process.on('SIGTERM', () => {}); console.log('descendant'); setInterval(() => {}, 1000)"], {stdout:'inherit', stderr:'inherit'}); setInterval(() => {}, 1000);`;
    try {
      const job = await runner.run(106, join(dir, "tree.js"), source, true);
      await ready.promise;
      await runner.shutdown();
      await job.done;
      expect(await readdir(dir)).toEqual([]);
    } finally {
      await runner.shutdown();
    }
  },
);
