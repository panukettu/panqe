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

/** File extensions formatted natively by `bun fmt`. */
export const FORMATTABLE_EXTENSIONS = [
  "ts",
  "mts",
  "cts",
  "tsx",
  "js",
  "mjs",
  "cjs",
  "jsx",
  "md",
  "markdown",
  "mdx",
  "json",
  "jsonc",
  "css",
  "html",
  "yaml",
  "yml",
];

const extOf = (path: string) => {
  const name = path.slice(path.lastIndexOf("/") + 1);
  const dot = name.lastIndexOf(".");
  return dot < 1 ? "" : name.slice(dot + 1).toLowerCase();
};

export const isRunnable = (path: string) => RUNNABLE_EXTENSIONS.includes(extOf(path));

export const isFormattable = (path: string) => FORMATTABLE_EXTENSIONS.includes(extOf(path));

export const languageForPath = (path: string): LanguageId => {
  const ext = extOf(path);
  return (ext && EXTENSION_LANGUAGES[ext]) || "plaintext";
};
