import { mkdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, extname, join } from "node:path";
import type { Subprocess } from "bun";
import { isRunnable, RUNNABLE_EXTENSIONS } from "../shared/languages";
import { usesBunTest } from "../shared/test-output";
import type { RunnableBlockInput, RunOutput, RunSink } from "../shared/types";

export { usesBunTest };

/** Output batched into one message per stream switch, at most this often. */
const FLUSH_MS = 30;
/** Past this much output a run's text stops being forwarded (it keeps running). */
const MAX_OUTPUT_CHARS = 2_000_000;

/**
 * Where the text runs from. A local file whose text matches the disk runs as
 * is. Otherwise (unsaved edits or a Markdown fenced block with `overrideExt`)
 * a hidden copy next to it runs, so relative imports and node_modules resolve
 * the same; cloud text runs from a temp folder.
 */
const prepare = async (
  id: number,
  path: string,
  content: string,
  local: boolean,
  overrideExt?: string,
) => {
  if (
    !overrideExt &&
    local &&
    (await Bun.file(path)
      .text()
      .catch(() => undefined)) === content
  ) {
    return { script: path, cwd: dirname(path) };
  }
  const ext = overrideExt ? `.${overrideExt}` : extname(path);
  const dir = local ? dirname(path) : join(tmpdir(), "panqe-run");
  await mkdir(dir, { recursive: true });
  const temp = join(
    dir,
    `.${basename(path, extname(path))}.panqe-run-${id}-${crypto.randomUUID()}${ext}`,
  );
  try {
    await Bun.write(temp, content);
  } catch (error) {
    await rm(temp, { force: true });
    throw error;
  }
  return { script: temp, cwd: dir, temp };
};

