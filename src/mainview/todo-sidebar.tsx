import { useEffect, useRef, useState } from "react";
import { cloudShortLabel, fileName, isValidFilename } from "../shared/cloud";
import {
  isValidTodoSegment,
  type TodoList,
  type TodoSubItem,
  type TodoTask,
} from "../shared/todos";
import type { CloudProvider, Workspace } from "../shared/types";

export type SidebarTab = "todos" | "files";

type TodoSidebarProps = {
  tab: SidebarTab;
  onSelectTab: (tab: SidebarTab) => void;
  // Todos state
  list?: TodoList;
  lists: readonly TodoList[];
  loading?: boolean;
  inTodoView?: boolean;
  showShortcuts?: boolean;
  activeTask?: TodoTask;
  activeRelPath?: string;
  activeLine?: number;
  dirtyRelPaths: ReadonlySet<string>;
  // Explorer / Files state
  workspace: Workspace;
  cloudProvider?: CloudProvider;
  files: readonly string[];
  filesLoading?: boolean;
  activeFileName?: string;
  activeConfigName?: string;
  dirtyFileNames: ReadonlySet<string>;
  // Shortcut labels
  toggleShortcut?: string;
  sidebarShortcut?: string;
  explorerShortcut?: string;
  openTodosShortcut?: string;
  toggleDoneShortcut?: string;
  // Todo handlers
  onSelectList: (listName: string) => void;
  onCreateList: (listName: string) => void;
  onOpenTodoSwitcher: () => void;
  onToggleTaskDone: (list: TodoList, task: TodoTask) => void;
  onToggleSubtask: (list: TodoList, task: TodoTask, sub: TodoSubItem) => void;
  onOpenSubtask: (task: TodoTask, line: number) => void;
  onQuickAddSubtask: (list: TodoList, task: TodoTask, text: string) => void;
  onOpenRelPath: (relPath: string) => void;
  onQuickAddTask: (list: TodoList, taskName: string) => void;
  onDeleteTask: (list: TodoList, task: TodoTask) => void;
  onNewTaskFile: (list: TodoList, task: TodoTask) => void;
  onNewListFile: (list: TodoList) => void;
  onDeleteFile: (list: TodoList, relPath: string) => void;
  onExitTodo: () => void;
  // Files explorer handlers
  onOpenFile: (filename: string) => void;
  onCreateFile: (filename: string) => void;
  onRenameCurrentFile: () => void;
  onFileError?: (message: string) => void;
  onClose: () => void;
};

const todayIsoDate = (): string => {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
};

/**
 * Unified left sidebar with `Todos` (checklist + live sub-todos from `<task>.md`)
 * and `Files` (lightweight workspace file explorer) tabs.
 */
