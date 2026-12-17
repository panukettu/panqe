import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtemp, readdir, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createRunner, usesBunTest } from "../src/bun/runner";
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

  test("usesBunTest detects runtime bun:test imports and ignores comments, strings, and type-only imports", () => {
    expect(usesBunTest('import { it, expect } from "bun:test"\n')).toBe(true);
    expect(usesBunTest("import {\n  describe,\n  test,\n} from 'bun:test';")).toBe(true);
    expect(usesBunTest('import{it}from"bun:test"')).toBe(true);
    expect(usesBunTest('import "bun:test"')).toBe(true);
    expect(usesBunTest('const t = await import("bun:test")')).toBe(true);
    expect(usesBunTest("const t = require('bun:test')")).toBe(true);
    expect(usesBunTest('export { expect } from "bun:test"')).toBe(true);
    expect(usesBunTest('import { type Mock, it } from "bun:test"')).toBe(true);

    expect(usesBunTest('import type { Mock } from "bun:test"')).toBe(false);
    expect(usesBunTest('export type { Mock } from "bun:test"')).toBe(false);
    expect(usesBunTest('// import { it } from "bun:test"\nconsole.log(1)')).toBe(false);
    expect(usesBunTest('/* import { it } from "bun:test" */\nconsole.log(1)')).toBe(false);
    expect(usesBunTest("console.log('import { it } from \"bun:test\"')")).toBe(false);
    expect(usesBunTest('const s = `\nimport { it } from "bun:test"\n`;')).toBe(false);
    expect(usesBunTest("console.log(1)")).toBe(false);
  });

  test("runs Markdown fenced blocks that import bun:test with bun test (isolated from sibling tests)", async () => {
    const md = join(dir, "example.md");
    await Bun.write(
      join(dir, "unrelated.test.ts"),
      'import { test, expect } from "bun:test"; test("unrelated", () => expect(1).toBe(2));\n',
    );
    const snippet = `import { it, expect } from "bun:test"\n\nit("equals 1", () => {\n  expect(1).toEqual(1);\n})\n`;
    await Bun.write(md, `# example\n\`\`\`typescript\n${snippet}\`\`\`\n`);
    const { runner, exits, text } = setup();
    await (
      await runner.run(7, md, snippet, true, "ts")
    ).done;
    const combined = text("stdout") + text("stderr");
    expect(exits[0]?.code).toBe(0);
    expect(combined).toContain("(pass) equals 1");
    expect(combined).toContain("1 pass");
    expect(combined).not.toContain("unrelated");
    expect((await readdir(dir)).sort()).toEqual(["example.md", "unrelated.test.ts"]);
  });

  test("runs failing bun:test scripts with exit code 1", async () => {
    const path = join(dir, "check.ts");
    const source = `import { it, expect } from "bun:test";\nit("fails", () => { expect(1).toEqual(2); });\n`;
    await Bun.write(path, source);
    const { runner, exits, text } = setup();
    await (
      await runner.run(8, path, source, true)
    ).done;
    expect(exits[0]?.code).toBe(1);
    expect(text("stderr")).toContain("(fail) fails");
  });

  test("runAll executes all Markdown code blocks sequentially and cleans up temp files", async () => {
    const md = join(dir, "notebook.md");
    await Bun.write(md, "# Notebook\n");
    const { runner, exits, text } = setup();
    await (
      await runner.runAll(
        9,
        md,
        [
          { code: 'console.log("block 1");', ext: "ts", lang: "ts", startLine: 3 },
          { code: 'console.log("block 2");', ext: "js", lang: "js", startLine: 8 },
        ],
        true,
      )
    ).done;
    expect(exits[0]?.code).toBe(0);
    expect(text("stdout")).toContain("── [1/2] ts (line 3) ──");
    expect(text("stdout")).toContain("block 1");
    expect(text("stdout")).toContain("── [2/2] js (line 8) ──");
    expect(text("stdout")).toContain("block 2");
    expect(await readdir(dir)).toEqual(["notebook.md"]);
  });

  test("runAll executes all bun:test blocks and continues past failures", async () => {
    const md = join(dir, "tests.md");
    await Bun.write(md, "# Tests\n");
    const { runner, exits, text } = setup();
    await (
      await runner.runAll(
        10,
        md,
        [
          {
            code: 'import { it, expect } from "bun:test"; it("first fails", () => expect(1).toBe(2));',
            ext: "ts",
            lang: "ts",
            startLine: 3,
          },
          {
            code: 'import { it, expect } from "bun:test"; it("second passes", () => expect(2).toBe(2));',
            ext: "ts",
            lang: "ts",
            startLine: 8,
          },
        ],
        true,
      )
    ).done;
    expect(exits[0]?.code).toBe(1);
    expect(text("stderr")).toContain("(fail) first fails");
    expect(text("stderr")).toContain("(pass) second passes");
    expect(await readdir(dir)).toEqual(["tests.md"]);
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

test("runAll reports exit code 1 and stderr when spawn fails", async () => {
  const outputs: RunOutput[] = [];
  const exits: RunExit[] = [];
  const runner = createRunner(
    { output: (chunk) => outputs.push(chunk), exit: (e) => exits.push(e) },
    join(dir, "missing-bun"),
  );
  await (
    await runner.runAll(
      108,
      join(dir, "blocks.md"),
      [{ code: "console.log(1)", ext: "ts", lang: "ts", startLine: 2 }],
      true,
    )
  ).done;
  expect(exits).toHaveLength(1);
  expect(exits[0]?.code).toBe(1);
  expect(outputs.some((o) => o.stream === "stderr" && o.text.trim().length > 0)).toBe(true);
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

test("the runner accepts new runs after an aborted update", async () => {
  const { runner, text } = setup();
  await runner.shutdown();
  runner.resume();
  const run = await runner.run(108, join(dir, "resume.js"), "console.log('resumed')", true);
  await run.done;
  expect(text("stdout")).toBe("resumed\n");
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
