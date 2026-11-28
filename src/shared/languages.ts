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

export const isRunnable = (path: string) =>
  RUNNABLE_EXTENSIONS.includes(path.slice(path.lastIndexOf(".") + 1).toLowerCase());

export const languageForPath = (path: string): LanguageId => {
  const name = path.slice(path.lastIndexOf("/") + 1);
  const dot = name.lastIndexOf(".");
  if (dot < 1) return "plaintext";
  return EXTENSION_LANGUAGES[name.slice(dot + 1).toLowerCase()] ?? "plaintext";
};
