import { useState } from "react";
import { fileName } from "../shared/cloud";
import { isValidTodoSegment, type TodoList, type TodoTask } from "../shared/todos";

type TodoSidebarProps = {
  list?: TodoList;
  lists: readonly TodoList[];
  loading?: boolean;
  showShortcuts?: boolean;
  activeTask?: TodoTask;
  activeRelPath?: string;
  dirtyRelPaths: ReadonlySet<string>;
  onSelectList: (listName: string) => void;
  onCreateList: (listName: string) => void;
  onToggleTaskDone: (list: TodoList, task: TodoTask) => void;
  onOpenRelPath: (relPath: string) => void;
  onQuickAddTask: (list: TodoList, taskName: string) => void;
  onDeleteTask: (list: TodoList, task: TodoTask) => void;
  onNewListFile: (list: TodoList) => void;
  onClose: () => void;
};

/**
 * Simple, interactive left checklist sidebar for todos.
 * Works both inside a todo list and alongside any scratch file, synced directly
 * with `- [ ]` / `- [x]` checkboxes inside `<list>.md`.
 */
export function TodoSidebar({
  list,
  lists,
  loading = false,
  showShortcuts = false,
  activeTask,
  activeRelPath,
  dirtyRelPaths,
  onSelectList,
  onCreateList,
  onToggleTaskDone,
  onOpenRelPath,
  onQuickAddTask,
  onDeleteTask,
  onNewListFile,
  onClose,
}: TodoSidebarProps) {
  const [newTaskName, setNewTaskName] = useState("");
  const [newListName, setNewListName] = useState("");

  const doneCount = list ? list.tasks.filter((t) => t.done).length : 0;
  const totalCount = list ? list.tasks.length : 0;
  const allDone = totalCount > 0 && doneCount === totalCount;

  const submitNewTask = (e: React.FormEvent) => {
    e.preventDefault();
    if (!list) return;
    const trimmed = newTaskName.trim();
    if (!trimmed || !isValidTodoSegment(trimmed)) return;
    setNewTaskName("");
    onQuickAddTask(list, trimmed);
  };

  const submitNewList = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newListName.trim();
    if (!trimmed || !isValidTodoSegment(trimmed)) return;
    setNewListName("");
    onCreateList(trimmed);
  };

  return (
    <aside
      className="todo-sidebar"
      aria-label={list ? `Checklist for ${list.name}` : "Todo checklist"}
    >
      <header className="todo-sidebar-header">
        {list ? (
          <button
            type="button"
            className={
              activeRelPath === list.mainFile ? "todo-sidebar-title active" : "todo-sidebar-title"
            }
            title={`Open ${fileName(list.mainFile)}`}
            onClick={() => onOpenRelPath(list.mainFile)}
          >
            {list.name}
          </button>
        ) : (
          <span className="todo-sidebar-title-static">todos</span>
        )}
        {loading && (
          <span className="todo-sidebar-loading" aria-live="polite">
            syncing…
          </span>
        )}
        {list && totalCount > 0 && (
          <span className={allDone ? "todo-progress done" : "todo-progress"}>
            {doneCount}/{totalCount}
          </span>
        )}
        <button
          type="button"
          className="todo-icon-action"
          title="Hide checklist sidebar (⌥B)"
          aria-label="Hide checklist sidebar"
          onClick={onClose}
        >
          ×
        </button>
      </header>

      {lists.length > 1 && (
        <div className="todo-sidebar-lists" role="tablist" aria-label="Todo lists">
          {lists.map((item) => {
            const selected = item.name === list?.name;
            return (
              <button
                key={item.name}
                type="button"
                role="tab"
                aria-selected={selected}
                className={selected ? "todo-sidebar-list-pill active" : "todo-sidebar-list-pill"}
                title={`Show ${item.name} in sidebar`}
                onClick={() => onSelectList(item.name)}
              >
                {item.name}
              </button>
            );
          })}
        </div>
      )}

      <div className="todo-sidebar-body">
        {!list ? (
          <>
            <p className="todo-checklist-empty">
              {loading ? "Loading todos…" : "No todo lists yet — create one below"}
            </p>
            <form className="todo-quick-add" onSubmit={submitNewList}>
              <input
                type="text"
                className="todo-quick-input"
                value={newListName}
                placeholder="+ New todo list…"
                spellCheck={false}
                autoComplete="off"
                onChange={(e) => setNewListName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Escape") {
                    setNewListName("");
                    (e.target as HTMLInputElement).blur();
                  }
                }}
              />
            </form>
          </>
        ) : (
          <>
            <ul className="todo-checklist">
              {list.tasks.length === 0 && (
                <li className="todo-checklist-empty">No tasks yet — add one below</li>
              )}
              {list.tasks.map((task, idx) => {
                const active = activeTask?.name === task.name;
                const shortcutNum = showShortcuts && idx < 9 ? idx + 1 : undefined;
                const extraFiles = task.files.filter((f) => f !== task.mainFile);
                return (
                  <li
                    key={task.name}
                    className={
                      active
                        ? task.done
                          ? "todo-check-item active done"
                          : "todo-check-item active"
                        : task.done
                          ? "todo-check-item done"
                          : "todo-check-item"
                    }
                  >
                    <div className="todo-check-row">
                      <button
                        type="button"
                        role="checkbox"
                        aria-checked={task.done}
                        aria-label={`Mark ${task.name} ${task.done ? "not done" : "done"}`}
                        className={task.done ? "todo-checkbox checked" : "todo-checkbox"}
                        title={
                          task.done ? "Mark undone (⌥D when open)" : "Mark done (⌥D when open)"
                        }
                        onClick={(e) => {
                          e.stopPropagation();
                          onToggleTaskDone(list, task);
                        }}
                      >
                        {task.done ? "✓" : ""}
                      </button>
                      <button
                        type="button"
                        className="todo-check-label"
                        title={shortcutNum ? `${task.name} (⌘${shortcutNum})` : task.name}
                        onClick={() => onOpenRelPath(task.mainFile)}
                      >
                        {shortcutNum !== undefined && (
                          <span className="todo-task-num">{shortcutNum}</span>
                        )}
                        <span className="todo-check-name">{task.name}</span>
                      </button>
                      <button
                        type="button"
                        className="todo-pill-del"
                        aria-label={`Delete task ${task.name}`}
                        title={`Delete "${task.name}"`}
                        onClick={(e) => {
                          e.stopPropagation();
                          onDeleteTask(list, task);
                        }}
                      >
                        ×
                      </button>
                    </div>
                    {extraFiles.length > 0 && (
                      <ul className="todo-subfiles">
                        {extraFiles.map((relPath) => {
                          const fileActive = relPath === activeRelPath;
                          const dirty = dirtyRelPaths.has(relPath);
                          return (
                            <li key={relPath}>
                              <button
                                type="button"
                                className={
                                  fileActive ? "todo-subfile-btn active" : "todo-subfile-btn"
                                }
                                title={relPath}
                                onClick={() => onOpenRelPath(relPath)}
                              >
                                {dirty && <span className="todo-tab-dirty" />}
                                <span>{fileName(relPath)}</span>
                              </button>
                            </li>
                          );
                        })}
                      </ul>
                    )}
                  </li>
                );
              })}
            </ul>

            <form className="todo-quick-add" onSubmit={submitNewTask}>
              <input
                type="text"
                className="todo-quick-input"
                value={newTaskName}
                placeholder="+ Add task…"
                spellCheck={false}
                autoComplete="off"
                onChange={(e) => setNewTaskName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Escape") {
                    setNewTaskName("");
                    (e.target as HTMLInputElement).blur();
                  }
                }}
              />
            </form>
          </>
        )}
      </div>

      {list && (
        <div className="todo-sidebar-files">
          <div className="todo-sidebar-section-header">
            <span>list files</span>
            <button
              type="button"
              className="todo-icon-action"
              title={`Add file in ${list.name}/`}
              aria-label="Add list file"
              onClick={() => onNewListFile(list)}
            >
              +
            </button>
          </div>
          <ul className="todo-list-files">
            {list.files.map((relPath) => {
              const active = relPath === activeRelPath;
              const dirty = dirtyRelPaths.has(relPath);
              return (
                <li key={relPath}>
                  <button
                    type="button"
                    className={active ? "todo-subfile-btn active" : "todo-subfile-btn"}
                    title={relPath}
                    onClick={() => onOpenRelPath(relPath)}
                  >
                    {dirty && <span className="todo-tab-dirty" />}
                    <span>{fileName(relPath)}</span>
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </aside>
  );
}
