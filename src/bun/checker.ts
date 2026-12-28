import { existsSync } from "node:fs";
import { mkdir, rm } from "node:fs/promises";
import { isBuiltin } from "node:module";
import { tmpdir } from "node:os";
import { basename, dirname, extname, join, resolve } from "node:path";
import { PANQE_TYPES } from "../shared/dynamic-markdown";
import { findRunnableFences } from "../shared/fences";
import { isRunnable, languageForPath, RUNNABLE_EXTENSIONS } from "../shared/languages";
import type { CheckResult } from "../shared/types";
import { findTsServer } from "./lsp";

const JS_EXTENSIONS = new Set(["js", "mjs", "jsx"]);

const projectDirectory = (startDir: string): string | undefined => {
  let dir = startDir;
  while (true) {
    if (existsSync(join(dir, "tsconfig.json"))) return dir;
    const parent = dirname(dir);
    if (parent === dir) return undefined;
    dir = parent;
  }
};

const escapeRegex = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Rewrite temp-file diagnostic paths to `displayName` and shift line numbers for embedded fences. */
export const rewriteDiagnostics = (
  raw: string,
  tempName: string,
  displayName: string,
  lineOffset = 0,
): { text: string; errors: number } => {
  const pathRe = new RegExp(`^.*?${escapeRegex(tempName)}\\((\\d+),(\\d+)\\):`);
  const lines = raw
    .split(/\r?\n/)
    .filter(
      (line) =>
        line.trim() !== "" &&
        !/^Found \d+ errors? in \d+ files?/.test(line) &&
        !line.startsWith("✓ No type errors") &&
        !line.startsWith("note: Bun's type definitions"),
    );
  let errors = 0;
  const rewritten = lines.map((line) => {
    if (/:\s*error TS\d+:/.test(line)) errors++;
    return line.replace(pathRe, (_match, lineStr: string, col: string) => {
      const shifted = Number(lineStr) + lineOffset;
      return `${displayName}(${shifted},${col}):`;
    });
  });
  return { text: rewritten.join("\n"), errors };
};

const isConfigAbort = (raw: string) =>
  /checked 0 files/.test(raw) && /error TS5(?:083|102|108):/.test(raw);

/** Bun's declarations include Node's. A Node-only check shouldn't add Bun globals. */
const missingRuntime = (raw: string, code: string): "bun" | "node" | undefined => {
  // TS7017 names globalThis but omits the missing property.
  const globals = /error TS7017: .*'typeof globalThis'/.test(raw) ? code : "";
  if (
    /\bglobalThis\.Bun\b/.test(globals) ||
    /error TS2307: Cannot find module ['"]bun(?::[^'"]+)?['"]/.test(raw) ||
    /error TS(?:2868|2304|2503): Cannot find (?:name|namespace) 'Bun'/.test(raw) ||
    /error TS2339: Property .* does not exist on type 'ImportMeta'/.test(raw)
  )
    return "bun";
  if (
    /\bglobalThis\.(?:process|Buffer|global|setImmediate|clearImmediate)\b/.test(globals) ||
    /error TS2591:/.test(raw) ||
    /error TS2503: Cannot find namespace 'NodeJS'/.test(raw) ||
    /error TS2304: Cannot find name '(?:__dirname|__filename|global|setImmediate|clearImmediate)'/.test(
      raw,
    )
  )
    return "node";
  for (const [, name] of raw.matchAll(/error TS2307: Cannot find module ['"]([^'"]+)['"]/g)) {
    if (name && isBuiltin(name)) return "node";
  }
};

/** Search installed declarations from the snippet up, then fall back to the app. */
const runtimeTypeRoots = (dir: string) => {
  const roots: string[] = [];
  for (let current = dir; ; current = dirname(current)) {
    const root = join(current, "node_modules/@types");
    if (existsSync(root)) roots.push(root);
    if (dirname(current) === current) break;
  }
  roots.push(dirname(dirname(Bun.resolveSync("@types/node/index.d.ts", import.meta.dir))));
  return roots;
};

/** Let TypeScript resolve inherited roots relative to the config that defines them. */
const projectTypeRoots = async (dir: string): Promise<string[]> => {
  const project = projectDirectory(dir);
  const tsc = findTsServer(process.execPath, resolve(import.meta.dir, "../.."));
  if (!project || !tsc) return [];
  const child = Bun.spawn([tsc, "--showConfig"], { cwd: project, stderr: "ignore" });
  const output = await new Response(child.stdout).text();
  if (await child.exited) return [];
  const config = JSON.parse(output) as { compilerOptions?: { typeRoots?: string[] } };
  return (config.compilerOptions?.typeRoots ?? []).map((path) => resolve(project, path));
};

