import { fileName } from "../shared/cloud";
import type { TodoList, TodoTask } from "../shared/todos";

type TodoBarProps = {
  list: TodoList;
  activeTask?: TodoTask;
  activeRelPath: string;
  dirtyRelPaths: ReadonlySet<string>;
  hasCloud: boolean;
  onOpenRelPath: (relPath: string) => void;
  onOpenTodoSwitcher: () => void;
  onNewTask: () => void;
  onNewFile: () => void;
  onDeleteTask: (task: TodoTask) => void;
  onDeleteFile: (relPath: string) => void;
  onExitTodo: () => void;
};

/**
 * Compact two-row bar shown at the top of the editor when a file under `todos/<list>/` is open:
 * - Row 1: active todo list + numbered task pills (`Cmd+1`..`Cmd+9`) + quick add/switch controls.
 * - Row 2: file tab bar for the active task (or list root) so sibling files (e.g. JSON/TS) are one click away.
 */
export function TodoBar({
  list,
  activeTask,
  activeRelPath,
  dirtyRelPaths,
  hasCloud,
  onOpenRelPath,
  onOpenTodoSwitcher,
  onNewTask,
  onNewFile,
  onDeleteTask,
  onDeleteFile,
  onExitTodo,
}: TodoBarProps) {
  const scopeFiles = activeTask ? activeTask.files : list.files;
  const primaryFile = activeTask ? activeTask.mainFile : list.mainFile;
  const shownFiles = scopeFiles.includes(activeRelPath)
    ? scopeFiles
    : [activeRelPath, ...scopeFiles];

  return (
    <div
      className={hasCloud ? "todo-bar has-cloud" : "todo-bar"}
      role="navigation"
      aria-label={`Todo list ${list.name}`}
    >
      <div className="todo-tasks-row">
        <button
          type="button"
          className={!activeTask ? "todo-list-btn active" : "todo-list-btn"}
          title={`Open ${fileName(list.mainFile)} (list notes)`}
          onClick={() => onOpenRelPath(list.mainFile)}
        >
          {list.name}
        </button>

        <span className="todo-sep" aria-hidden="true" />

        <div className="todo-tasks-strip" role="tablist" aria-label="Tasks">
          {list.tasks.map((task, idx) => {
            const active = activeTask?.name === task.name;
            const shortcutNum = idx < 9 ? idx + 1 : undefined;
            const extraCount = task.files.length > 1 ? task.files.length : 0;
            return (
              <div key={task.name} className={active ? "todo-task-pill active" : "todo-task-pill"}>
                <button
                  type="button"
                  role="tab"
                  aria-selected={active}
                  className="todo-task-btn"
                  title={shortcutNum ? `${task.name} (⌘${shortcutNum})` : task.name}
                  onClick={() => onOpenRelPath(task.mainFile)}
                >
                  {shortcutNum !== undefined && (
                    <span className="todo-task-num">{shortcutNum}</span>
                  )}
                  <span className="todo-task-name">{task.name}</span>
                  {extraCount > 0 && (
                    <span className="todo-task-count" title={`${extraCount} files in task`}>
                      {extraCount}
                    </span>
                  )}
                </button>
                <button
                  type="button"
                  className="todo-pill-del"
                  aria-label={`Delete task ${task.name}`}
                  title={`Delete task "${task.name}"`}
                  onClick={(e) => {
                    e.stopPropagation();
                    onDeleteTask(task);
                  }}
                >
                  ×
                </button>
              </div>
            );
          })}
          <button
            type="button"
            className="todo-icon-action"
            title="New task (⌥⇧T)"
            aria-label="New task"
            onClick={onNewTask}
          >
            +
          </button>
        </div>

        <div className="todo-row-actions">
          <button
            type="button"
            className="todo-text-action"
            title="Switch or create todo list (⌥T)"
            onClick={onOpenTodoSwitcher}
          >
            lists
          </button>
          <button
            type="button"
            className="todo-icon-action"
            title="Exit todo view back to scratch file"
            aria-label="Exit todo view"
            onClick={onExitTodo}
          >
            ×
          </button>
        </div>
      </div>

      <div className="todo-files-row" role="tablist" aria-label="Files in scope">
        <span className="todo-scope-label">{activeTask ? activeTask.name : "list"}</span>
        <div className="todo-tabs-strip">
          {shownFiles.map((relPath) => {
            const active = relPath === activeRelPath;
            const dirty = dirtyRelPaths.has(relPath);
            const isPrimary = relPath === primaryFile;
            const name = fileName(relPath);
            return (
              <div key={relPath} className={active ? "todo-file-tab active" : "todo-file-tab"}>
                <button
                  type="button"
                  role="tab"
                  aria-selected={active}
                  className="todo-file-btn"
                  title={relPath}
                  onClick={() => onOpenRelPath(relPath)}
                >
                  {dirty && <span className="todo-tab-dirty" title="Unsaved edits" />}
                  <span>{name}</span>
                </button>
                {!isPrimary && (
                  <button
                    type="button"
                    className="todo-tab-del"
                    aria-label={`Delete ${name}`}
                    title={`Delete "${name}"`}
                    onClick={(e) => {
                      e.stopPropagation();
                      onDeleteFile(relPath);
                    }}
                  >
                    ×
                  </button>
                )}
              </div>
            );
          })}
          <button
            type="button"
            className="todo-icon-action"
            title={
              activeTask ? `Add file inside ${activeTask.name}/` : `Add file inside ${list.name}/`
            }
            aria-label="Add file in current todo scope"
            onClick={onNewFile}
          >
            +
          </button>
        </div>
      </div>
    </div>
  );
}
