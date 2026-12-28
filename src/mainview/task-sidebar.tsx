import { useEffect, useRef, useState } from "react";
import { fileName } from "../shared/cloud";
import { isValidTaskSegment, type TaskList, type Subtask, type Task } from "../shared/tasks";
import { FileExplorer, type WorkspaceFileProps } from "./file-explorer";
import { isSketch, sketchSuffix } from "../shared/sketch-format";
import { setExpanded, type TaskExpansion } from "./task-navigation";

const tabs = ["tasks", "files", "sketch"] as const;
export type SidebarTab = (typeof tabs)[number];
const labels = { tasks: "task lists", files: "workspace files", sketch: "sketches" };

type TaskSidebarProps = WorkspaceFileProps & {
  tab: SidebarTab;
  onSelectTab: (tab: SidebarTab) => void;
  // Tasks state
  expansion: TaskExpansion;
  onExpansion: (next: TaskExpansion) => void;
  toggleExpandedShortcut?: string;
  list?: TaskList;
  lists: readonly TaskList[];
  loading?: boolean;
  inTaskView?: boolean;
  showShortcuts?: boolean;
  activeTask?: Task;
  activeRelPath?: string;
  activeLine?: number;
  dirtyRelPaths: ReadonlySet<string>;
  // Shortcut labels
  exitShortcut?: string;
  sidebarShortcut?: string;
  explorerShortcut?: string;
  sketchShortcut?: string;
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
  onSaveTemplate: (list: TaskList, task: Task) => void;
  onUseTemplate: (list: TaskList) => void;
  onNewTaskFile: (list: TaskList, task: Task) => void;
  onNewListFile: (list: TaskList) => void;
  onDeleteFile: (list: TaskList, relPath: string) => void;
  onExitTask: () => void;
  onResize: (width?: number) => void;
  onClose: () => void;
};

const todayIsoDate = (): string => {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
};