const runBunCheck = async (
  bun: string,
  displayName: string,
  code: string,
  ext: string,
  dir: string,
  useProjectConfig: boolean,
  lineOffset: number,
): Promise<{ text: string; errors: number; raw: string }> => {
  await mkdir(dir, { recursive: true });
  const tempName = `.${basename(displayName, extname(displayName))}.panqe-check-${crypto.randomUUID()}.${ext}`;
  const temp = join(dir, tempName);
  let declarations: string | undefined;
  let panqeTypes: string | undefined;
  try {
    await Bun.write(temp, code);
    const args = [bun, "check", "--no-script", "--no-pretty"];
    if (!useProjectConfig) args.push("--lib", "ESNext,DOM");
    if (JS_EXTENSIONS.has(ext)) args.push("--allowJs", "--checkJs");
    args.push(temp);
    const check = async (inputs: string[]) => {
      const child = Bun.spawn(inputs, {
        cwd: dir,
        stdin: "ignore",
        stdout: "pipe",
        stderr: "pipe",
        env: { ...process.env, NO_COLOR: "1" },
      });
      const [stdout, stderr, exitCode] = await Promise.all([
        new Response(child.stdout).text(),
        new Response(child.stderr).text(),
        child.exited,
      ]);
      return { raw: [stdout, stderr].filter(Boolean).join("\n"), exitCode };
    };
    // Prefer the project's declarations and leave unrelated resolution failures alone.
    let { raw, exitCode } = await check(args);
    // A missing compilerOptions.types entry stops the check before it reaches the snippet.
    if (/error TS2688: Cannot find type definition file for '(?:bun|node)'/.test(raw)) {
      const roots = [...(await projectTypeRoots(dir)), ...runtimeTypeRoots(dir)];
      args.push("--typeRoots", roots.join(","), "--skipLibCheck");
      ({ raw, exitCode } = await check(args));
    }
    if (/error TS2304: Cannot find name 'panqe'/.test(raw)) {
      panqeTypes = `${temp}.panqe.d.ts`;
      await Bun.write(panqeTypes, `export {};\n${PANQE_TYPES}\n`);
      args.push(panqeTypes);
      ({ raw, exitCode } = await check(args));
    }
    const runtime = missingRuntime(raw, code);
    if (runtime) {
      // bun check groups inputs by tsconfig. A sibling declaration keeps the
      // original project's imports, compiler options and diagnostic positions.
      const roots = runtimeTypeRoots(dir);
      const root = roots.find((root) => existsSync(join(root, runtime, "index.d.ts")));
      if (!root) throw new Error(`Missing bundled @types/${runtime} declarations.`);
      // Bundled Bun may target newer Node declarations than the project. Check
      // the snippet against the types, without checking those libraries against each other.
      if (root === roots.at(-1) && !args.includes("--skipLibCheck")) args.push("--skipLibCheck");
      const types = join(root, runtime, "index.d.ts");
      declarations = `${temp}.d.ts`;
      await Bun.write(declarations, `/// <reference path="${types}" />\n`);
      ({ raw, exitCode } = await check([...args, declarations]));
    }
    const { text, errors } = rewriteDiagnostics(raw, tempName, displayName, lineOffset);
    if (exitCode !== 0 && errors === 0) {
      return {
        text: text || raw.trim() || `bun check exited with code ${exitCode}`,
        errors: 1,
        raw,
      };
    }
    return { text, errors, raw };
  } finally {
    await rm(temp, { force: true });
    if (declarations) await rm(declarations, { force: true });
    if (panqeTypes) await rm(panqeTypes, { force: true });
  }
};

const checkSnippet = async (
  bun: string,
  displayName: string,
  code: string,
  ext: string,
  local: boolean,
  baseDir: string,
  lineOffset = 0,
): Promise<{ text: string; errors: number }> => {
  const tempDir = join(tmpdir(), "panqe-check");
  const useProjectConfig = local && !!projectDirectory(baseDir);
  const first = await runBunCheck(
    bun,
    displayName,
    code,
    ext,
    local ? baseDir : tempDir,
    useProjectConfig,
    lineOffset,
  );
  // If an ancestor tsconfig.json is incompatible with bun check (e.g. removed TS5 options),
  // retry isolated in tempDir so the file still gets type-checked.
  if (useProjectConfig && isConfigAbort(first.raw)) {
    const fallback = await runBunCheck(bun, displayName, code, ext, tempDir, false, lineOffset);
    return { text: fallback.text, errors: fallback.errors };
  }
  return { text: first.text, errors: first.errors };
};

/** Run `bun check` on a TS/JS file or on embedded JS/TS fences inside a Markdown file. */
export const checkCode = async ({
  path,
  content,
  local,
  cursorOffset,
  bun = process.execPath,
}: {
  path: string;
  content: string;
  local: boolean;
  cursorOffset: number;
  bun?: string;
}): Promise<CheckResult> => {
  const started = performance.now();
  const displayName = basename(path);
  const baseDir = dirname(path);

  if (isRunnable(path)) {
    const ext = extname(path).slice(1).toLowerCase();
    const res = await checkSnippet(bun, displayName, content, ext, local, baseDir, 0);
    return {
      ok: res.errors === 0,
      diagnostics: res.text,
      errors: res.errors,
      ms: Math.round(performance.now() - started),
      label: `${displayName} (check)`,
    };
  }

  if (languageForPath(path) === "markdown") {
    const fences = findRunnableFences(content);
    if (!fences.length) {
      throw new Error("No checkable JS/TS code blocks in this Markdown file.");
    }
    const atCursor = fences.find((f) => cursorOffset >= f.from && cursorOffset <= f.to);
    const targets = atCursor ? [atCursor] : fences;
    const chunks: string[] = [];
    let totalErrors = 0;
    for (const fence of targets) {
      const res = await checkSnippet(
        bun,
        displayName,
        fence.code,
        fence.ext,
        local,
        baseDir,
        fence.startLine - 1,
      );
      totalErrors += res.errors;
      if (res.text) chunks.push(res.text);
    }
    const suffix = atCursor
      ? `${atCursor.lang} check`
      : targets.length === 1
        ? `${targets[0]!.lang} check`
        : `${targets.length} blocks check`;
    return {
      ok: totalErrors === 0,
      diagnostics: chunks.join("\n"),
      errors: totalErrors,
      ms: Math.round(performance.now() - started),
      label: `${displayName} (${suffix})`,
    };
  }

  throw new Error(
    `${displayName} can't be checked: only .${RUNNABLE_EXTENSIONS.join(", .")} or Markdown with JS/TS fences.`,
  );
};
