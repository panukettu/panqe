/** What the editor highlights; anything else is plain text. */
export type LanguageId =
  | "typescript"
  | "tsx"
  | "javascript"
  | "jsx"
  | "markdown"
  | "json"
  | "shell"
  | "plaintext";

/** File extension -> language. */
export const EXTENSION_LANGUAGES: Record<string, LanguageId> = {
  ts: "typescript",
  mts: "typescript",
  cts: "typescript",
  tsx: "tsx",
  js: "javascript",
  mjs: "javascript",
  cjs: "javascript",
  jsx: "jsx",
  md: "markdown",
  markdown: "markdown",
  mdx: "markdown",
  json: "json",
  jsonc: "json",
  sh: "shell",
  bash: "shell",
  zsh: "shell",
};

/** What the run shortcut runs, with Bun. */
export const RUNNABLE_EXTENSIONS = ["ts", "mts", "js", "mjs", "tsx", "jsx"];

/** Language keys accepted under `formatter` in settings.json. */
export const FORMATTER_LANGUAGES = [
  "typescript",
  "tsx",
  "javascript",
  "jsx",
  "markdown",
  "json",
  "css",
  "html",
  "yaml",
] as const;

export type FormatterLanguage = (typeof FORMATTER_LANGUAGES)[number];

const EXTENSION_FORMATTER_LANGUAGES: Record<string, FormatterLanguage> = {
  ts: "typescript",
  mts: "typescript",
  cts: "typescript",
  tsx: "tsx",
  js: "javascript",
  mjs: "javascript",
  cjs: "javascript",
  jsx: "jsx",
  md: "markdown",
  markdown: "markdown",
  mdx: "markdown",
  json: "json",
  jsonc: "json",
  css: "css",
  html: "html",
  yaml: "yaml",
  yml: "yaml",
};

/** File extensions formatted natively by `bun fmt`. */
export const FORMATTABLE_EXTENSIONS = Object.keys(EXTENSION_FORMATTER_LANGUAGES);

const extOf = (path: string) => {
  const name = path.slice(path.lastIndexOf("/") + 1);
  const dot = name.lastIndexOf(".");
  return dot < 1 ? "" : name.slice(dot + 1).toLowerCase();
};

export const isRunnable = (path: string) => RUNNABLE_EXTENSIONS.includes(extOf(path));

export const isFormattable = (path: string) => FORMATTABLE_EXTENSIONS.includes(extOf(path));

/** Formatter language key for `path`, or undefined if not formattable by `bun fmt`. */
export const formatterLanguageForPath = (path: string): FormatterLanguage | undefined => {
  const ext = extOf(path);
  return ext ? EXTENSION_FORMATTER_LANGUAGES[ext] : undefined;
};

export const languageForPath = (path: string): LanguageId => {
  const ext = extOf(path);
  return (ext && EXTENSION_LANGUAGES[ext]) || "plaintext";
};