export function TaskSidebar(props: TaskSidebarProps) {
  const {
    tab,
    onSelectTab,
    list,
    lists,
    loading,
    inTaskView,
    filesLoading,
    exitShortcut,
    sidebarShortcut,
    explorerShortcut,
    sketchShortcut,
    openTasksShortcut,
    onCreateList,
    onOpenTaskSwitcher,
    onExitTask,
    onClose,
  } = props;
  const [newListName, setNewListName] = useState("");

  const openLists = props.expansion.lists;
  const groups = list && !lists.some((item) => item.name === list.name) ? [list, ...lists] : lists;
  const anyOpen = groups.some((item) => openLists.has(item.name));
  const totalCount = lists.reduce((total, item) => total + item.tasks.length, 0);
  const doneCount = lists.reduce(
    (total, item) => total + item.tasks.filter((task) => task.done).length,
    0,
  );
  const allDone = totalCount > 0 && doneCount === totalCount;
  const selectedName = list?.name;
  const todayName = todayIsoDate();
  const hasTodayList = lists.some((item) => item.name === todayName);

  const invalidList = !!newListName.trim() && !isValidTaskSegment(newListName);
  const submitNewList = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newListName.trim();
    if (!trimmed || !isValidTaskSegment(trimmed)) return;
    setNewListName("");
    onCreateList(trimmed);
  };

  const switcherTitle = openTasksShortcut
    ? `switch or create task list (${openTasksShortcut})`
    : "switch or create task list";
  const exitTitle = exitShortcut ? `back to scratch (${exitShortcut})` : "back to scratch file";
  const shortcuts = { tasks: sidebarShortcut, files: explorerShortcut, sketch: sketchShortcut };
  const closeTitle = shortcuts[tab] ? `hide sidebar (${shortcuts[tab]})` : "hide sidebar";
  return (
    <aside className="task-sidebar" aria-label={labels[tab]}>
      <header className="task-sidebar-header">
        <div
          className="sidebar-tabs"
          role="tablist"
          aria-label="sidebar view"
          onKeyDown={(e) => {
            if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
            e.preventDefault();
            const step = e.key === "ArrowRight" ? 1 : -1;
            const buttons = Array.from(e.currentTarget.querySelectorAll("button"));
            const current = buttons.findIndex((button) => button === e.target);
            buttons[(current + step + buttons.length) % buttons.length].focus();
          }}
        >
          {tabs.map((name) => (
            <button
              type="button"
              role="tab"
              key={name}
              aria-selected={tab === name}
              tabIndex={tab === name ? 0 : -1}
              className={tab === name ? "sidebar-tab active" : "sidebar-tab"}
              title={shortcuts[name] ? `${name} (${shortcuts[name]})` : name}
              onClick={() => onSelectTab(name)}
            >
              <span>{name}</span>
              {name === "tasks" && totalCount > 0 && (
                <span
                  className={allDone ? "task-progress done" : "task-progress"}
                  title={`${doneCount} of ${totalCount} tasks done across all lists`}
                >
                  {doneCount}/{totalCount}
                </span>
              )}
            </button>
          ))}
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

      <div className="task-panel" hidden={tab !== "tasks"}>
        {groups.length > 0 && (
          <div className="task-list-tools">
            <button
              type="button"
              className="task-text-action"
              title={anyOpen ? "collapse all lists" : "expand all lists"}
              onClick={() =>
                props.onExpansion({
                  ...props.expansion,
                  lists: new Set(anyOpen ? [] : groups.map((item) => item.name)),
                })
              }
            >
              {anyOpen ? "collapse all" : "expand all"}
            </button>
            {!hasTodayList && (
              <button
                type="button"
                className="task-text-action"
                title={`create today's task list (${todayName})`}
                onClick={() => onCreateList(todayName)}
              >
                + today
              </button>
            )}
            <button
              type="button"
              className="task-text-action"
              title={switcherTitle}
              aria-label="switch or create task list"
              onClick={onOpenTaskSwitcher}
            >
              + list
            </button>
          </div>
        )}
        <div
          className="task-sidebar-body task-tree"
          onKeyDown={(e) => {
            if (
              !(e.target instanceof HTMLButtonElement) ||
              !e.target.matches(".task-group-label, .task-check-label")
            )
              return;
            if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
            if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
              const disclosure =
                e.target.parentElement?.querySelector<HTMLButtonElement>(".task-expand-btn");
              if (!disclosure) return;
              e.preventDefault();
              if (disclosure.getAttribute("aria-expanded") !== String(e.key === "ArrowRight"))
                disclosure.click();
              return;
            }
            if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
            e.preventDefault();
            const rows = Array.from(
              e.currentTarget.querySelectorAll<HTMLButtonElement>(
                ".task-group-label, .task-check-label",
              ),
            );
            rows[rows.indexOf(e.target) + (e.key === "ArrowDown" ? 1 : -1)]?.focus();
          }}
        >
          {groups.length === 0 ? (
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
                  aria-label="new task list"
                  aria-invalid={invalidList}
                  value={newListName}
                  placeholder={`+ new list (e.g. ${todayName})…`}
                  spellCheck={false}
                  autoComplete="off"
                  onChange={(e) => setNewListName(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Escape") {
                      setNewListName("");
                      e.currentTarget.blur();
                    }
                  }}
                />
                {invalidList && (
                  <span className="task-input-error" role="alert">
                    use a plain name without slashes or a leading dot
                  </span>
                )}
              </form>
            </>
          ) : (
            groups.map((item) => (
              <TaskGroup
                key={item.name}
                list={item}
                selected={item.name === selectedName}
                open={openLists.has(item.name)}
                setOpen={(open) =>
                  props.onExpansion(setExpanded(props.expansion, "lists", item.name, open))
                }
                sidebar={props}
              />
            ))
          )}
        </div>
      </div>
      <FileExplorer
        {...props}
        visible={tab === "files"}
        taskListCount={lists.length}
        onShowTasks={() => onSelectTab("tasks")}
      />
      {tab === "sketch" && (
        <FileExplorer
          {...props}
          visible
          sketches
          taskListCount={0}
          onShowTasks={() => onSelectTab("tasks")}
          onCreateFile={(name) => props.onCreateFile(isSketch(name) ? name : name + sketchSuffix)}
        />
      )}
      <SidebarResize onResize={props.onResize} />
    </aside>
  );
}

type GroupProps = {
  list: TaskList;
  selected: boolean;
  open: boolean;
  setOpen: (open: boolean) => void;
  sidebar: TaskSidebarProps;
};

