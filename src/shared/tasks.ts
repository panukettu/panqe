import { isValidFilename } from "./cloud";

export const TASKS_DIR = "tasks";
/** Where task lists lived before 0.9. */
export const LEGACY_TASKS_DIR = "todos";

/** Move `todos/` to `tasks/` when only `todos/` exists. True when moved. */
export const moveLegacyTaskFolder = async (tree: {
  has: (relDir: string) => Promise<boolean>;
  rename: (oldRelDir: string, newRelDir: string) => Promise<void>;
}): Promise<boolean> => {
  if (!(await tree.has(LEGACY_TASKS_DIR)) || (await tree.has(TASKS_DIR))) return false;
  await tree.rename(LEGACY_TASKS_DIR, TASKS_DIR);
  return true;
};

export type Subtask = {
  /** 1-based line number inside the task's primary markdown file. */
  line: number;
  /** Checkbox label text. */
  text: string;
  /** Whether the sub-task is checked (`- [x]` / `- [X]`). */
  done: boolean;
  /** Visual nesting depth (0 = top-level, 1..3 = indented). */
  indent: number;
};

export type Task = {
  name: string;
  /** Whether the task is checked off (`- [x]`) in the list's `<list>.md` file. */
  done: boolean;
  /** Workspace-relative path to the task's primary note file, e.g. `tasks/sprint-a/task-1/task-1.md`. */
  mainFile: string;
  /** Workspace-relative paths of all files in this task folder (primary file first). */
  files: string[];
  /** Sub-tasks parsed from `- [ ]` / `- [x]` checkboxes inside the task's primary markdown file. */
  subtasks: Subtask[];
};

export type TaskList = {
  name: string;
  /** Workspace-relative path to the list's primary note file, e.g. `tasks/sprint-a/sprint-a.md`. */
  mainFile: string;
  /** Workspace-relative paths of sibling files directly inside the list folder (primary file first). */
  files: string[];
  /** Task folders inside this task list, sorted naturally. */
  tasks: Task[];
};

export type TaskContext = {
  listName: string;
  taskName?: string;
  relPath: string;
};

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });
export const naturalCompare = (a: string, b: string) =>
  collator.compare(a, b) || (a < b ? -1 : a > b ? 1 : 0);

/** Safe single folder/file segment for task names (no slashes, hidden dotfiles, "." or ".."). */
export const isValidTaskSegment = (name: string): boolean => {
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

export const taskListMainRelPath = (listName: string): string =>
  `${TASKS_DIR}/${listName}/${listName}.md`;

export const taskMainRelPath = (listName: string, taskName: string): string =>
  `${TASKS_DIR}/${listName}/${taskName}/${taskName}.md`;

export const taskFileRelPath = (listName: string, filename: string, taskName?: string): string =>
  taskName
    ? `${TASKS_DIR}/${listName}/${taskName}/${filename}`
    : `${TASKS_DIR}/${listName}/${filename}`;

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
 * Build structured `TaskList[]` from workspace-relative file paths under `tasks/`.
 * Supports:
 *   - `tasks/<list>/<file>` (list-level files, including `<list>.md`)
 *   - `tasks/<list>/<task>/<file>` (task-level files, including `<task>.md`)
 * Also accepts optional `listDirs` and `taskDirs` (`<list>/<task>`) so empty
 * folders (e.g. a task whose files were deleted) remain visible.
 */
const CHECKBOX_LINE_RE = /^([ \t]*[-*+][ \t]+\[)([ xX])(\][ \t]+)(.+?)\s*$/;
const SUBTASK_LINE_RE = /^([ \t]*)((?:[-*+]|\d+[.)])[ \t]+\[)([ xX])(\][ \t]+)(.+?)([ \t]*)$/;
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
 * task's `<task>.md` into sub-tasks for the sidebar, ignoring fenced code blocks.
 */
