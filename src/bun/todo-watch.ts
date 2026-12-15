import { watch, type FSWatcher } from "node:fs";
import { sep } from "node:path";
import { TODOS_DIR } from "../shared/todos";

/**
 * Watch a local workspace for changes under `todos/` made outside panqe (other
 * editors, scripts), batched: `onChange` gets the changed workspace-relative
 * paths once things settle for `delayMs`. The whole workspace is watched, so a
 * `todos/` folder created later is seen too.
 */
export const watchTodos = (
  root: string,
  onChange: (relPaths: string[]) => void,
  delayMs = 150,
): { stop: () => void } => {
  let pending = new Set<string>();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const flush = () => {
    const relPaths = [...pending];
    pending = new Set();
    onChange(relPaths);
  };
  let watcher: FSWatcher;
  try {
    watcher = watch(root, { recursive: true }, (_event, name) => {
      if (!name) return;
      const rel = name.toString().split(sep).join("/");
      if (rel !== TODOS_DIR && !rel.startsWith(`${TODOS_DIR}/`)) return;
      pending.add(rel);
      clearTimeout(timer);
      timer = setTimeout(flush, delayMs);
    });
  } catch {
    // A missing or unreadable workspace: nothing to watch.
    return { stop: () => {} };
  }
  watcher.on("error", () => {});
  return {
    stop: () => {
      clearTimeout(timer);
      watcher.close();
    },
  };
};
