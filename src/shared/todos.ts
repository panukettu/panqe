import { isValidFilename } from "./cloud";

export const TODOS_DIR = "todos";

export type TodoSubItem = {
  /** 1-based line number inside the task's primary markdown file. */
  line: number;
  /** Checkbox label text. */
  text: string;
  /** Whether the sub-todo is checked (`- [x]` / `- [X]`). */
  done: boolean;
  /** Visual nesting depth (0 = top-level, 1..3 = indented). */
  indent: number;
};

export type TodoTask = {
  name: string;
  /** Whether the task is checked off (`- [x]`) in the list's `<list>.md` file. */
  done: boolean;
  /** Workspace-relative path to the task's primary note file, e.g. `todos/sprint-a/task-1/task-1.md`. */
  mainFile: string;
  /** Workspace-relative paths of all files in this task folder (primary file first). */
  files: string[];
  /** Sub-todos parsed from `- [ ]` / `- [x]` checkboxes inside the task's primary markdown file. */
  subtasks: TodoSubItem[];
};

export type TodoList = {
  name: string;
  /** Workspace-relative path to the list's primary note file, e.g. `todos/sprint-a/sprint-a.md`. */
  mainFile: string;
  /** Workspace-relative paths of sibling files directly inside the list folder (primary file first). */
  files: string[];
  /** Task folders inside this todo list, sorted naturally. */
  tasks: TodoTask[];
};

export type TodoContext = {
  listName: string;
  taskName?: string;
  relPath: string;
};

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });
export const naturalCompare = (a: string, b: string) =>
  collator.compare(a, b) || (a < b ? -1 : a > b ? 1 : 0);

/** Safe single folder/file segment for todo names (no slashes, hidden dotfiles, "." or ".."). */
export const isValidTodoSegment = (name: string): boolean => {
  const trimmed = name.trim();
  return isValidFilename(trimmed) && !trimmed.startsWith(".");
};

/** Safe workspace-relative slash path where every segment is a valid plain filename. */
export const isValidRelativePath = (relPath: string): boolean => {
  const trimmed = relPath.trim();
  if (!trimmed || trimmed.startsWith("/") || trimmed.endsWith("/")) return false;
  const segments = trimmed.split("/");
  return (
    segments.length > 0 && segments.every((seg) => isValidFilename(seg) && !seg.startsWith("."))
  );
};

export const todoListMainRelPath = (listName: string): string =>
  `${TODOS_DIR}/${listName}/${listName}.md`;

export const todoTaskMainRelPath = (listName: string, taskName: string): string =>
  `${TODOS_DIR}/${listName}/${taskName}/${taskName}.md`;

export const todoFileRelPath = (listName: string, filename: string, taskName?: string): string =>
  taskName
    ? `${TODOS_DIR}/${listName}/${taskName}/${filename}`
    : `${TODOS_DIR}/${listName}/${filename}`;

export const sortScopedFiles = (files: readonly string[], mainFile: string): string[] => {
  const unique = [...new Set(files)];
  unique.sort((a, b) => {
    if (a === mainFile) return -1;
    if (b === mainFile) return 1;
    return naturalCompare(a, b);
  });
  return unique;
};

/**
 * Build structured `TodoList[]` from workspace-relative file paths under `todos/`.
 * Supports:
 *   - `todos/<list>/<file>` (list-level files, including `<list>.md`)
 *   - `todos/<list>/<task>/<file>` (task-level files, including `<task>.md`)
 * Also accepts optional `listDirs` and `taskDirs` (`<list>/<task>`) so empty
 * folders (e.g. a task whose files were deleted) remain visible.
 */
const CHECKBOX_LINE_RE = /^([ \t]*[-*+][ \t]+\[)([ xX])(\][ \t]+)(.+?)\s*$/;
const SUBTODO_LINE_RE = /^([ \t]*)((?:[-*+]|\d+[.)])[ \t]+\[)([ xX])(\][ \t]+)(.+?)([ \t]*)$/;
const FENCE_OPEN_RE = /^[ \t]*(`{3,}|~{3,})(.*)$/;

const measureIndent = (raw: string): number => {
  let spaces = 0;
  for (let i = 0; i < raw.length; i++) spaces += raw[i] === "\t" ? 2 : 1;
  return Math.min(3, Math.floor(spaces / 2));
};

const parseFenceOpen = (line: string): { char: string; len: number } | null => {
  const match = FENCE_OPEN_RE.exec(line);
  if (!match) return null;
  const marker = match[1]!;
  const info = match[2] ?? "";
  // CommonMark: backtick fence info strings cannot contain backticks (prevents matching inline ```code```).
  if (marker[0] === "`" && info.includes("`")) return null;
  return { char: marker[0]!, len: marker.length };
};

const isFenceClose = (line: string, char: string, minLen: number): boolean => {
  const match = /^[ \t]*(`{3,}|~{3,})[ \t]*$/.exec(line);
  return !!match && match[1]![0] === char && match[1]!.length >= minLen;
};

