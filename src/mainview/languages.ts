/** CodeMirror support for languageForPath's ids, and the languages fenced Markdown code can use. */
import { javascript } from "@codemirror/lang-javascript";
import { json, jsonLanguage } from "@codemirror/lang-json";
import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { LanguageDescription, LanguageSupport, StreamLanguage } from "@codemirror/language";
import { shell as shellMode } from "@codemirror/legacy-modes/mode/shell";
import { styleTags } from "@lezer/highlight";
import type { Extension } from "@codemirror/state";
import type { LanguageId } from "../shared/languages";
import { listMark } from "./themes/codemirror";

export const shellLanguage = StreamLanguage.define(shellMode);
export { jsonLanguage };

const supports: Record<Exclude<LanguageId, "markdown" | "plaintext">, () => LanguageSupport> = {
  typescript: () => javascript({ typescript: true }),
  tsx: () => javascript({ typescript: true, jsx: true }),
  javascript: () => javascript(),
  jsx: () => javascript({ jsx: true }),
  json: () => json(),
  shell: () => new LanguageSupport(shellLanguage),
};

/** Built once: a LanguageSupport carries parser state worth sharing between files. */
const cache = new Map<LanguageId, Extension>();

const fenced = (name: keyof typeof supports, alias: string[]) =>
  LanguageDescription.of({ name, alias, load: async () => support(name) as LanguageSupport });

const markdownSupport = () => [
  markdown({
    base: markdownLanguage,
    codeLanguages: [
      fenced("typescript", ["ts", "mts", "cts"]),
      fenced("tsx", []),
      fenced("javascript", ["js", "mjs", "cjs"]),
      fenced("jsx", []),
      fenced("json", ["jsonc"]),
      fenced("shell", ["sh", "bash", "zsh", "shellscript"]),
    ],
    // List bullets get their own tag (VS Code themes colour them, not the item text).
    extensions: { props: [styleTags({ ListMark: listMark })] },
  }),
  // Include backticks so selecting text and typing ` wraps it in inline code.
  markdownLanguage.data.of({ closeBrackets: { brackets: ["(", "[", "{", "'", '"', "`"] } }),
];

export const support = (id: LanguageId): Extension => {
  let found = cache.get(id);
  if (!found) {
    found = id === "plaintext" ? [] : id === "markdown" ? markdownSupport() : supports[id]();
    cache.set(id, found);
  }
  return found;
};