export function TodoSidebar({
  tab,
  onSelectTab,
  list,
  lists,
  loading = false,
  inTodoView = false,
  showShortcuts = false,
  activeTask,
  activeRelPath,
  activeLine,
  dirtyRelPaths,
  workspace,
  cloudProvider,
  files,
  filesLoading = false,
  activeFileName,
  activeConfigName,
  dirtyFileNames,
  toggleShortcut,
  sidebarShortcut,
  explorerShortcut,
  openTodosShortcut,
  toggleDoneShortcut,
  onSelectList,
  onCreateList,
  onOpenTodoSwitcher,
  onToggleTaskDone,
  onToggleSubtask,
  onOpenSubtask,
  onQuickAddSubtask,
  onOpenRelPath,
  onQuickAddTask,
  onDeleteTask,
  onNewTaskFile,
  onNewListFile,
  onDeleteFile,
  onExitTodo,
  onOpenFile,
  onCreateFile,
  onRenameCurrentFile,
  onFileError,
  onClose,
}: TodoSidebarProps) {
  const [newTaskName, setNewTaskName] = useState("");
  const [newListName, setNewListName] = useState("");
  const [newFileName, setNewFileName] = useState("");
  const [addingSubtaskFor, setAddingSubtaskFor] = useState<string | null>(null);
  const [newSubtaskText, setNewSubtaskText] = useState("");
  const [collapsedOverrides, setCollapsedOverrides] = useState<Record<string, boolean>>({});
  const subtaskInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (addingSubtaskFor) subtaskInputRef.current?.focus();
  }, [addingSubtaskFor]);

  const doneCount = list ? list.tasks.filter((t) => t.done).length : 0;
  const totalCount = list ? list.tasks.length : 0;
  const allDone = totalCount > 0 && doneCount === totalCount;
  const hasMultipleLists = lists.length > 1;
  const todayName = todayIsoDate();
  const hasTodayList = lists.some((item) => item.name.toLowerCase() === todayName.toLowerCase());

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

  const submitNewFile = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newFileName.trim();
    if (!trimmed) return;
    if (trimmed.startsWith(".") || !isValidFilename(trimmed)) {
      onFileError?.("Filename must be a plain name (no slashes or leading dot).");
      return;
    }
    setNewFileName("");
    onCreateFile(trimmed);
  };

  const submitNewSubtask = (e: React.FormEvent, targetList: TodoList, task: TodoTask) => {
    e.preventDefault();
    const trimmed = newSubtaskText.trim();
    if (!trimmed) return;
    setNewSubtaskText("");
    onQuickAddSubtask(targetList, task, trimmed);
  };

  const isTaskExpanded = (taskKey: string, task: TodoTask, isActive: boolean): boolean => {
    if (addingSubtaskFor === taskKey) return true;
    const override = collapsedOverrides[taskKey];
    if (override !== undefined) return !override;
    // Smart default: keep active task and incomplete tasks with sub-todos/files visible; fold done tasks.
    if (isActive) return true;
    if (task.done) return false;
    return task.subtasks.length > 0 || task.files.length > 1;
  };

  const toggleTaskExpanded = (taskKey: string, currentlyExpanded: boolean) => {
    setCollapsedOverrides((prev) => ({ ...prev, [taskKey]: currentlyExpanded }));
  };

  const workspaceLabel = workspace === "cloud" ? cloudShortLabel(cloudProvider ?? "r2") : "local";
  const switcherTitle = openTodosShortcut
    ? `Switch or create todo list (${openTodosShortcut})`
    : "Switch or create todo list";
  const exitTitle = toggleShortcut ? `Back to scratch (${toggleShortcut})` : "Back to scratch file";
  const closeTitle =
    tab === "files" && explorerShortcut
      ? `Hide sidebar (${explorerShortcut})`
      : sidebarShortcut
        ? `Hide sidebar (${sidebarShortcut})`
        : "Hide sidebar";
  const doneTooltipSuffix = toggleDoneShortcut ? ` (${toggleDoneShortcut} when open)` : "";

  return (
    <aside
      className="todo-sidebar"
      aria-label={
        tab === "files" ? "Workspace files" : list ? `Checklist for ${list.name}` : "Todo checklist"
      }
    >
      <header className="todo-sidebar-header">
        <div className="sidebar-tabs" role="tablist" aria-label="Sidebar view">
          <button
            type="button"
            role="tab"
            aria-selected={tab === "todos"}
            className={tab === "todos" ? "sidebar-tab active" : "sidebar-tab"}
            title={sidebarShortcut ? `Todos (${sidebarShortcut})` : "Todos"}
            onClick={() => onSelectTab("todos")}
          >
            <span>Todos</span>
            {list && totalCount > 0 && (
              <span className={allDone ? "todo-progress done" : "todo-progress"}>
                {doneCount}/{totalCount}
              </span>
            )}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === "files"}
            className={tab === "files" ? "sidebar-tab active" : "sidebar-tab"}
            title={explorerShortcut ? `Files (${explorerShortcut})` : "Files"}
            onClick={() => onSelectTab("files")}
          >
            <span>Files</span>
          </button>
        </div>
        {(tab === "todos" ? loading : filesLoading) && (
          <span className="todo-sidebar-loading" aria-live="polite">
            …
          </span>
        )}
        {tab === "todos" && inTodoView && (
          <button
            type="button"
            className="todo-icon-action"
            title={exitTitle}
            aria-label="Back to scratch file"
            onClick={onExitTodo}
          >
            ↩
          </button>
        )}
        <button
          type="button"
          className="todo-icon-action"
          title={closeTitle}
          aria-label="Hide sidebar"
          onClick={onClose}
        >
          ×
        </button>
      </header>

      {tab === "todos" ? (
        <>
          {(hasMultipleLists || list) && (
            <div className="todo-sidebar-lists" role="tablist" aria-label="Todo lists">
              {lists.map((item) => {
                const selected = item.name === list?.name;
                return (
                  <button
                    key={item.name}
                    type="button"
                    role="tab"
                    aria-selected={selected}
                    className={
                      selected ? "todo-sidebar-list-pill active" : "todo-sidebar-list-pill"
                    }
                    title={selected ? `Open ${fileName(item.mainFile)}` : `Switch to ${item.name}`}
                    onClick={() =>
                      selected ? onOpenRelPath(item.mainFile) : onSelectList(item.name)
                    }
                  >
                    {item.name}
                  </button>
                );
              })}
              {!hasTodayList && (
                <button
                  type="button"
                  className="todo-sidebar-list-pill today"
                  title={`Create today's todo list (${todayName})`}
                  onClick={() => onCreateList(todayName)}
                >
                  + today
                </button>
              )}
              <button
                type="button"
                className="todo-icon-action"
                title={switcherTitle}
                aria-label="Switch or create todo list"
                onClick={onOpenTodoSwitcher}
              >
                +
              </button>
            </div>
          )}

          <div className="todo-sidebar-body">
            {!list ? (
              <>
                <p className="todo-checklist-empty">
                  {loading ? "Loading todos…" : "No todo lists yet — create one below"}
                </p>
                {!loading && (
                  <button
                    type="button"
                    className="todo-today-btn"
                    onClick={() => onCreateList(todayName)}
                  >
                    + Start today ({todayName})
                  </button>
                )}
                <form className="todo-quick-add" onSubmit={submitNewList}>
                  <input
                    type="text"
                    className="todo-quick-input"
                    value={newListName}
                    placeholder={`+ New list (e.g. ${todayName})…`}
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
                    const taskKey = `${list.name}/${task.name}`;
                    const active = activeTask?.name === task.name;
                    const shortcutNum = showShortcuts && idx < 9 ? idx + 1 : undefined;
                    const taskMainDirty = dirtyRelPaths.has(task.mainFile);
                    const extraFiles = task.files.filter((f) => f !== task.mainFile);
                    const subDone = task.subtasks.filter((s) => s.done).length;
                    const subTotal = task.subtasks.length;
                    const hasDetails =
                      subTotal > 0 || extraFiles.length > 0 || addingSubtaskFor === taskKey;
                    const expanded = isTaskExpanded(taskKey, task, active);
                    const firstUncheckedLine =
                      active && activeRelPath === task.mainFile
                        ? task.subtasks.find((s) => !s.done)?.line
                        : undefined;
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
                          {hasDetails ? (
                            <button
                              type="button"
                              className="todo-expand-btn"
                              aria-expanded={expanded}
                              aria-label={
                                expanded ? `Collapse ${task.name}` : `Expand ${task.name}`
                              }
                              onClick={(e) => {
                                e.stopPropagation();
                                toggleTaskExpanded(taskKey, expanded);
                              }}
                            >
                              {expanded ? "▾" : "▸"}
                            </button>
                          ) : (
                            <span className="todo-expand-spacer" aria-hidden="true" />
                          )}
                          <button
                            type="button"
                            role="checkbox"
                            aria-checked={task.done}
                            aria-label={`Mark ${task.name} ${task.done ? "not done" : "done"}`}
                            className={task.done ? "todo-checkbox checked" : "todo-checkbox"}
                            title={
                              task.done
                                ? `Mark undone${doneTooltipSuffix}`
                                : `Mark done${doneTooltipSuffix}`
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
                            {taskMainDirty && (
                              <span className="todo-tab-dirty" title="Unsaved edits" />
                            )}
                            <span className="todo-check-name">{task.name}</span>
                            {subTotal > 0 && (
                              <span
                                className={
                                  subDone === subTotal
                                    ? "todo-sub-progress done"
                                    : "todo-sub-progress"
                                }
                                title={`${subDone} of ${subTotal} sub-todos done`}
                              >
                                {subDone}/{subTotal}
                              </span>
                            )}
                          </button>
                          {/\.mdx?$/i.test(task.mainFile) && (
                            <button
                              type="button"
                              className="todo-row-add"
                              aria-label={`Add sub-todo in ${task.name}`}
                              title={`Add sub-todo to ${task.name}`}
                              onMouseDown={(e) => e.preventDefault()}
                              onClick={(e) => {
                                e.stopPropagation();
                                setCollapsedOverrides((prev) => ({ ...prev, [taskKey]: false }));
                                setAddingSubtaskFor((cur) => (cur === taskKey ? null : taskKey));
                                setNewSubtaskText("");
                              }}
                            >
                              +
                            </button>
                          )}
                          <button
                            type="button"
                            className="todo-row-add todo-row-file"
                            aria-label={`Add file in ${task.name}`}
                            title={`Add file in ${task.name}/`}
                            onClick={(e) => {
                              e.stopPropagation();
                              onNewTaskFile(list, task);
                            }}
                          >
                            +f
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

                        {expanded && (subTotal > 0 || addingSubtaskFor === taskKey) && (
                          <ul className="todo-subtasks" aria-label={`Sub-todos for ${task.name}`}>
                            {task.subtasks.map((sub) => {
                              const onCursorLine =
                                active &&
                                activeRelPath === task.mainFile &&
                                activeLine === sub.line;
                              const isNextUp =
                                !onCursorLine && !sub.done && firstUncheckedLine === sub.line;
                              return (
                                <li
                                  key={`${sub.line}:${sub.text}`}
                                  className={
                                    onCursorLine
                                      ? sub.done
                                        ? "todo-subtask-row current done"
                                        : "todo-subtask-row current"
                                      : isNextUp
                                        ? "todo-subtask-row next"
                                        : sub.done
                                          ? "todo-subtask-row done"
                                          : "todo-subtask-row"
                                  }
                                  style={
                                    sub.indent > 0
                                      ? { paddingLeft: `${sub.indent * 10}px` }
                                      : undefined
                                  }
                                >
                                  <button
                                    type="button"
                                    role="checkbox"
                                    aria-checked={sub.done}
                                    aria-label={`Mark "${sub.text}" ${sub.done ? "not done" : "done"}`}
                                    className={
                                      sub.done ? "todo-sub-checkbox checked" : "todo-sub-checkbox"
                                    }
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      onToggleSubtask(list, task, sub);
                                    }}
                                  >
                                    {sub.done ? "✓" : ""}
                                  </button>
                                  <button
                                    type="button"
                                    className="todo-subtask-label"
                                    title={`${sub.text} (line ${sub.line})`}
                                    onClick={() => onOpenSubtask(task, sub.line)}
                                  >
                                    <span className="todo-subtask-text">{sub.text}</span>
                                  </button>
                                </li>
                              );
                            })}
                            {addingSubtaskFor === taskKey && (
                              <li className="todo-subtask-add-row">
                                <form onSubmit={(e) => submitNewSubtask(e, list, task)}>
                                  <input
                                    ref={subtaskInputRef}
                                    type="text"
                                    className="todo-subtask-input"
                                    value={newSubtaskText}
                                    placeholder="+ Sub-todo (Enter to add)…"
                                    spellCheck={false}
                                    autoComplete="off"
                                    onChange={(e) => setNewSubtaskText(e.target.value)}
                                    onKeyDown={(e) => {
                                      if (e.key === "Escape") {
                                        setNewSubtaskText("");
                                        setAddingSubtaskFor(null);
                                      }
                                    }}
                                    onBlur={() => {
                                      if (!newSubtaskText.trim()) setAddingSubtaskFor(null);
                                    }}
                                  />
                                </form>
                              </li>
                            )}
                          </ul>
                        )}

                        {expanded && extraFiles.length > 0 && (
                          <ul className="todo-subfiles">
                            {extraFiles.map((relPath) => {
                              const fileActive = relPath === activeRelPath;
                              const dirty = dirtyRelPaths.has(relPath);
                              const name = fileName(relPath);
                              return (
                                <li key={relPath} className="todo-file-row">
                                  <button
                                    type="button"
                                    className={
                                      fileActive ? "todo-subfile-btn active" : "todo-subfile-btn"
                                    }
                                    title={relPath}
                                    onClick={() => onOpenRelPath(relPath)}
                                  >
                                    {dirty && (
                                      <span className="todo-tab-dirty" title="Unsaved edits" />
                                    )}
                                    <span className="todo-subfile-name">{name}</span>
                                  </button>
                                  <button
                                    type="button"
                                    className="todo-pill-del"
                                    aria-label={`Delete ${name}`}
                                    title={`Delete "${name}"`}
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      onDeleteFile(list, relPath);
                                    }}
                                  >
                                    ×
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
                  const isPrimary = relPath === list.mainFile;
                  const name = fileName(relPath);
                  return (
                    <li key={relPath} className="todo-file-row">
                      <button
                        type="button"
                        className={active ? "todo-subfile-btn active" : "todo-subfile-btn"}
                        title={relPath}
                        onClick={() => onOpenRelPath(relPath)}
                      >
                        {dirty && <span className="todo-tab-dirty" title="Unsaved edits" />}
                        <span className="todo-subfile-name">{name}</span>
                      </button>
                      {!isPrimary && (
                        <button
                          type="button"
                          className="todo-pill-del"
                          aria-label={`Delete ${name}`}
                          title={`Delete "${name}"`}
                          onClick={(e) => {
                            e.stopPropagation();
                            onDeleteFile(list, relPath);
                          }}
                        >
                          ×
                        </button>
                      )}
                    </li>
                  );
                })}
              </ul>
            </div>
          )}
        </>
      ) : (
        <div className="todo-sidebar-body">
          <div className="explorer-header-row">
            <span className="explorer-workspace-badge">{workspaceLabel}</span>
            <span className="explorer-count">{files.length}</span>
          </div>

          {activeConfigName && (
            <div className="explorer-context-card" title={`Currently editing ${activeConfigName}`}>
              <span className="explorer-context-kind">config</span>
              <span className="explorer-context-name">{activeConfigName}</span>
            </div>
          )}

          {activeRelPath && (
            <button
              type="button"
              className="explorer-context-card clickable"
              title={`Editing ${activeRelPath} — switch to Todos tab`}
              onClick={() => onSelectTab("todos")}
            >
              <span className="explorer-context-kind">todo</span>
              <span className="explorer-context-name">{activeRelPath.replace(/^todos\//, "")}</span>
            </button>
          )}

          <ul className="explorer-file-list" aria-label="Workspace files">
            {files.length === 0 && !filesLoading && (
              <li className="todo-checklist-empty">No files yet — create one below</li>
            )}
            {files.map((name) => {
              const isActive = !activeRelPath && !activeConfigName && name === activeFileName;
              const isDirty = dirtyFileNames.has(name);
              return (
                <li
                  key={name}
                  className={isActive ? "explorer-file-row active" : "explorer-file-row"}
                >
                  <button
                    type="button"
                    className="explorer-file-btn"
                    title={name}
                    onClick={() => onOpenFile(name)}
                  >
                    {isDirty && <span className="todo-tab-dirty" title="Unsaved edits" />}
                    <span className="explorer-file-name">{name}</span>
                  </button>
                  {isActive && (
                    <button
                      type="button"
                      className="todo-row-add"
                      aria-label={`Rename ${name}`}
                      title="Rename current file"
                      onClick={(e) => {
                        e.stopPropagation();
                        onRenameCurrentFile();
                      }}
                    >
                      ✎
                    </button>
                  )}
                </li>
              );
            })}
          </ul>

          {lists.length > 0 && (
            <button
              type="button"
              className="explorer-todos-link"
              onClick={() => onSelectTab("todos")}
            >
              <span>todos/</span>
              <span className="explorer-count">{lists.length}</span>
            </button>
          )}

          <form className="todo-quick-add" onSubmit={submitNewFile}>
            <input
              type="text"
              className="todo-quick-input"
              value={newFileName}
              placeholder="+ New file…"
              spellCheck={false}
              autoComplete="off"
              onChange={(e) => setNewFileName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Escape") {
                  setNewFileName("");
                  (e.target as HTMLInputElement).blur();
                }
              }}
            />
          </form>
        </div>
      )}
    </aside>
  );
}
