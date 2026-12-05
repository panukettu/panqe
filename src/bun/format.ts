import { basename } from "node:path";
import { resolveFormatterRule } from "../shared/formatter";
import { isFormattable } from "../shared/languages";
import type { FormatterRule, FormatterSettings } from "../shared/types";

export const isBunFormattable = isFormattable;
export { resolveFormatterRule };

export type FormatOptions = {
  tabSize: number;
  insertSpaces: boolean;
};

export type FormatResult = { ok: true; formatted: string } | { ok: false; error: string };

/** Build `bun fmt` CLI arguments from editor indentation defaults and resolved formatter rules. */
export const buildBunFmtArgs = (
  bun: string,
  filename: string,
  options: FormatOptions,
  rule: FormatterRule = {},
): string[] => {
  const tabWidth = rule.tabWidth ?? options.tabSize;
  const useTabs = rule.useTabs ?? !options.insertSpaces;
  const args = [
    bun,
    "fmt",
    "--no-script",
    "--no-config",
    "--no-editorconfig",
    `--tab-width=${tabWidth}`,
  ];
  if (useTabs) args.push("--use-tabs");
  if (rule.printWidth !== undefined) args.push(`--print-width=${rule.printWidth}`);
  if (rule.semi === false) args.push("--no-semi");
  if (rule.singleQuote === true) args.push("--single-quote");
  if (rule.jsxSingleQuote === true) args.push("--jsx-single-quote");
  if (rule.quoteProps !== undefined) args.push(`--quote-props=${rule.quoteProps}`);
  if (rule.trailingComma !== undefined) args.push(`--trailing-comma=${rule.trailingComma}`);
  if (rule.bracketSpacing === false) args.push("--no-bracket-spacing");
  if (rule.bracketSameLine === true) args.push("--bracket-same-line");
  if (rule.arrowParens !== undefined) args.push(`--arrow-parens=${rule.arrowParens}`);
  if (rule.objectWrap !== undefined) args.push(`--object-wrap=${rule.objectWrap}`);
  if (rule.singleAttributePerLine === true) args.push("--single-attribute-per-line");
  if (rule.htmlWhitespaceSensitivity !== undefined) {
    args.push(`--html-whitespace-sensitivity=${rule.htmlWhitespaceSensitivity}`);
  }
  if (rule.proseWrap !== undefined) args.push(`--prose-wrap=${rule.proseWrap}`);
  if (rule.embeddedLanguageFormatting !== undefined) {
    args.push(`--embedded-language-formatting=${rule.embeddedLanguageFormatting}`);
  }
  if (rule.endOfLine !== undefined) args.push(`--end-of-line=${rule.endOfLine}`);
  if (rule.insertFinalNewline === false) args.push("--no-insert-final-newline");
  if (rule.sortImports === true) args.push("--sort-imports");
  if (rule.sortTailwindcss === true) args.push("--sort-tailwindcss");
  if (rule.sortPackageJson === true) args.push("--sort-package-json");
  if (rule.jsdoc === true) args.push("--jsdoc");
  if (rule.flavor !== undefined) args.push(`--flavor=${rule.flavor}`);
  args.push(`--stdin-filepath=${filename}`);
  return args;
};

/** Format `content` via Bun's built-in formatter (`bun fmt --stdin-filepath`). */
export const formatWithBun = async (
  path: string,
  content: string,
  options: FormatOptions,
  formatter?: FormatterSettings,
  bun: string = process.execPath,
): Promise<FormatResult> => {
  const filename = basename(path) || "file.ts";
  const rule = resolveFormatterRule(path, formatter);
  const args = buildBunFmtArgs(bun, filename, options, rule);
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
