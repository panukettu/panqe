import { isValidFilename } from "./cloud";

export const TODOS_DIR = "todos";

export type TodoTask = {
  name: string;
  /** Workspace-relative path to the task's primary note file, e.g. `todos/sprint-a/task-1/task-1.md`. */
  mainFile: string;
  /** Workspace-relative paths of all files in this task folder (primary file first). */
  files: string[];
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
const naturalCompare = (a: string, b: string) =>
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

const sortScopedFiles = (files: readonly string[], mainFile: string): string[] => {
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
export const parseTodoTree = (
  relPaths: readonly string[],
  listDirs: readonly string[] = [],
  taskDirs: readonly { list: string; task: string }[] = [],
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
    for (const [taskName, taskFiles] of entry.tasks) {
      const taskMain = todoTaskMainRelPath(listName, taskName);
      const sortedTaskFiles = sortScopedFiles([...taskFiles], taskMain);
      const resolvedMain = sortedTaskFiles.includes(taskMain)
        ? taskMain
        : (sortedTaskFiles[0] ?? taskMain);
      tasks.push({
        name: taskName,
        mainFile: resolvedMain,
        files: sortedTaskFiles,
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
