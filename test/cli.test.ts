import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, readFile, realpath, rm, stat, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { cliPath } from "../src/bun/cli-path";
import { openDoc } from "../src/bun/store";
import { parseArgs, send, UsageError, type CliRequest } from "../src/cli/panqe";
import {
  cliShim,
  cliSocketPath,
  installCliShim,
  SHIM_MARKER,
  startCliServer,
} from "../src/bun/cli-server";
import { formatTaskListing, taskAtIndex, type TaskList } from "../src/shared/tasks";

const cwd = "/work";
const parse = (...argv: string[]) => parseArgs(argv, cwd);

describe("panqe arguments", () => {
  test("no arguments shows the window; -p alone switches the workspace", () => {
    expect(parse()).toEqual({ cmd: "show", cwd });
    expect(parse("-p", "r2")).toEqual({ cmd: "show", provider: "r2", cwd });
    expect(parse("--provider=gcloud")).toEqual({ cmd: "show", provider: "gdrive", cwd });
    expect(parse("-p", "LOCAL")).toEqual({ cmd: "show", provider: "local", cwd });
  });

  test("-o opens a file and -t the tasks view, with or without a provider", () => {
    expect(parse("-o", "notes/a.md")).toEqual({ cmd: "open", path: "notes/a.md", cwd });
    expect(parse("--open=./x.ts", "-p", "gdrive")).toEqual({
      cmd: "open",
      path: "./x.ts",
      provider: "gdrive",
      cwd,
    });
    expect(parse("-t")).toEqual({ cmd: "tasks", cwd });
    expect(parse("-p", "r2", "--tasks")).toEqual({ cmd: "tasks", provider: "r2", cwd });
  });

  test("commands", () => {
    expect(parse("ls")).toEqual({ cmd: "ls", cwd });
    expect(parse("-p", "r2", "ls", "tasks")).toEqual({
      cmd: "ls",
      path: "tasks",
      provider: "r2",
      cwd,
    });
    expect(parse("rm", "a.md")).toEqual({ cmd: "rm", path: "a.md", recursive: false, cwd });
    expect(parse("rm", "-r", "dir")).toEqual({ cmd: "rm", path: "dir", recursive: true, cwd });
    expect(parse("mkdir", "notes")).toEqual({ cmd: "mkdir", path: "notes", cwd });
    expect(parse("tasks", "ls")).toEqual({ cmd: "tasks-ls", cwd });
    expect(parse("tasks", "rm", "3")).toEqual({ cmd: "tasks-rm", index: 3, cwd });
    expect(parse("rm", "--", "-odd")).toEqual({ cmd: "rm", path: "-odd", recursive: false, cwd });
    expect(parse("-h")).toBe("help");
    expect(parse("ls", "--help")).toBe("help");
  });

  test("usage errors", () => {
    const bad = [
      ["-p"],
      ["-p", "dropbox"],
      ["-o"],
      ["-o", "a", "-t"],
      ["-t", "ls"],
      ["-r"],
      ["-r", "ls"],
      ["ls", "a", "b"],
      ["rm"],
      ["mkdir"],
      ["tasks"],
      ["tasks", "rm"],
      ["tasks", "rm", "0"],
      ["tasks", "rm", "x"],
      ["tasks", "rm", "1.5"],
      ["frobnicate"],
      ["--weird"],
    ];
    for (const argv of bad) expect(() => parse(...argv)).toThrow(UsageError);
  });
});

