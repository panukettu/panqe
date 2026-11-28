import { basename } from "node:path";
import { isFormattable } from "../shared/languages";

export const isBunFormattable = isFormattable;

export type FormatOptions = {
  tabSize: number;
  insertSpaces: boolean;
};

export type FormatResult = { ok: true; formatted: string } | { ok: false; error: string };

/** Format `content` via Bun's built-in formatter (`bun fmt --stdin-filepath`). */
export const formatWithBun = async (
  path: string,
  content: string,
  options: FormatOptions,
  bun: string = process.execPath,
): Promise<FormatResult> => {
  const filename = basename(path) || "file.ts";
  const args = [
    bun,
    "fmt",
    "--no-script",
    "--no-config",
    "--no-editorconfig",
    `--tab-width=${options.tabSize}`,
    ...(options.insertSpaces ? [] : ["--use-tabs"]),
    `--stdin-filepath=${filename}`,
  ];
  const child = Bun.spawn(args, {
    stdin: new Blob([content]),
    stdout: "pipe",
    stderr: "pipe",
    env: { ...process.env, NO_COLOR: "1" },
  });
  const [stdout, stderr, code] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ]);
  if (code !== 0) {
    const detail = stderr.trim() || stdout.trim() || `bun fmt exited with code ${code}`;
    return { ok: false, error: `Format: ${detail}` };
  }
  return { ok: true, formatted: stdout };
};
