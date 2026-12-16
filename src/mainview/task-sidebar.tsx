import { useEffect, useRef, useState } from "react";
import { cloudShortLabel, fileName, isValidFilename } from "../shared/cloud";
import { isValidTaskSegment, type TaskList, type Subtask, type Task } from "../shared/tasks";
import type { CloudProvider, Workspace } from "../shared/types";

export type SidebarTab = "tasks" | "files";

type TaskSidebarProps = {
  tab: SidebarTab;
  onSelectTab: (tab: SidebarTab) => void;
  // Tasks state
  list?: TaskList;
  lists: readonly TaskList[];
  loading?: boolean;
  inTaskView?: boolean;
  showShortcuts?: boolean;
  activeTask?: Task;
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
  exitShortcut?: string;
  sidebarShortcut?: string;
  explorerShortcut?: string;
  openTasksShortcut?: string;
  toggleDoneShortcut?: string;
  // Task handlers
  onSelectList: (listName: string) => void;
  onCreateList: (listName: string) => void;
  onOpenTaskSwitcher: () => void;
  onToggleTaskDone: (list: TaskList, task: Task) => void;
  onToggleSubtask: (list: TaskList, task: Task, sub: Subtask) => void;
  onOpenSubtask: (task: Task, line: number) => void;
  onQuickAddSubtask: (list: TaskList, task: Task, text: string) => void;
  onOpenRelPath: (relPath: string) => void;
  onQuickAddTask: (list: TaskList, taskName: string) => void;
  onDeleteTask: (list: TaskList, task: Task) => void;
  onNewTaskFile: (list: TaskList, task: Task) => void;
  onNewListFile: (list: TaskList) => void;
  onDeleteFile: (list: TaskList, relPath: string) => void;
  onExitTask: () => void;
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
 * Unified left sidebar with `Tasks` (checklist + live sub-tasks from `<task>.md`)
 * and `Files` (lightweight workspace file explorer) tabs.
 */
export function TaskSidebar({
  tab,
  onSelectTab,
  list,
  lists,
  loading = false,
  inTaskView = false,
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
  exitShortcut,
  sidebarShortcut,
  explorerShortcut,
  openTasksShortcut,
  toggleDoneShortcut,
  onSelectList,
  onCreateList,
  onOpenTaskSwitcher,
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
  onExitTask,
  onOpenFile,
  onCreateFile,
  onRenameCurrentFile,
  onFileError,
  onClose,
}: TaskSidebarProps) {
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
    if (!trimmed || !isValidTaskSegment(trimmed)) return;
    setNewTaskName("");
    onQuickAddTask(list, trimmed);
  };

  const submitNewList = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newListName.trim();
    if (!trimmed || !isValidTaskSegment(trimmed)) return;
    setNewListName("");
    onCreateList(trimmed);
  };

  const submitNewFile = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newFileName.trim();
    if (!trimmed) return;
    if (trimmed.startsWith(".") || !isValidFilename(trimmed)) {
      onFileError?.("filename must be a plain name (no slashes or leading dot).");
      return;
    }
    setNewFileName("");
    onCreateFile(trimmed);
  };

  const submitNewSubtask = (e: React.FormEvent, targetList: TaskList, task: Task) => {
    e.preventDefault();
    const trimmed = newSubtaskText.trim();
    if (!trimmed) return;
    setNewSubtaskText("");
    onQuickAddSubtask(targetList, task, trimmed);
  };

  const isTaskExpanded = (taskKey: string, task: Task, isActive: boolean): boolean => {
    if (addingSubtaskFor === taskKey) return true;
    const override = collapsedOverrides[taskKey];
    if (override !== undefined) return !override;
    // Smart default: keep active task and incomplete tasks with sub-tasks/files visible; fold done tasks.
    if (isActive) return true;
    if (task.done) return false;
    return task.subtasks.length > 0 || task.files.length > 1;
  };

  const toggleTaskExpanded = (taskKey: string, currentlyExpanded: boolean) => {
    setCollapsedOverrides((prev) => ({ ...prev, [taskKey]: currentlyExpanded }));
  };

  const workspaceLabel = workspace === "cloud" ? cloudShortLabel(cloudProvider ?? "r2") : "local";
  const switcherTitle = openTasksShortcut
    ? `switch or create task list (${openTasksShortcut})`
    : "switch or create task list";
  const exitTitle = exitShortcut ? `back to scratch (${exitShortcut})` : "back to scratch file";
  const closeTitle =
    tab === "files" && explorerShortcut
      ? `hide sidebar (${explorerShortcut})`
      : sidebarShortcut
        ? `hide sidebar (${sidebarShortcut})`
        : "hide sidebar";
  const doneTooltipSuffix = toggleDoneShortcut ? ` (${toggleDoneShortcut} when open)` : "";

  return (
    <aside
      className="task-sidebar"
      aria-label={
        tab === "files" ? "workspace files" : list ? `checklist for ${list.name}` : "task checklist"
      }
    >
      <header className="task-sidebar-header">
        <div className="sidebar-tabs" role="tablist" aria-label="sidebar view">
          <button
            type="button"
            role="tab"
            aria-selected={tab === "tasks"}
            className={tab === "tasks" ? "sidebar-tab active" : "sidebar-tab"}
            title={sidebarShortcut ? `tasks (${sidebarShortcut})` : "tasks"}
            onClick={() => onSelectTab("tasks")}
          >
            <span>tasks</span>
            {list && totalCount > 0 && (
              <span className={allDone ? "task-progress done" : "task-progress"}>
                {doneCount}/{totalCount}
              </span>
            )}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === "files"}
            className={tab === "files" ? "sidebar-tab active" : "sidebar-tab"}
            title={explorerShortcut ? `files (${explorerShortcut})` : "files"}
            onClick={() => onSelectTab("files")}
          >
            <span>files</span>
          </button>
        </div>
        {(tab === "tasks" ? loading : filesLoading) && (
          <span className="task-sidebar-loading" aria-live="polite">
            …
          </span>
        )}
        {tab === "tasks" && inTaskView && (
          <button
            type="button"
            className="task-icon-action"
            title={exitTitle}
            aria-label="back to scratch file"
            onClick={onExitTask}
          >
            ↩
          </button>
        )}
        <button
          type="button"
          className="task-icon-action"
          title={closeTitle}
          aria-label="hide sidebar"
          onClick={onClose}
        >
          ×
        </button>
      </header>

      {tab === "tasks" ? (
        <>
          {(hasMultipleLists || list) && (
            <div className="task-sidebar-lists" role="tablist" aria-label="task lists">
              {lists.map((item) => {
                const selected = item.name === list?.name;
                return (
                  <button
                    key={item.name}
                    type="button"
                    role="tab"
                    aria-selected={selected}
                    className={
                      selected ? "task-sidebar-list-pill active" : "task-sidebar-list-pill"
                    }
                    title={selected ? `open ${fileName(item.mainFile)}` : `switch to ${item.name}`}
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
                  className="task-sidebar-list-pill today"
                  title={`create today's task list (${todayName})`}
                  onClick={() => onCreateList(todayName)}
                >
                  + today
                </button>
              )}
              <button
                type="button"
                className="task-icon-action"
                title={switcherTitle}
                aria-label="switch or create task list"
                onClick={onOpenTaskSwitcher}
              >
                +
              </button>
            </div>
          )}

          <div className="task-sidebar-body">
            {!list ? (
              <>
                <p className="task-checklist-empty">
                  {loading ? "loading tasks…" : "no task lists yet — create one below"}
                </p>
                {!loading && (
                  <button
                    type="button"
                    className="task-today-btn"
                    onClick={() => onCreateList(todayName)}
                  >
                    + start today ({todayName})
                  </button>
                )}
                <form className="task-quick-add" onSubmit={submitNewList}>
                  <input
                    type="text"
                    className="task-quick-input"
                    value={newListName}
                    placeholder={`+ new list (e.g. ${todayName})…`}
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
                <ul className="task-checklist">
                  {list.tasks.length === 0 && (
                    <li className="task-checklist-empty">no tasks yet — add one below</li>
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
                              ? "task-check-item active done"
                              : "task-check-item active"
                            : task.done
                              ? "task-check-item done"
                              : "task-check-item"
                        }
                      >
                        <div className="task-check-row">
                          {hasDetails ? (
                            <button
                              type="button"
                              className="task-expand-btn"
                              aria-expanded={expanded}
                              aria-label={
                                expanded ? `collapse ${task.name}` : `expand ${task.name}`
                              }
                              onClick={(e) => {
                                e.stopPropagation();
                                toggleTaskExpanded(taskKey, expanded);
                              }}
                            >
                              {expanded ? "▾" : "▸"}
                            </button>
                          ) : (
                            <span className="task-expand-spacer" aria-hidden="true" />
                          )}
                          <button
                            type="button"
                            role="checkbox"
                            aria-checked={task.done}
                            aria-label={`mark ${task.name} ${task.done ? "not done" : "done"}`}
                            className={task.done ? "task-checkbox checked" : "task-checkbox"}
                            title={
                              task.done
                                ? `mark undone${doneTooltipSuffix}`
                                : `mark done${doneTooltipSuffix}`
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
                            className="task-check-label"
                            title={shortcutNum ? `${task.name} (⌘${shortcutNum})` : task.name}
                            onClick={() => onOpenRelPath(task.mainFile)}
                          >
                            {shortcutNum !== undefined && (
                              <span className="task-num">{shortcutNum}</span>
                            )}
                            {taskMainDirty && (
                              <span className="task-tab-dirty" title="unsaved edits" />
                            )}
                            <span className="task-check-name">{task.name}</span>
                            {subTotal > 0 && (
                              <span
                                className={
                                  subDone === subTotal
                                    ? "task-sub-progress done"
                                    : "task-sub-progress"
                                }
                                title={`${subDone} of ${subTotal} sub-tasks done`}
                              >
                                {subDone}/{subTotal}
                              </span>
                            )}
                          </button>
                          {/\.mdx?$/i.test(task.mainFile) && (
                            <button
                              type="button"
                              className="task-row-add"
                              aria-label={`add sub-task in ${task.name}`}
                              title={`add sub-task to ${task.name}`}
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
                            className="task-row-add task-row-file"
                            aria-label={`add file in ${task.name}`}
                            title={`add file in ${task.name}/`}
                            onClick={(e) => {
                              e.stopPropagation();
                              onNewTaskFile(list, task);
                            }}
                          >
                            +f
                          </button>
                          <button
                            type="button"
                            className="task-pill-del"
                            aria-label={`delete task ${task.name}`}
                            title={`delete "${task.name}"`}
                            onClick={(e) => {
                              e.stopPropagation();
                              onDeleteTask(list, task);
                            }}
                          >
                            ×
                          </button>
                        </div>

                        {expanded && (subTotal > 0 || addingSubtaskFor === taskKey) && (
                          <ul className="task-subtasks" aria-label={`sub-tasks for ${task.name}`}>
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
                                        ? "task-subtask-row current done"
                                        : "task-subtask-row current"
                                      : isNextUp
                                        ? "task-subtask-row next"
                                        : sub.done
                                          ? "task-subtask-row done"
                                          : "task-subtask-row"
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
                                    aria-label={`mark "${sub.text}" ${sub.done ? "not done" : "done"}`}
                                    className={
                                      sub.done ? "task-sub-checkbox checked" : "task-sub-checkbox"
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
                                    className="task-subtask-label"
                                    title={`${sub.text} (line ${sub.line})`}
                                    onClick={() => onOpenSubtask(task, sub.line)}
                                  >
                                    <span className="task-subtask-text">{sub.text}</span>
                                  </button>
                                </li>
                              );
                            })}
                            {addingSubtaskFor === taskKey && (
                              <li className="task-subtask-add-row">
                                <form onSubmit={(e) => submitNewSubtask(e, list, task)}>
                                  <input
                                    ref={subtaskInputRef}
                                    type="text"
                                    className="task-subtask-input"
                                    value={newSubtaskText}
                                    placeholder="+ sub-task (Enter to add)…"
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
                          <ul className="task-subfiles">
                            {extraFiles.map((relPath) => {
                              const fileActive = relPath === activeRelPath;
                              const dirty = dirtyRelPaths.has(relPath);
                              const name = fileName(relPath);
                              return (
                                <li key={relPath} className="task-file-row">
                                  <button
                                    type="button"
                                    className={
                                      fileActive ? "task-subfile-btn active" : "task-subfile-btn"
                                    }
                                    title={relPath}
                                    onClick={() => onOpenRelPath(relPath)}
                                  >
                                    {dirty && (
                                      <span className="task-tab-dirty" title="unsaved edits" />
                                    )}
                                    <span className="task-subfile-name">{name}</span>
                                  </button>
                                  <button
                                    type="button"
                                    className="task-pill-del"
                                    aria-label={`delete ${name}`}
                                    title={`delete "${name}"`}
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

                <form className="task-quick-add" onSubmit={submitNewTask}>
                  <input
                    type="text"
                    className="task-quick-input"
                    value={newTaskName}
                    placeholder="+ add task…"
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
            <div className="task-sidebar-files">
              <div className="task-sidebar-section-header">
                <span>list files</span>
                <button
                  type="button"
                  className="task-icon-action"
                  title={`add file in ${list.name}/`}
                  aria-label="add list file"
                  onClick={() => onNewListFile(list)}
                >
                  +
                </button>
              </div>
              <ul className="task-list-files">
                {list.files.map((relPath) => {
                  const active = relPath === activeRelPath;
                  const dirty = dirtyRelPaths.has(relPath);
                  const isPrimary = relPath === list.mainFile;
                  const name = fileName(relPath);
                  return (
                    <li key={relPath} className="task-file-row">
                      <button
                        type="button"
                        className={active ? "task-subfile-btn active" : "task-subfile-btn"}
                        title={relPath}
                        onClick={() => onOpenRelPath(relPath)}
                      >
                        {dirty && <span className="task-tab-dirty" title="unsaved edits" />}
                        <span className="task-subfile-name">{name}</span>
                      </button>
                      {!isPrimary && (
                        <button
                          type="button"
                          className="task-pill-del"
                          aria-label={`delete ${name}`}
                          title={`delete "${name}"`}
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
        <div className="task-sidebar-body">
          <div className="explorer-header-row">
            <span className="explorer-workspace-badge">{workspaceLabel}</span>
            <span className="explorer-count">{files.length}</span>
          </div>

          {activeConfigName && (
            <div className="explorer-context-card" title={`currently editing ${activeConfigName}`}>
              <span className="explorer-context-kind">config</span>
              <span className="explorer-context-name">{activeConfigName}</span>
            </div>
          )}

          {activeRelPath && (
            <button
              type="button"
              className="explorer-context-card clickable"
              title={`editing ${activeRelPath} — switch to tasks tab`}
              onClick={() => onSelectTab("tasks")}
            >
              <span className="explorer-context-kind">task</span>
              <span className="explorer-context-name">{activeRelPath.replace(/^tasks\//, "")}</span>
            </button>
          )}

          <ul className="explorer-file-list" aria-label="workspace files">
            {files.length === 0 && !filesLoading && (
              <li className="task-checklist-empty">no files yet — create one below</li>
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
                    {isDirty && <span className="task-tab-dirty" title="unsaved edits" />}
                    <span className="explorer-file-name">{name}</span>
                  </button>
                  {isActive && (
                    <button
                      type="button"
                      className="task-row-add"
                      aria-label={`rename ${name}`}
                      title="rename current file"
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
              className="explorer-tasks-link"
              onClick={() => onSelectTab("tasks")}
            >
              <span>tasks/</span>
              <span className="explorer-count">{lists.length}</span>
            </button>
          )}

          <form className="task-quick-add" onSubmit={submitNewFile}>
            <input
              type="text"
              className="task-quick-input"
              value={newFileName}
              placeholder="+ new file…"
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