describe("tasks listing", () => {
  const task = (name: string, done = false) => ({
    name,
    done,
    mainFile: "",
    files: [],
    subtasks: [],
  });
  const lists: TaskList[] = [
    { name: "sprint", mainFile: "", files: [], tasks: [task("a"), task("b", true)] },
    { name: "empty", mainFile: "", files: [], tasks: [] },
    {
      name: "home",
      mainFile: "",
      files: [],
      tasks: Array.from({ length: 9 }, (_, i) => task(`t${i + 1}`)),
    },
  ];

  test("numbers tasks across lists", () => {
    const out = formatTaskListing(lists).split("\n");
    expect(out[0]).toBe("sprint (1/2)");
    expect(out[1]).toBe("   1  [ ] a");
    expect(out[2]).toBe("   2  [x] b");
    expect(out[3]).toBe("empty");
    expect(out[4]).toBe("      (no tasks)");
    expect(out[5]).toBe("home (0/9)");
    expect(out.at(-1)).toBe("  11  [ ] t9");
  });

  test("taskAtIndex follows the same numbering", () => {
    expect(taskAtIndex(lists, 1)).toEqual({ list: "sprint", task: "a", done: false });
    expect(taskAtIndex(lists, 3)).toEqual({ list: "home", task: "t1", done: false });
    expect(taskAtIndex(lists, 11)?.task).toBe("t9");
    expect(taskAtIndex(lists, 12)).toBeUndefined();
    expect(taskAtIndex(lists, 0)).toBeUndefined();
  });
});