export const parseTaskSubtasks = (markdown: string): Subtask[] => {
  const items: Subtask[] = [];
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
    const match = SUBTASK_LINE_RE.exec(line);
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

const indentWidth = (line: string): number => {
  let width = 0;
  for (const ch of line) {
    if (ch === " ") width += 1;
    else if (ch === "\t") width += 2;
    else break;
  }
  return width;
};

/**
 * Parent checkboxes to flip after the checkboxes on `changedLines` (1-based) changed: a
 * checkbox with nested checkboxes is done exactly when all of them are, applied upwards.
 * A nested checkbox's parent is the closest less-indented line above it, when that is a
 * checkbox; fenced code is skipped. `mark` is the column of the `x`/space to replace.
 */
export const checkboxParentChanges = (
  markdown: string,
  changedLines: readonly number[],
): { line: number; done: boolean; mark: number }[] => {
  const lines = markdown.split(/\r?\n/);
  type Box = { done: boolean; mark: number; parent?: number; children: number[] };
  const boxes = new Map<number, Box>();
  const stack: { idx: number; indent: number; box: boolean }[] = [];
  let fenceChar: string | null = null;
  let fenceLen = 0;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    if (fenceChar) {
      if (isFenceClose(line, fenceChar, fenceLen)) fenceChar = null;
      continue;
    }
    const open = parseFenceOpen(line);
    if (open) {
      fenceChar = open.char;
      fenceLen = open.len;
      continue;
    }
    if (!line.trim()) continue;
    const indent = indentWidth(line);
    while (stack.length && stack.at(-1)!.indent >= indent) stack.pop();
    const match = SUBTASK_LINE_RE.exec(line);
    const top = stack.at(-1);
    if (match && match[5]!.trim()) {
      const parent = top?.box ? top.idx : undefined;
      boxes.set(i, {
        done: match[3]!.toLowerCase() === "x",
        mark: match[1]!.length + match[2]!.length,
        parent,
        children: [],
      });
      if (parent !== undefined) boxes.get(parent)!.children.push(i);
    }
    stack.push({ idx: i, indent, box: boxes.has(i) });
  }

  const flips = new Map<number, boolean>();
  for (const changed of changedLines) {
    let parent = boxes.get(changed - 1)?.parent;
    while (parent !== undefined) {
      const box = boxes.get(parent)!;
      const done = box.children.every((child) => boxes.get(child)!.done);
      if (done === box.done) break;
      box.done = done;
      flips.set(parent, done);
      parent = box.parent;
    }
  }
  return [...flips].map(([idx, done]) => ({ line: idx + 1, done, mark: boxes.get(idx)!.mark }));
};

const setCheckboxDone = (line: string, done: boolean): string => {
  const match = SUBTASK_LINE_RE.exec(line);
  return match
    ? `${match[1]}${match[2]}${done ? "x" : " "}${match[4]}${match[5]}${match[6]}`
    : line;
};

/** Toggle (or explicitly set) the checkbox at 1-based `lineNumber` inside `<task>.md`. */
export const toggleSubtaskLineInMarkdown = (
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

  const match = SUBTASK_LINE_RE.exec(lines[idx]!);
  if (!match) return undefined;
  const currentDone = match[3]!.toLowerCase() === "x";
  const nextDone = explicitDone ?? !currentDone;
  lines[idx] = `${match[1]}${match[2]}${nextDone ? "x" : " "}${match[4]}${match[5]}${match[6]}`;
  for (const flip of checkboxParentChanges(lines.join("\n"), [lineNumber])) {
    lines[flip.line - 1] = setCheckboxDone(lines[flip.line - 1]!, flip.done);
  }
  return {
    content: `${lines.join(eol)}${hasTrailingNl ? eol : ""}`,
    done: nextDone,
  };
};