/** Runs one script at a time with Bun (the app's own: no PATH lookup), streaming its output. */
export const createRunner = (sink: RunSink, bun: string = process.execPath) => {
  let generation = 0;
  let shuttingDown = false;
  const children = new Set<Subprocess>();
  const launches = new Set<Promise<{ done: Promise<void> }>>();
  const completions = new Set<Promise<void>>();
  const terminating = new Map<Subprocess, ReturnType<typeof setTimeout>>();
  const signal = (child: Subprocess, name: NodeJS.Signals) => {
    try {
      if (process.platform === "win32") child.kill(name);
      else process.kill(-child.pid, name);
    } catch (error) {
      if (!(error instanceof Error && "code" in error && error.code === "ESRCH")) throw error;
    }
  };
  const stop = () => {
    generation++;
    for (const child of children) {
      if (terminating.has(child)) continue;
      signal(child, "SIGTERM");
      const timer = setTimeout(() => {
        if (children.has(child)) signal(child, "SIGKILL");
      }, 500);
      timer.unref();
      terminating.set(child, timer);
    }
  };

  const launch = async (
    id: number,
    path: string,
    content: string,
    local: boolean,
    overrideExt?: string,
  ) => {
    const ext = overrideExt?.toLowerCase();
    if (ext ? !RUNNABLE_EXTENSIONS.includes(ext) : !isRunnable(path)) {
      throw new Error(
        `${basename(path)} doesn't run: only .${RUNNABLE_EXTENSIONS.join(", .")} files do.`,
      );
    }
    stop();
    const token = generation;
    const started = performance.now();
    const { script, cwd, temp } = await prepare(id, path, content, local, ext);
    if (token !== generation) {
      if (temp) await rm(temp, { force: true });
      sink.exit({ id, code: null, signal: "SIGTERM", ms: Math.round(performance.now() - started) });
      return { done: Promise.resolve() };
    }
    let child;
    const args = usesBunTest(content) ? [bun, "test", script] : [bun, script];
    try {
      child = Bun.spawn(args, {
        cwd,
        detached: process.platform !== "win32",
        stdin: "ignore",
        stdout: "pipe",
        stderr: "pipe",
        env: { ...process.env, NO_COLOR: "1" },
      });
    } catch (error) {
      if (temp) await rm(temp, { force: true });
      throw error;
    }
    children.add(child);

    let pending: RunOutput | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let sent = 0;
    const flush = () => {
      clearTimeout(timer);
      timer = undefined;
      if (pending) sink.output(pending);
      pending = undefined;
    };
    const emit = (stream: RunOutput["stream"], text: string) => {
      if (sent >= MAX_OUTPUT_CHARS) return;
      text = text.slice(0, MAX_OUTPUT_CHARS - sent);
      sent += text.length;
      if (sent >= MAX_OUTPUT_CHARS) text += "\n[panqe: output past 2 MB not shown]\n";
      if (pending && pending.stream !== stream) flush();
      pending = pending ? { ...pending, text: pending.text + text } : { id, stream, text };
      timer ??= setTimeout(flush, FLUSH_MS);
    };
    const pump = async (stream: ReadableStream<Uint8Array>, name: RunOutput["stream"]) => {
      const decoder = new TextDecoder();
      for await (const chunk of stream) emit(name, decoder.decode(chunk, { stream: true }));
      const rest = decoder.decode();
      if (rest) emit(name, rest);
    };

    const done = Promise.all([pump(child.stdout, "stdout"), pump(child.stderr, "stderr")])
      .then(async () => {
        await child.exited;
      })
      .finally(async () => {
        flush();
        children.delete(child);
        clearTimeout(terminating.get(child));
        terminating.delete(child);
        try {
          if (temp) await rm(temp, { force: true });
        } finally {
          sink.exit({
            id,
            code: child.signalCode ? null : child.exitCode,
            signal: child.signalCode,
            ms: Math.round(performance.now() - started),
          });
        }
      });
    // RPC callers only await launch. Observe cleanup failures even when done is not awaited.
    completions.add(done);
    void done
      .catch((error: unknown) => console.error("run cleanup:", error))
      .finally(() => completions.delete(done));
    return { done };
  };

  const launchAll = async (
    id: number,
    path: string,
    blocks: readonly RunnableBlockInput[],
    local: boolean,
  ) => {
    if (!blocks.length) {
      throw new Error("No runnable code blocks in this Markdown file.");
    }
    for (const block of blocks) {
      const ext = block.ext.toLowerCase();
      if (!RUNNABLE_EXTENSIONS.includes(ext)) {
        throw new Error(
          `Unsupported code block extension .${ext}: only .${RUNNABLE_EXTENSIONS.join(", .")} blocks run.`,
        );
      }
    }
    stop();
    const token = generation;
    const started = performance.now();
    const allBunTest = blocks.every((block) => usesBunTest(block.code));

    let pending: RunOutput | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let sent = 0;
    const flush = () => {
      clearTimeout(timer);
      timer = undefined;
      if (pending) sink.output(pending);
      pending = undefined;
    };
    const emit = (stream: RunOutput["stream"], text: string) => {
      if (sent >= MAX_OUTPUT_CHARS) return;
      text = text.slice(0, MAX_OUTPUT_CHARS - sent);
      sent += text.length;
      if (sent >= MAX_OUTPUT_CHARS) text += "\n[panqe: output past 2 MB not shown]\n";
      if (pending && pending.stream !== stream) flush();
      pending = pending ? { ...pending, text: pending.text + text } : { id, stream, text };
      timer ??= setTimeout(flush, FLUSH_MS);
    };
    const pump = async (stream: ReadableStream<Uint8Array>, name: RunOutput["stream"]) => {
      const decoder = new TextDecoder();
      for await (const chunk of stream) emit(name, decoder.decode(chunk, { stream: true }));
      const rest = decoder.decode();
      if (rest) emit(name, rest);
    };

    const done = (async () => {
      let exitCode: number | null = 0;
      let exitSignal: string | null = null;
      try {
        for (let i = 0; i < blocks.length; i++) {
          if (token !== generation) {
            exitCode = null;
            exitSignal = "SIGTERM";
            break;
          }
          const block = blocks[i]!;
          const ext = block.ext.toLowerCase();
          if (!allBunTest && blocks.length > 1) {
            const prefix = i > 0 ? "\n" : "";
            emit(
              "stdout",
              `${prefix}── [${i + 1}/${blocks.length}] ${block.lang} (line ${block.startLine}) ──\n`,
            );
          }
          const { script, cwd, temp } = await prepare(id, path, block.code, local, ext);
          if (token !== generation) {
            if (temp) await rm(temp, { force: true });
            exitCode = null;
            exitSignal = "SIGTERM";
            break;
          }
          let child: Subprocess<"ignore", "pipe", "pipe">;
          const args = usesBunTest(block.code) ? [bun, "test", script] : [bun, script];
          try {
            child = Bun.spawn(args, {
              cwd,
              detached: process.platform !== "win32",
              stdin: "ignore",
              stdout: "pipe",
              stderr: "pipe",
              env: { ...process.env, NO_COLOR: "1" },
            });
          } catch (error) {
            if (temp) await rm(temp, { force: true });
            throw error;
          }
          children.add(child);
          try {
            await Promise.all([pump(child.stdout, "stdout"), pump(child.stderr, "stderr")]);
            await child.exited;
            if (child.signalCode) {
              exitCode = null;
              exitSignal = child.signalCode;
              break;
            }
            if (child.exitCode && exitCode === 0) exitCode = child.exitCode;
          } finally {
            children.delete(child);
            clearTimeout(terminating.get(child));
            terminating.delete(child);
            if (temp) await rm(temp, { force: true });
          }
        }
      } finally {
        flush();
        sink.exit({
          id,
          code: exitSignal ? null : exitCode,
          signal: exitSignal,
          ms: Math.round(performance.now() - started),
        });
      }
    })();

    completions.add(done);
    void done
      .catch((error: unknown) => console.error("runAll cleanup:", error))
      .finally(() => completions.delete(done));
    return { done };
  };

  const run = (id: number, path: string, content: string, local: boolean, ext?: string) => {
    if (shuttingDown) return Promise.reject(new Error("The runner is shutting down."));
    const pending = launch(id, path, content, local, ext);
    launches.add(pending);
    void pending.catch(() => {}).finally(() => launches.delete(pending));
    return pending;
  };
  const runAll = (
    id: number,
    path: string,
    blocks: readonly RunnableBlockInput[],
    local: boolean,
  ) => {
    if (shuttingDown) return Promise.reject(new Error("The runner is shutting down."));
    const pending = launchAll(id, path, blocks, local);
    launches.add(pending);
    void pending.catch(() => {}).finally(() => launches.delete(pending));
    return pending;
  };
  const shutdown = async () => {
    shuttingDown = true;
    stop();
    await Promise.allSettled(launches);
    await Promise.allSettled(completions);
  };
  return { run, runAll, stop, shutdown };
};
