import { parseTaskSubtasks, toggleTaskCheckboxInMarkdown } from "./tasks";

/** Saved task folders: `task-templates/<template>/…` beside `tasks/` in a workspace. */
export const TEMPLATES_DIR = "task-templates";

/** A deleted task can leave its checked box behind. Its replacement starts unchecked. */
export const templateListText = (text: string, list: string, task: string) =>
  toggleTaskCheckboxInMarkdown(text || `# ${list}\n`, task, false).content;

export const isMarkdown = (path: string) => /\.mdx?$/i.test(path);

/** Every checked Markdown checkbox unchecked, outside fenced code; other text is untouched. */
export const uncheckMarkdown = (markdown: string): string => {
  const lines = markdown.split("\n");
  for (const { line, done } of parseTaskSubtasks(markdown)) {
    if (done) lines[line - 1] = lines[line - 1]!.replace(/\[[xX]\]/, "[ ]");
  }
  return lines.join("\n");
};

/** Retitle a note whose first line with text is `# <oldName>`. */
const retitle = (markdown: string, oldName: string, newName: string): string => {
  const match = /^(\s*#[ \t]+)(.*?)([ \t]*)(?=\r?\n|$)/.exec(markdown);
  if (match?.[2] !== oldName) return markdown;
  return match[1] + newName + match[3] + markdown.slice(match[0].length);
};

/**
 * Where each file of a task folder goes in its copy: `<oldName>.md` becomes `<newName>.md`,
 * the rest keep their path. Throws when that would put two files in one place.
 */
export const copiedPaths = (
  files: readonly string[],
  oldName: string,
  newName: string,
): Map<string, string> => {
  const main = `${oldName}.md`;
  const renamed = `${newName}.md`;
  const clash = files.some((f) => f !== main && f.toLowerCase() === renamed.toLowerCase());
  if (clash && files.includes(main))
    throw new Error(`This folder already has another "${renamed}": pick a different name.`);
  return new Map(files.map((file) => [file, file === main ? renamed : file]));
};

/** A copied file's text: checkboxes unchecked, and the main note retitled. */
export const copiedText = (file: string, text: string, oldName: string, newName: string) => {
  if (!isMarkdown(file)) return text;
  const fresh = uncheckMarkdown(text);
  return file === `${oldName}.md` ? retitle(fresh, oldName, newName) : fresh;
};