/** Append `- [ ] <text>` after the last sub-task checkbox (or at EOF) in `<task>.md`. */
export const addSubtaskInMarkdown = (
  markdown: string,
  text: string,
): { content: string; line: number } => {
  const clean = text.replace(/[\r\n]+/g, " ").trim();
  if (!clean) throw new Error("Sub-task text cannot be empty.");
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
    if (SUBTASK_LINE_RE.test(line)) lastCheckbox = i;
  }

  let insertIndex: number;
  if (lastCheckbox !== -1) {
    insertIndex = lastCheckbox + 1;
    lines.splice(insertIndex, 0, entry);
  } else if (unclosedFenceStart !== -1) {
    // Insert outside an unclosed trailing code fence so the new sub-task stays parseable.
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
export const parseTaskChecklist = (markdown: string): Map<string, boolean> => {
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

/** Snapshot just the primary note while the document is current. The returned
 * updater applies it to the latest sidebar state, including any queued edits. */
export const taskEdit = (ctx: TaskContext, text: () => string, current: readonly TaskList[]) => {
  if (ctx.taskName) {
    if (!/\.mdx?$/i.test(ctx.relPath)) return;
    const list = current.find((item) => item.name === ctx.listName);
    const task = list?.tasks.find((item) => item.name === ctx.taskName);
    if (task?.mainFile !== ctx.relPath) return;
  } else if (ctx.relPath !== taskListMainRelPath(ctx.listName)) return;

  const checklist = ctx.taskName ? undefined : parseTaskChecklist(text());
  const subtasks = ctx.taskName ? parseTaskSubtasks(text()) : undefined;
  return (lists: TaskList[]): TaskList[] => {
    const list = lists.find((item) => item.name === ctx.listName);
    if (!list) return lists;
    let tasks: Task[] | undefined;
    list.tasks.forEach((task, i) => {
      if (checklist) {
        const done = lookupChecklistDone(checklist, task.name);
        if (task.done !== done) (tasks ??= list.tasks.slice())[i] = { ...task, done };
      } else if (subtasks && task.name === ctx.taskName && task.mainFile === ctx.relPath) {
        const same =
          task.subtasks.length === subtasks.length &&
          task.subtasks.every((old, j) => {
            const next = subtasks[j]!;
            return (
              old.line === next.line &&
              old.text === next.text &&
              old.done === next.done &&
              old.indent === next.indent
            );
          });
        if (!same) (tasks ??= list.tasks.slice())[i] = { ...task, subtasks };
      }
    });
    if (!tasks) return lists;
    const updated = { ...list, tasks };
    return lists.map((item) => (item === list ? updated : item));
  };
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
export const toggleTaskCheckboxInMarkdown = (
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
export const addTaskCheckboxInMarkdown = (markdown: string, taskName: string): string => {
  const lines = markdown.split(/\r?\n/);
  if (findChecklistLineIndex(lines, taskName) !== -1) return markdown;
  return insertChecklistLine(markdown, `- [ ] ${taskName}`);
};

const escapeRegExp = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Rename a task's checkbox entry inside `<list>.md` while preserving its `[ ]` / `[x]` status. */
export const renameTaskCheckboxInMarkdown = (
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
export const removeTaskCheckboxInMarkdown = (markdown: string, taskName: string): string => {
  const hasTrailingNl = markdown.endsWith("\n");
  const body = hasTrailingNl ? markdown.slice(0, -1) : markdown;
  if (!body) return markdown;
  const lines = body.split("\n");
  const idx = findChecklistLineIndex(lines, taskName);
  if (idx === -1) return markdown;
  lines.splice(idx, 1);
  return lines.length ? `${lines.join("\n")}${hasTrailingNl ? "\n" : ""}` : "";
};

export const parseTaskTree = (
  relPaths: readonly string[],
  listDirs: readonly string[] = [],
  taskDirs: readonly { list: string; task: string }[] = [],
  doneByList?: ReadonlyMap<string, ReadonlyMap<string, boolean>>,
  subtasksByTask?: ReadonlyMap<string, Subtask[]>,
): TaskList[] => {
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
    if (isValidTaskSegment(name)) ensureList(name);
  }
  for (const { list, task } of taskDirs) {
    if (!isValidTaskSegment(list) || !isValidTaskSegment(task)) continue;
    const entry = ensureList(list);
    if (!entry.tasks.has(task)) entry.tasks.set(task, new Set());
  }

  for (const raw of relPaths) {
    const normalized = raw.replace(/^\/+/, "");
    const parts = normalized.split("/").filter(Boolean);
    if (parts[0] !== TASKS_DIR) continue;
    if (parts.length < 3 || parts.length > 4) continue;
    if (parts.some((p) => !isValidTaskSegment(p))) continue;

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

  const result: TaskList[] = [];
  for (const [listName, entry] of lists) {
    const mainFile = taskListMainRelPath(listName);
    const listFiles = sortScopedFiles([...entry.files], mainFile);
    const tasks: Task[] = [];
    const doneMap = doneByList?.get(listName);
    for (const [taskName, taskFiles] of entry.tasks) {
      const taskMain = taskMainRelPath(listName, taskName);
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
 * Determine whether `docPath` is inside `<workspaceRoot>/tasks/<list>/...` and return its
 * active list, optional task, and workspace-relative path.
 */
export const parseTaskContext = (
  docPath: string | undefined,
  workspaceRoot: string | undefined,
): TaskContext | undefined => {
  if (!docPath || !workspaceRoot) return undefined;
  const root = workspaceRoot.replace(/\/+$/, "");
  const prefix = `${root}/${TASKS_DIR}/`;
  if (!docPath.startsWith(prefix)) return undefined;
  const tail = docPath.slice(prefix.length);
  const parts = tail.split("/").filter(Boolean);
  if (parts.length < 2 || parts.length > 3) return undefined;
  const listName = parts[0]!;
  const taskName = parts.length === 3 ? parts[1]! : undefined;
  return {
    listName,
    ...(taskName && { taskName }),
    relPath: `${TASKS_DIR}/${tail}`,
  };
};

/** Tasks numbered from 1 across lists, in listing order: the numbers `panqe tasks ls` prints. */
export const numberedTasks = (lists: readonly TaskList[]) =>
  lists.flatMap((list) =>
    list.tasks.map((task) => ({ list: list.name, task: task.name, done: task.done })),
  );

/** The task `panqe tasks rm <index>` names, if any. */
export const taskAtIndex = (lists: readonly TaskList[], index: number) =>
  Number.isInteger(index) && index >= 1 ? numberedTasks(lists)[index - 1] : undefined;

/** `panqe tasks ls` output: each list, then its tasks with their numbers and checkboxes. */
export const formatTaskListing = (lists: readonly TaskList[]): string => {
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