function TaskGroup({ list, selected, open, setOpen, sidebar }: GroupProps) {
  const {
    activeTask,
    activeRelPath,
    activeLine,
    dirtyRelPaths,
    showShortcuts,
    toggleDoneShortcut,
    onSelectList,
    onOpenRelPath,
    onQuickAddTask,
    onToggleTaskDone,
    onDeleteTask,
    onNewTaskFile,
    onNewListFile,
    onDeleteFile,
    onOpenSubtask,
    onToggleSubtask,
    onQuickAddSubtask,
  } = sidebar;
  const [actionsFor, setActionsFor] = useState<string>();
  const [newTaskName, setNewTaskName] = useState("");
  const [addingTask, setAddingTask] = useState(false);
  const filesOpen = sidebar.expansion.files.has(list.name);
  const setTaskOpen = (key: string, value: boolean) =>
    sidebar.onExpansion(setExpanded(sidebar.expansion, "tasks", key, value));
  const toggleTitle = sidebar.toggleExpandedShortcut
    ? `toggle expansion (${sidebar.toggleExpandedShortcut})`
    : undefined;
  const group = useRef<HTMLElement>(null);
  const heading = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const focusNewTask = useRef(false);
  const [addingSubtaskFor, setAddingSubtaskFor] = useState<string | null>(null);
  const [newSubtaskText, setNewSubtaskText] = useState("");
  const subtaskInputRef = useRef<HTMLInputElement>(null);
  const doneCount = list.tasks.filter((t) => t.done).length;
  const totalCount = list.tasks.length;
  const doneTooltipSuffix = toggleDoneShortcut ? ` (${toggleDoneShortcut} when open)` : "";
  const invalidName = !!newTaskName.trim() && !isValidTaskSegment(newTaskName);

  // Moving between ordinary lines in the editor should leave the sidebar scroll position alone.
  const currentSubtaskLine =
    activeTask &&
    activeTask.mainFile === activeRelPath &&
    activeTask.subtasks.some((sub) => sub.line === activeLine)
      ? activeLine
      : undefined;
  useEffect(() => {
    if (!selected || sidebar.tab !== "tasks") return;

    const id = requestAnimationFrame(() => {
      const row =
        activeRelPath === list.mainFile
          ? heading.current
          : (group.current?.querySelector(".task-subtask-row.current") ??
            group.current?.querySelector(".task-subfile-btn.active") ??
            group.current?.querySelector(".task-check-item.active > .task-check-row") ??
            heading.current);
      row?.scrollIntoView({ block: "nearest" });
    });
    return () => cancelAnimationFrame(id);
  }, [selected, activeRelPath, list.mainFile, currentSubtaskLine, open, sidebar.tab]);
  useEffect(() => {
    if (addingTask && open && focusNewTask.current) {
      focusNewTask.current = false;
      input.current?.focus();
    }
  }, [addingTask, open]);
  useEffect(() => {
    if (addingSubtaskFor) subtaskInputRef.current?.focus();
  }, [addingSubtaskFor]);
  const submitNewTask = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newTaskName.trim();
    if (!trimmed || !isValidTaskSegment(trimmed)) return;
    setNewTaskName("");
    onQuickAddTask(list, trimmed);
  };

  const submitNewSubtask = (e: React.FormEvent, targetList: TaskList, task: Task) => {
    e.preventDefault();
    const trimmed = newSubtaskText.trim();
    if (!trimmed) return;
    setNewSubtaskText("");
    onQuickAddSubtask(targetList, task, trimmed);
  };

  return (
    <section ref={group} className="task-group" aria-label={list.name}>
      <div ref={heading} className={selected ? "task-group-header selected" : "task-group-header"}>
        <button
          type="button"
          className="task-expand-btn"
          aria-expanded={open}
          title={selected && !activeTask ? toggleTitle : undefined}
          aria-label={`${open ? "collapse" : "expand"} list ${list.name}`}
          onClick={() => setOpen(!open)}
        >
          {open ? "▾" : "▸"}
        </button>
        <button
          type="button"
          className="task-group-label"
          aria-current={selected ? "true" : undefined}
          title={selected ? `open ${fileName(list.mainFile)}` : `switch to ${list.name}`}
          onClick={() => {
            setOpen(true);
            if (selected) onOpenRelPath(list.mainFile);
            else onSelectList(list.name);
          }}
        >
          {dirtyRelPaths.has(list.mainFile) && (
            <span className="task-tab-dirty" title="unsaved edits" />
          )}
          <span className="task-group-name">{list.name}</span>
          <span
            className={
              totalCount && doneCount === totalCount ? "task-progress done" : "task-progress"
            }
            title={`${doneCount} of ${totalCount} tasks done`}
          >
            {doneCount}/{totalCount}
          </span>
        </button>
        <button
          type="button"
          className="task-icon-action"
          title={`add task to ${list.name}`}
          aria-label={`add task to ${list.name}`}
          onClick={() => {
            setOpen(true);
            if (input.current) input.current.focus();
            else {
              focusNewTask.current = true;
              setAddingTask(true);
            }
          }}
        >
          +
        </button>
      </div>
      {open && (
        <>
          {(addingTask || !totalCount) && (
            <form className="task-quick-add" onSubmit={submitNewTask}>
              <input
                ref={input}
                className="task-quick-input"
                value={newTaskName}
                placeholder="+ add task…"
                aria-label={`new task in ${list.name}`}
                aria-invalid={invalidName}
                spellCheck={false}
                autoComplete="off"
                onChange={(e) => setNewTaskName(e.target.value)}
                onBlur={() => {
                  if (!newTaskName.trim()) setAddingTask(false);
                }}
                onKeyDown={(e) => {
                  if (e.key === "Escape") {
                    setNewTaskName("");
                    setAddingTask(false);
                    e.currentTarget.blur();
                  }
                }}
              />
              {invalidName && (
                <span className="task-input-error" role="alert">
                  use a plain name without slashes or a leading dot
                </span>
              )}
              <button
                type="button"
                className="task-text-action"
                aria-label={`new task in ${list.name} from a template`}
                // Keep the input focused: losing focus hides this form before the click.
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  setAddingTask(false);
                  sidebar.onUseTemplate(list);
                }}
              >
                from template…
              </button>
            </form>
          )}
          <ul className="task-checklist">
            {list.tasks.length === 0 && <li className="task-checklist-empty">no tasks yet</li>}
            {list.tasks.map((task, idx) => {
              const taskKey = `${list.name}/${task.name}`;
              const active = activeTask?.mainFile === task.mainFile;
              const shortcutNum = selected && showShortcuts && idx < 9 ? idx + 1 : undefined;
              const taskMainDirty = dirtyRelPaths.has(task.mainFile);
              const extraFiles = task.files.filter((f) => f !== task.mainFile);
              const subDone = task.subtasks.filter((s) => s.done).length;
              const subTotal = task.subtasks.length;
              const hasDetails =
                subTotal > 0 || extraFiles.length > 0 || addingSubtaskFor === taskKey;
              const expanded = sidebar.expansion.tasks.has(taskKey);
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
                        title={active ? toggleTitle : undefined}
                        aria-label={expanded ? `collapse ${task.name}` : `expand ${task.name}`}
                        onClick={(e) => {
                          e.stopPropagation();
                          if (addingSubtaskFor === taskKey) setAddingSubtaskFor(null);
                          setTaskOpen(taskKey, !expanded);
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
                      aria-current={activeRelPath === task.mainFile ? "page" : undefined}
                      title={shortcutNum ? `${task.name} (⌘${shortcutNum})` : task.name}
                      onClick={() => onOpenRelPath(task.mainFile)}
                    >
                      {shortcutNum !== undefined && <span className="task-num">{shortcutNum}</span>}
                      {taskMainDirty && <span className="task-tab-dirty" title="unsaved edits" />}
                      <span className="task-check-name">{task.name}</span>
                      {subTotal > 0 && (
                        <span
                          className={
                            subDone === subTotal ? "task-sub-progress done" : "task-sub-progress"
                          }
                          title={`${subDone} of ${subTotal} sub-tasks done`}
                        >
                          {subDone}/{subTotal}
                        </span>
                      )}
                    </button>
                    <button
                      type="button"
                      className="task-icon-action"
                      title="task actions"
                      aria-label={`actions for ${task.name}`}
                      aria-expanded={actionsFor === taskKey}
                      onClick={() => setActionsFor(actionsFor === taskKey ? undefined : taskKey)}
                    >
                      …
                    </button>
                  </div>
                  {actionsFor === taskKey && (
                    <div className="task-actions">
                      {/\.mdx?$/i.test(task.mainFile) && (
                        <button
                          type="button"
                          className="task-text-action"
                          aria-label={`add sub-task in ${task.name}`}
                          onClick={() => {
                            setActionsFor(undefined);
                            setTaskOpen(taskKey, true);
                            if (addingSubtaskFor === taskKey) subtaskInputRef.current?.focus();
                            else {
                              setAddingSubtaskFor(taskKey);
                              setNewSubtaskText("");
                            }
                          }}
                        >
                          + sub-task
                        </button>
                      )}
                      <button
                        type="button"
                        className="task-text-action"
                        aria-label={`add file in ${task.name}`}
                        onClick={() => {
                          setActionsFor(undefined);
                          onNewTaskFile(list, task);
                        }}
                      >
                        + file
                      </button>
                      <button
                        type="button"
                        className="task-text-action"
                        aria-label={`save ${task.name} as a template`}
                        onClick={() => {
                          setActionsFor(undefined);
                          sidebar.onSaveTemplate(list, task);
                        }}
                      >
                        save as template
                      </button>
                      <button
                        type="button"
                        className="task-text-action task-delete"
                        aria-label={`delete task ${task.name}`}
                        onClick={() => {
                          setActionsFor(undefined);
                          onDeleteTask(list, task);
                        }}
                      >
                        delete
                      </button>
                    </div>
                  )}
                  {expanded && (subTotal > 0 || addingSubtaskFor === taskKey) && (
                    <ul className="task-subtasks" aria-label={`sub-tasks for ${task.name}`}>
                      {task.subtasks.map((sub) => {
                        const onCursorLine =
                          active && activeRelPath === task.mainFile && activeLine === sub.line;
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
                              sub.indent > 0 ? { paddingLeft: `${sub.indent * 10}px` } : undefined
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
                              aria-current={onCursorLine ? "location" : undefined}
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
                              aria-label={`new sub-task in ${task.name}`}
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
                              {dirty && <span className="task-tab-dirty" title="unsaved edits" />}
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

          <div className="task-sidebar-files">
            <div className="task-sidebar-section-header">
              <button
                type="button"
                className="task-text-action"
                aria-expanded={filesOpen}
                onClick={() =>
                  sidebar.onExpansion(
                    setExpanded(sidebar.expansion, "files", list.name, !filesOpen),
                  )
                }
              >
                {filesOpen ? "▾" : "▸"} list files · {list.files.length}
              </button>
              <button
                type="button"
                className="task-icon-action"
                title={`add file in ${list.name}/`}
                aria-label={`add list file in ${list.name}`}
                onClick={() => onNewListFile(list)}
              >
                +
              </button>
            </div>
            {filesOpen && (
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
            )}
          </div>
        </>
      )}
    </section>
  );
}

function SidebarResize({ onResize }: { onResize: (width?: number) => void }) {
  const grip = useRef<HTMLDivElement>(null);
  const [{ width, max }, setSize] = useState({ width: 200, max: 200 });
  useEffect(() => {
    const sidebar = grip.current?.parentElement;
    if (!sidebar) return;
    const observer = new ResizeObserver(() =>
      setSize({
        width: Math.round(sidebar.getBoundingClientRect().width),
        max: Math.max(200, Math.round(window.innerWidth * 0.45)),
      }),
    );
    observer.observe(sidebar);
    observer.observe(document.documentElement);
    return () => observer.disconnect();
  }, []);
  const resize = (px: number) => onResize(Math.max(200, Math.min(px, window.innerWidth * 0.45)));
  return (
    <div
      ref={grip}
      className="sidebar-resize"
      role="separator"
      aria-label="resize sidebar"
      aria-orientation="vertical"
      aria-valuenow={width}
      aria-valuemin={200}
      aria-valuemax={max}
      aria-valuetext={`${width} pixels`}
      title="drag to resize · double-click to reset"
      tabIndex={0}
      onDoubleClick={() => onResize()}
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        e.preventDefault();
        e.currentTarget.setPointerCapture(e.pointerId);
      }}
      onPointerMove={(e) => {
        if (e.currentTarget.hasPointerCapture(e.pointerId)) resize(e.clientX);
      }}
      onKeyDown={(e) => {
        // The observer can still hold the previous width immediately after a reset.
        const current = e.currentTarget.parentElement?.getBoundingClientRect().width ?? width;
        if (e.key === "ArrowLeft") resize(current - 16);
        else if (e.key === "ArrowRight") resize(current + 16);
        else if (e.key === "Enter") onResize();
        else return;
        e.preventDefault();
      }}
    />
  );
}