describe("command line plumbing", () => {
  let dir: string;
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "panqe-cli-"));
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  test("-o resolves filesystem paths outside the workspace even when a cloud is active", async () => {
    const root = join(dir, ".panqe");
    const cwd = join(await realpath(dir), "project");
    const cloud = { kind: "cloud", provider: "r2" } as const;
    const open = (path: string) => cliPath({ cmd: "open", cwd, path }, cloud, root, dir);
    const file = join(cwd, "package.json");
    await mkdir(cwd);
    await writeFile(file, "existing");
    for (const path of [
      "./package.json",
      "../project/package.json",
      "~/project/package.json",
      file,
    ]) {
      const resolved = open(path);
      expect(resolved.target).toEqual({ kind: "local" });
      expect(resolved.localPath).toBe(file);
      expect((await openDoc(resolved.localPath!)).content).toBe("existing");
    }
    const hidden = open("./.config/a file.txt").localPath!;
    expect((await openDoc(hidden)).path).toBe(join(cwd, ".config/a file.txt"));
    expect(await readFile(hidden, "utf8")).toBe("");
    expect(open("notes/a.md")).toEqual({ target: cloud, rel: "notes/a.md" });
    expect(() =>
      cliPath({ cmd: "open", cwd, path: file, provider: "r2" }, cloud, root, dir),
    ).toThrow("you asked for r2");
    expect(() => open("./newdir/")).toThrow("trailing slash");
    await symlink("missing", join(cwd, "dangling"));
    await expect(openDoc(join(cwd, "dangling"))).rejects.toThrow("broken symlink");
    await expect(openDoc(cwd)).rejects.toThrow("is a folder");
    await expect(openDoc("/dev/null")).rejects.toThrow("regular file");
  });

  test("only explicit opens can cross the workspace boundary", async () => {
    const root = join(dir, "workspace");
    const local = { kind: "local" } as const;
    await mkdir(root);
    await symlink(dir, join(root, "link"));
    const request = { cwd: dir, path: "./outside.txt" };
    for (const cmd of ["ls", "mkdir", "rm"] as const) {
      expect(() => cliPath({ cmd, ...request, recursive: false }, local, root, dir)).toThrow(
        "outside",
      );
      expect(() =>
        cliPath({ cmd, cwd: dir, path: "link/file", recursive: false }, local, root, dir),
      ).toThrow("symlink");
    }
    expect(() => cliPath({ cmd: "open", cwd: dir, path: "link/file" }, local, root, dir)).toThrow(
      "symlink",
    );
    const throughLink = cliPath(
      { cmd: "open", cwd: root, path: "./link/outside.txt" },
      local,
      root,
      dir,
    );
    const direct = cliPath(
      { cmd: "open", cwd: await realpath(dir), path: "./outside.txt" },
      local,
      root,
      dir,
    );
    expect(throughLink.localPath).toBe(direct.localPath);
    expect(throughLink.localPath).toBe(join(await realpath(dir), "outside.txt"));
    const alias = join(dir, "alias");
    await symlink(root, alias);
    expect(cliPath({ cmd: "open", cwd: root, path: "./file" }, local, alias, dir).localPath).toBe(
      join(alias, "file"),
    );
  });

  test("socket path falls back to /tmp when too long for macOS", () => {
    expect(cliSocketPath("/short", 501, "stable")).toBe("/short/panqe.sock");
    expect(cliSocketPath(`/${"x".repeat(120)}`, 501, "stable")).toBe("/tmp/panqe-501/stable.sock");
  });

  test("a request round-trips through the socket, errors included", async () => {
    const socket = join(dir, "s.sock");
    const seen: CliRequest[] = [];
    const server = await startCliServer(socket, async (request) => {
      seen.push(request);
      if (request.cmd === "rm") throw new Error("nope");
      return { ok: true, output: "a\nb/" };
    });
    try {
      expect((await stat(socket)).mode & 0o777).toBe(0o600);
      expect(await send({ cmd: "ls", cwd }, socket, undefined)).toEqual({
        ok: true,
        output: "a\nb/",
      });
      expect(
        await send({ cmd: "rm", path: "x", recursive: false, cwd }, socket, undefined),
      ).toEqual({
        ok: false,
        error: "nope",
      });
      expect(seen.map((r) => r.cmd)).toEqual(["ls", "rm"]);
    } finally {
      server.stop();
    }
  });

  test("a large reply with multibyte text arrives whole", async () => {
    const socket = join(dir, "s.sock");
    const output = "äö🙂 task\n".repeat(200_000);
    const server = await startCliServer(socket, async () => ({ ok: true, output }));
    try {
      expect(await send({ cmd: "ls", cwd }, socket, undefined)).toEqual({ ok: true, output });
    } finally {
      server.stop();
    }
  });

  test("a second instance leaves a live socket alone", async () => {
    const socket = join(dir, "s.sock");
    const first = await startCliServer(socket, async () => ({ ok: true, output: "first" }));
    try {
      await expect(
        startCliServer(socket, async () => ({ ok: true, output: "second" })),
      ).rejects.toThrow("already listening");
      expect(await send({ cmd: "ls", cwd }, socket, undefined)).toEqual({
        ok: true,
        output: "first",
      });
    } finally {
      first.stop();
    }
    // After a crash (stale file), the next start takes the path over; the old stop leaves it alone.
    const second = await startCliServer(socket, async () => ({ ok: true, output: "second" }));
    try {
      first.stop();
      expect(await send({ cmd: "ls", cwd }, socket, undefined)).toEqual({
        ok: true,
        output: "second",
      });
    } finally {
      second.stop();
    }
  });

  test("send refuses a socket in someone else's folder", async () => {
    await expect(send({ cmd: "ls", cwd }, "/usr/panqe.sock", "/A.app")).rejects.toThrow(
      "isn't a folder of yours",
    );
  });

  test("without a running app or its path, send says so", async () => {
    await expect(send({ cmd: "ls", cwd }, join(dir, "none.sock"), undefined)).rejects.toThrow(
      "isn't running",
    );
  });

  test("the shim runs the bundled CLI and only replaces its own file", async () => {
    const shim = cliShim({
      bun: "/A/bun",
      script: "/A/cli's.ts",
      socket: "/S/p.sock",
      app: "/A.app",
    });
    expect(shim).toContain(SHIM_MARKER);
    expect(shim).toContain(`exec '/A/bun' '/A/cli'\\''s.ts' "$@"`);

    const target = join(dir, "bin/panqe");
    expect(await installCliShim(target, shim)).toBe(true);
    expect((await stat(target)).mode & 0o111).toBeTruthy();
    expect(await installCliShim(target, `${shim}# newer\n`)).toBe(true);
    expect(await readFile(target, "utf8")).toEndWith("# newer\n");

    await writeFile(target, "#!/bin/sh\necho someone else's panqe\n");
    expect(await installCliShim(target, shim)).toBe(false);
    expect(await readFile(target, "utf8")).toContain("someone else's");
  });
});