/**
 * Parse Markdown task checkboxes (`- [ ] ...`, `- [x] ...`, `1. [ ] ...`) inside a
 * task's `<task>.md` into sub-todos for the sidebar, ignoring fenced code blocks.
 */
export const parseTaskSubtodos = (markdown: string): TodoSubItem[] => {
  const items: TodoSubItem[] = [];
  const lines = markdown.split(/\r?\n/);
  let fenceChar: string | null = null;
  let fenceLen = 0;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    if (fenceChar) {
      if (isFenceClose(line, fenceChar, fenceLen)) {
        fenceChar = null;
        fenceLen = 0;
      }
      continue;
    }
    const open = parseFenceOpen(line);
    if (open) {
      fenceChar = open.char;
      fenceLen = open.len;
      continue;
    }
    const match = SUBTODO_LINE_RE.exec(line);
    if (!match) continue;
    const label = match[5]!.trim();
    if (!label) continue;
    items.push({
      line: i + 1,
      text: label,
      done: match[3]!.toLowerCase() === "x",
      indent: measureIndent(match[1]!),
    });
  }
  return items;
};

/** Toggle (or explicitly set) the checkbox at 1-based `lineNumber` inside `<task>.md`. */
export const toggleSubtodoLineInMarkdown = (
  markdown: string,
  lineNumber: number,
  explicitDone?: boolean,
): { content: string; done: boolean } | undefined => {
  if (!Number.isInteger(lineNumber) || lineNumber < 1) return undefined;
  const eol = markdown.includes("\r\n") ? "\r\n" : "\n";
  const hasTrailingNl = markdown.endsWith("\n");
  const body = hasTrailingNl ? markdown.slice(0, markdown.endsWith("\r\n") ? -2 : -1) : markdown;
  const lines = body ? body.split(/\r?\n/) : [];
  const idx = lineNumber - 1;
  if (idx < 0 || idx >= lines.length) return undefined;

  // Verify the target line isn't inside a fenced code block.
  let fenceChar: string | null = null;
  let fenceLen = 0;
  for (let i = 0; i <= idx; i++) {
    const line = lines[i]!;
    if (fenceChar) {
      if (isFenceClose(line, fenceChar, fenceLen)) {
        fenceChar = null;
        fenceLen = 0;
      }
      if (i === idx) return undefined;
      continue;
    }
    const open = parseFenceOpen(line);
    if (open) {
      if (i === idx) return undefined;
      fenceChar = open.char;
      fenceLen = open.len;
    }
  }

  const match = SUBTODO_LINE_RE.exec(lines[idx]!);
  if (!match) return undefined;
  const currentDone = match[3]!.toLowerCase() === "x";
  const nextDone = explicitDone ?? !currentDone;
  lines[idx] = `${match[1]}${match[2]}${nextDone ? "x" : " "}${match[4]}${match[5]}${match[6]}`;
  return {
    content: `${lines.join(eol)}${hasTrailingNl ? eol : ""}`,
    done: nextDone,
  };
};

