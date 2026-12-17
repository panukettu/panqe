import type { TaskContext, TaskList } from "../shared/tasks";

/** List names, list/task pairs, and the list-level "list files" disclosures. */
export type TaskExpansion = {
  lists: ReadonlySet<string>;
  tasks: ReadonlySet<string>;
  files: ReadonlySet<string>;
};

export const emptyExpansion = (): TaskExpansion => ({
  lists: new Set(),
  tasks: new Set(),
  files: new Set(),
});

export const setExpanded = (
  state: TaskExpansion,
  section: keyof TaskExpansion,
  key: string,
  open: boolean,
): TaskExpansion => {
  if (state[section].has(key) === open) return state;
  const keys = new Set(state[section]);
  if (open) keys.add(key);
  else keys.delete(key);
  return { ...state, [section]: keys };
};

export type TaskRow = { path: string; line?: number };

/** One stop per document or checkbox. The overview also appears under list files. */
export function visibleTaskRows(lists: readonly TaskList[], open: TaskExpansion): TaskRow[] {
  const rows: TaskRow[] = [];
  for (const list of lists) {
    rows.push({ path: list.mainFile });
    if (!open.lists.has(list.name)) continue;
    for (const task of list.tasks) {
      rows.push({ path: task.mainFile });
      if (!open.tasks.has(`${list.name}/${task.name}`)) continue;
      for (const sub of task.subtasks) rows.push({ path: task.mainFile, line: sub.line });
      for (const path of task.files) if (path !== task.mainFile) rows.push({ path });
    }
    if (open.files.has(list.name)) {
      for (const path of list.files) if (path !== list.mainFile) rows.push({ path });
    }
  }
  return rows;
}

/** Folded descendants count as their visible parent, even if the editor still shows one. */
export function adjacentTaskRow(
  lists: readonly TaskList[],
  open: TaskExpansion,
  ctx: TaskContext,
  line: number | undefined,
  step: 1 | -1,
): TaskRow | undefined {
  const list = lists.find((item) => item.name === ctx.listName);
  if (!list) return;
  const rows = visibleTaskRows(lists, open);
  const task = list.tasks.find((item) => item.name === ctx.taskName);
  let index = rows.findIndex((row) => row.path === ctx.relPath && row.line === line);
  if (index < 0) index = rows.findIndex((row) => row.path === ctx.relPath);
  if (index < 0 && task) index = rows.findIndex((row) => row.path === task.mainFile);
  if (index < 0) index = rows.findIndex((row) => row.path === list.mainFile);
  return rows[index + step];
}