/** Append `- [ ] <text>` after the last sub-todo checkbox (or at EOF) in `<task>.md`. */
export const addSubtodoInMarkdown = (
  markdown: string,
  text: string,
): { content: string; line: number } => {
  const clean = text.replace(/[\r\n]+/g, " ").trim();
  if (!clean) throw new Error("Sub-todo text cannot be empty.");
  const entry = `- [ ] ${clean}`;
  if (!markdown.trim()) return { content: `${entry}\n`, line: 1 };

  const eol = markdown.includes("\r\n") ? "\r\n" : "\n";
  const hasTrailingNl = markdown.endsWith("\n");
  const body = hasTrailingNl ? markdown.slice(0, markdown.endsWith("\r\n") ? -2 : -1) : markdown;
  const lines = body.split(/\r?\n/);

  let lastCheckbox = -1;
  let fenceChar: string | null = null;
  let fenceLen = 0;
  let unclosedFenceStart = -1;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    if (fenceChar) {
      if (isFenceClose(line, fenceChar, fenceLen)) {
        fenceChar = null;
        fenceLen = 0;
        unclosedFenceStart = -1;
      }
      continue;
    }
    const open = parseFenceOpen(line);
    if (open) {
      fenceChar = open.char;
      fenceLen = open.len;
      unclosedFenceStart = i;
      continue;
    }
    if (SUBTODO_LINE_RE.test(line)) lastCheckbox = i;
  }

  let insertIndex: number;
  if (lastCheckbox !== -1) {
    insertIndex = lastCheckbox + 1;
    lines.splice(insertIndex, 0, entry);
  } else if (unclosedFenceStart !== -1) {
    // Insert outside an unclosed trailing code fence so the new sub-todo stays parseable.
    insertIndex = unclosedFenceStart;
    lines.splice(insertIndex, 0, entry);
  } else {
    if (lines.length > 0 && lines.at(-1)!.trim() !== "") lines.push("");
    insertIndex = lines.length;
    lines.push(entry);
  }
  return { content: `${lines.join(eol)}${eol}`, line: insertIndex + 1 };
};

/** Extract the task identifier from a Markdown checklist item label (plain, `code`, or `[name](...)`). */
const extractChecklistTaskName = (rawLabel: string): string => {
  const trimmed = rawLabel.trim();
  const linkMatch = /^\[([^\]]+)\]\([^)]*\)/.exec(trimmed);
  if (linkMatch) return linkMatch[1]!.trim();
  const codeMatch = /^`([^`]+)`/.exec(trimmed);
  if (codeMatch) return codeMatch[1]!.trim();
  // Take first token before optional trailing description separated by ` — ` or ` - ` or `: `
  const sep = trimmed.search(/\s+(?:—|--|-)\s+|:\s+/);
  return (sep === -1 ? trimmed : trimmed.slice(0, sep)).trim();
};

/** Parse `- [ ] task` / `- [x] task` lines from `<list>.md` into a `taskName -> done` map. */
export const parseTodoChecklist = (markdown: string): Map<string, boolean> => {
  const result = new Map<string, boolean>();
  for (const line of markdown.split(/\r?\n/)) {
    const match = CHECKBOX_LINE_RE.exec(line);
    if (!match) continue;
    const done = match[2]!.toLowerCase() === "x";
    const name = extractChecklistTaskName(match[4]!);
    if (name) result.set(name, done);
  }
  return result;
};

/** Look up a task's done state in a parsed checklist map (exact match, then case-insensitive). */
export const lookupChecklistDone = (
  doneMap: ReadonlyMap<string, boolean> | undefined,
  taskName: string,
): boolean => {
  if (!doneMap) return false;
  const exact = doneMap.get(taskName);
  if (exact !== undefined) return exact;
  const lower = taskName.toLowerCase();
  for (const [key, value] of doneMap) {
    if (key.toLowerCase() === lower) return value;
  }
  return false;
};

const findChecklistLineIndex = (lines: readonly string[], taskName: string): number => {
  const lower = taskName.toLowerCase();
  let ciIndex = -1;
  for (let i = 0; i < lines.length; i++) {
    const match = CHECKBOX_LINE_RE.exec(lines[i]!);
    if (!match) continue;
    const name = extractChecklistTaskName(match[4]!);
    if (name === taskName) return i;
    if (ciIndex === -1 && name.toLowerCase() === lower) ciIndex = i;
  }
  return ciIndex;
};

const insertChecklistLine = (markdown: string, entry: string): string => {
  if (!markdown.trim()) return `${entry}\n`;
  const hasTrailingNl = markdown.endsWith("\n");
  const lines = (hasTrailingNl ? markdown.slice(0, -1) : markdown).split("\n");
  let lastCheckbox = -1;
  for (let i = 0; i < lines.length; i++) {
    if (CHECKBOX_LINE_RE.test(lines[i]!)) lastCheckbox = i;
  }
  if (lastCheckbox !== -1) {
    lines.splice(lastCheckbox + 1, 0, entry);
  } else {
    if (lines.length > 0 && lines.at(-1)!.trim() !== "") lines.push("");
    lines.push(entry);
  }
  return `${lines.join("\n")}\n`;
};

/**
 * Toggle (or explicitly set) the `- [ ]` / `- [x]` checkbox for `taskName` inside `<list>.md`.
 * Appends a new checkbox item if none exists yet.
 */
export const toggleTodoCheckboxInMarkdown = (
  markdown: string,
  taskName: string,
  explicitDone?: boolean,
): { content: string; done: boolean } => {
  const hasTrailingNl = markdown.endsWith("\n");
  const body = hasTrailingNl ? markdown.slice(0, -1) : markdown;
  const lines = body ? body.split("\n") : [];
  const idx = findChecklistLineIndex(lines, taskName);
  if (idx !== -1) {
    const match = CHECKBOX_LINE_RE.exec(lines[idx]!)!;
    const currentDone = match[2]!.toLowerCase() === "x";
    const nextDone = explicitDone ?? !currentDone;
    lines[idx] = `${match[1]}${nextDone ? "x" : " "}${match[3]}${match[4]}`;
    return { content: `${lines.join("\n")}${hasTrailingNl || !body ? "\n" : ""}`, done: nextDone };
  }
  const nextDone = explicitDone ?? true;
  return {
    content: insertChecklistLine(markdown, `- [${nextDone ? "x" : " "}] ${taskName}`),
    done: nextDone,
  };
};

/** Ensure `- [ ] <taskName>` exists in `<list>.md` when a new task is created. */
export const addTodoCheckboxInMarkdown = (markdown: string, taskName: string): string => {
  const lines = markdown.split(/\r?\n/);
  if (findChecklistLineIndex(lines, taskName) !== -1) return markdown;
  return insertChecklistLine(markdown, `- [ ] ${taskName}`);
};

const escapeRegExp = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Rename a task's checkbox entry inside `<list>.md` while preserving its `[ ]` / `[x]` status. */
export const renameTodoCheckboxInMarkdown = (
  markdown: string,
  oldName: string,
  newName: string,
): string => {
  const hasTrailingNl = markdown.endsWith("\n");
  const body = hasTrailingNl ? markdown.slice(0, -1) : markdown;
  if (!body) return markdown;
  const lines = body.split("\n");
  const idx = findChecklistLineIndex(lines, oldName);
  if (idx === -1) return markdown;
  const match = CHECKBOX_LINE_RE.exec(lines[idx]!)!;
  const updatedLabel = match[4]!.replace(new RegExp(escapeRegExp(oldName), "i"), () => newName);
  lines[idx] = `${match[1]}${match[2]}${match[3]}${updatedLabel}`;
  return `${lines.join("\n")}${hasTrailingNl ? "\n" : ""}`;
};

/** Remove a task's checkbox line from `<list>.md` when the task is deleted. */
export const removeTodoCheckboxInMarkdown = (markdown: string, taskName: string): string => {
  const hasTrailingNl = markdown.endsWith("\n");
  const body = hasTrailingNl ? markdown.slice(0, -1) : markdown;
  if (!body) return markdown;
  const lines = body.split("\n");
  const idx = findChecklistLineIndex(lines, taskName);
  if (idx === -1) return markdown;
  lines.splice(idx, 1);
  return lines.length ? `${lines.join("\n")}${hasTrailingNl ? "\n" : ""}` : "";
};

export const parseTodoTree = (
  relPaths: readonly string[],
  listDirs: readonly string[] = [],
  taskDirs: readonly { list: string; task: string }[] = [],
  doneByList?: ReadonlyMap<string, ReadonlyMap<string, boolean>>,
  subtasksByTask?: ReadonlyMap<string, TodoSubItem[]>,
): TodoList[] => {
  const lists = new Map<
    string,
    {
      files: Set<string>;
      tasks: Map<string, Set<string>>;
    }
  >();

  const ensureList = (name: string) => {
    let entry = lists.get(name);
    if (!entry) {
      entry = { files: new Set(), tasks: new Map() };
      lists.set(name, entry);
    }
    return entry;
  };

  for (const name of listDirs) {
    if (isValidTodoSegment(name)) ensureList(name);
  }
  for (const { list, task } of taskDirs) {
    if (!isValidTodoSegment(list) || !isValidTodoSegment(task)) continue;
    const entry = ensureList(list);
    if (!entry.tasks.has(task)) entry.tasks.set(task, new Set());
  }

  for (const raw of relPaths) {
    const normalized = raw.replace(/^\/+/, "");
    const parts = normalized.split("/").filter(Boolean);
    if (parts[0] !== TODOS_DIR) continue;
    if (parts.length < 3 || parts.length > 4) continue;
    if (parts.some((p) => !isValidTodoSegment(p))) continue;

    const listName = parts[1]!;
    const entry = ensureList(listName);
    if (parts.length === 3) {
      entry.files.add(normalized);
    } else {
      const taskName = parts[2]!;
      let taskFiles = entry.tasks.get(taskName);
      if (!taskFiles) {
        taskFiles = new Set();
        entry.tasks.set(taskName, taskFiles);
      }
      taskFiles.add(normalized);
    }
  }

  const result: TodoList[] = [];
  for (const [listName, entry] of lists) {
    const mainFile = todoListMainRelPath(listName);
    const listFiles = sortScopedFiles([...entry.files], mainFile);
    const tasks: TodoTask[] = [];
    const doneMap = doneByList?.get(listName);
    for (const [taskName, taskFiles] of entry.tasks) {
      const taskMain = todoTaskMainRelPath(listName, taskName);
      const sortedTaskFiles = sortScopedFiles([...taskFiles], taskMain);
      const resolvedMain = sortedTaskFiles.includes(taskMain)
        ? taskMain
        : (sortedTaskFiles[0] ?? taskMain);
      tasks.push({
        name: taskName,
        done: lookupChecklistDone(doneMap, taskName),
        mainFile: resolvedMain,
        files: sortedTaskFiles,
        subtasks: subtasksByTask?.get(resolvedMain) ?? [],
      });
    }
    tasks.sort((a, b) => naturalCompare(a.name, b.name));
    const resolvedListMain = listFiles.includes(mainFile) ? mainFile : (listFiles[0] ?? mainFile);
    result.push({
      name: listName,
      mainFile: resolvedListMain,
      files: listFiles,
      tasks,
    });
  }

  result.sort((a, b) => naturalCompare(a.name, b.name));
  return result;
};

/**
 * Determine whether `docPath` is inside `<workspaceRoot>/todos/<list>/...` and return its
 * active list, optional task, and workspace-relative path.
 */
export const parseTodoContext = (
  docPath: string | undefined,
  workspaceRoot: string | undefined,
): TodoContext | undefined => {
  if (!docPath || !workspaceRoot) return undefined;
  const root = workspaceRoot.replace(/\/+$/, "");
  const prefix = `${root}/${TODOS_DIR}/`;
  if (!docPath.startsWith(prefix)) return undefined;
  const tail = docPath.slice(prefix.length);
  const parts = tail.split("/").filter(Boolean);
  if (parts.length < 2 || parts.length > 3) return undefined;
  const listName = parts[0]!;
  const taskName = parts.length === 3 ? parts[1]! : undefined;
  return {
    listName,
    ...(taskName && { taskName }),
    relPath: `${TODOS_DIR}/${tail}`,
  };
};

/** Tasks numbered from 1 across lists, in listing order: the numbers `panqe todos ls` prints. */
export const numberedTasks = (lists: readonly TodoList[]) =>
  lists.flatMap((list) =>
    list.tasks.map((task) => ({ list: list.name, task: task.name, done: task.done })),
  );

/** The task `panqe todos rm <index>` names, if any. */
export const todoAtIndex = (lists: readonly TodoList[], index: number) =>
  Number.isInteger(index) && index >= 1 ? numberedTasks(lists)[index - 1] : undefined;

/** `panqe todos ls` output: each list, then its tasks with their numbers and checkboxes. */
export const formatTodoListing = (lists: readonly TodoList[]): string => {
  const width = String(numberedTasks(lists).length).length;
  let n = 0;
  const lines: string[] = [];
  for (const list of lists) {
    const done = list.tasks.filter((t) => t.done).length;
    lines.push(list.tasks.length ? `${list.name} (${done}/${list.tasks.length})` : list.name);
    if (list.tasks.length === 0) lines.push(`  ${" ".repeat(width)}  (no tasks)`);
    for (const task of list.tasks) {
      n += 1;
      lines.push(`  ${String(n).padStart(width)}  [${task.done ? "x" : " "}] ${task.name}`);
    }
  }
  return lines.join("\n");
};
