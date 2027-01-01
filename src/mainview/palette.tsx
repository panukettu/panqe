import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { cloudLabel, cloudShortLabel, isValidFilename } from "../shared/cloud";
import { isHttp } from "../shared/http";
import { isSketch, sketchSuffix } from "../shared/sketch-format";
import type { DocumentSymbol } from "../shared/symbols";
import { isValidTaskSegment, type Task, type TaskList } from "../shared/tasks";
import type { CloudProvider, Workspace } from "../shared/types";
import { isNavigableFile } from "./task-navigation";

/** Score a string against a query: exact > prefix > substring > subsequence; -1 = no match. */
export const scoreFile = (name: string, query: string): number => {
  const q = query.trim().toLowerCase();
  if (!q) return 0;
  const lower = name.toLowerCase();
  if (lower === q) return 1000;
  if (lower.startsWith(q)) return Math.max(201, 500 - lower.length);
  const idx = lower.indexOf(q);
  if (idx !== -1) return Math.max(101, 200 - idx - lower.length * 0.1);
  let qi = 0;
  let gaps = 0;
  let prev = -1;
  for (let i = 0; i < lower.length && qi < q.length; i++) {
    if (lower[i] === q[qi]) {
      if (prev !== -1) gaps += i - prev - 1;
      prev = i;
      qi++;
    }
  }
  return qi === q.length ? Math.max(1, 100 - gaps - lower.length * 0.1) : -1;
};

/** Filter and rank `files` by `query`, preserving original recency order on ties. */
export const filterFiles = (files: readonly string[], query: string): string[] => {
  if (!query.trim()) return [...files];
  return files
    .map((name, index) => ({ name, index, score: scoreFile(name, query) }))
    .filter((entry) => entry.score >= 0)
    .sort((a, b) => b.score - a.score || a.index - b.index)
    .map((entry) => entry.name);
};

export const fileTypes = ["file", "sketch", "http"] as const;
type FileType = (typeof fileTypes)[number];

export function creationFilename(name: string, type: FileType) {
  if (type === "sketch" && !isSketch(name)) return name + sketchSuffix;
  if (type === "http" && !isHttp(name)) return name + ".http";
  return name;
}

export type PaletteCommand = {
  create?: FileType;
  id: string;
  label: string;
  /** Optional extra search terms (not displayed, improves discovery). */
  keywords?: string;
  /** Compact keybinding display shown on the right, to the left of current/open status. */
  shortcut?: string;
  /** True when this command represents the active/open state (e.g. current workspace or settings). */
  current?: boolean;
  /** Label shown when `current` is true (defaults to "open"). */
  currentLabel?: string;
  run: () => void;
};

/** Filter and rank palette commands by `query` (matching label or keywords). */
export const filterCommands = (
  commands: readonly PaletteCommand[],
  query: string,
): PaletteCommand[] => {
  if (!query.trim()) return [...commands];
  return commands
    .map((cmd, index) => {
      const labelScore = scoreFile(cmd.label, query);
      const kwScore = cmd.keywords ? scoreFile(cmd.keywords, query) * 0.6 : -1;
      return { cmd, index, score: Math.max(labelScore, kwScore) };
    })
    .filter((entry) => entry.score >= 0)
    .sort((a, b) => b.score - a.score || a.index - b.index)
    .map((entry) => entry.cmd);
};

/** Determine the active palette mode from the input text (VS Code style: `>` = commands, `@` = symbols). */
export const parsePaletteQuery = (
  raw: string,
): { mode: "files" | "commands" | "symbols"; query: string } => {
  if (raw.startsWith(">")) return { mode: "commands", query: raw.slice(1) };
  if (raw.startsWith("@")) return { mode: "symbols", query: raw.slice(1) };
  return { mode: "files", query: raw };
};

/** Clamp a keyboard step within `[0, length - 1]` so browsing past either edge stays put. */
export const stepPaletteIndex = (current: number, delta: number, length: number): number => {
  if (length <= 0) return 0;
  return Math.max(0, Math.min(length - 1, current + delta));
};

export type HoverPointer = { x: number; y: number } | null;

/**
 * Only accept a `mousemove` hover selection when we already have a prior pointer
 * coordinate and it actually changed — prevents synthetic `mousemove` events on
 * palette open or `scrollIntoView` from hijacking keyboard/initial selection.
 */
export const shouldAcceptHoverMove = (
  prev: HoverPointer,
  next: { x: number; y: number },
): { accept: boolean; pointer: { x: number; y: number } } => {
  if (!prev) return { accept: false, pointer: next };
  if (prev.x === next.x && prev.y === next.y) return { accept: false, pointer: prev };
  return { accept: true, pointer: next };
};

/** Keep DOM focus in the input while moving the active listbox option. */
export function usePaletteNavigation(
  query: string,
  count: number,
  onClose: () => void,
  choose: (index: number) => void,
  prompt = false,
  initialIndex = 0,
) {
  const id = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const pointer = useRef<HoverPointer>(null);
  const [selected, setSelected] = useState(initialIndex);
  const activeIndex = Math.max(0, Math.min(selected, count - 1));
  const hovering = useRef(false);

  const scrollSelected = () => {
    listRef.current?.children[activeIndex]?.scrollIntoView({ block: "nearest" });
  };
  useLayoutEffect(() => {
    if (!hovering.current) scrollSelected();
    hovering.current = false;
  }, [activeIndex, query, count]);

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.nativeEvent.isComposing) return;
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      onClose();
    } else if (e.key === "Tab") {
      e.preventDefault();
      const action = e.currentTarget.querySelector("button");
      if (action && e.target === inputRef.current) action.focus();
      else inputRef.current?.focus();
    } else if (e.key === "Enter") {
      e.preventDefault();
      if (prompt || count) choose(activeIndex);
    } else if (!prompt) {
      const key = e.ctrlKey ? e.key.toLowerCase() : "";
      const down = e.key === "ArrowDown" || key === "n" || e.key === "PageDown";
      const up = e.key === "ArrowUp" || key === "p" || e.key === "PageUp";
      if (!down && !up) return;
      e.preventDefault();
      if (!count) return;
      const list = listRef.current;
      const step =
        e.key.startsWith("Page") && list && list.scrollHeight > 0
          ? Math.max(1, Math.floor(list.clientHeight / (list.scrollHeight / count)))
          : 1;
      const next = stepPaletteIndex(activeIndex, down ? step : -step, count);
      if (next === activeIndex) scrollSelected();
      else setSelected(next);
    }
  };

  return {
    activeIndex,
    inputRef,
    setSelected,
    onKeyDown,
    onMouseMove: (e: React.MouseEvent) => {
      pointer.current = { x: e.clientX, y: e.clientY };
    },
    inputProps: prompt
      ? {}
      : {
          role: "combobox",
          "aria-autocomplete": "list" as const,
          "aria-expanded": true,
          "aria-controls": id,
          "aria-activedescendant": count ? `${id}-${activeIndex}` : undefined,
        },
    listProps: { id, ref: listRef, role: "listbox", className: "palette-list" },
    optionProps: (index: number) => ({
      id: `${id}-${index}`,
      role: "option",
      "aria-selected": index === activeIndex,
      className: index === activeIndex ? "palette-item active" : "palette-item",
      onMouseMove: (e: React.MouseEvent) => {
        const { accept } = shouldAcceptHoverMove(pointer.current, { x: e.clientX, y: e.clientY });
        if (accept && index !== activeIndex) {
          hovering.current = true;
          setSelected(index);
        }
      },
      onMouseDown: (e: React.MouseEvent) => {
        e.preventDefault();
        if (e.button === 0) choose(index);
      },
      onClick: (e: React.MouseEvent) => {
        // Assistive technology can dispatch a click without a preceding mousedown.
        if (e.detail === 0) choose(index);
      },
    }),
  };
}

export type PromptMode =
  | "create"
  | "rename"
  | "create-task-list"
  | "create-task"
  | "create-task-file"
  | "rename-task-list"
  | "rename-task";

export type PaletteInitialMode = "files" | "commands" | "symbols" | "tasks" | PromptMode;

type FileItem = { name: string; create?: boolean };
type ListMatch = { name: string; list: TaskList; done: number; match?: Task; create?: false };
type TaskItem = ListMatch | { name: string; create: true };

/** A task match opens its containing list. Keep direct list matches first. */
export const filterTaskLists = (lists: readonly TaskList[], query: string): TaskItem[] => {
  const trimmed = query.trim();
  const matches: { item: ListMatch; score: number }[] = [];
  for (const list of lists) {
    const listScore = scoreFile(list.name, trimmed);
    let score = listScore;
    let match: Task | undefined;
    let done = 0;
    for (const task of list.tasks) {
      if (task.done) done++;
      if (listScore >= 0) continue;
      const taskScore = scoreFile(task.name, trimmed);
      if (taskScore > score) {
        score = taskScore;
        match = task;
      }
    }
    if (score >= 0) matches.push({ item: { name: list.name, list, done, match }, score });
  }
  const items: TaskItem[] = matches
    .sort((a, b) => Number(!!a.item.match) - Number(!!b.item.match) || b.score - a.score)
    .map(({ item }) => item);
  if (
    isValidTaskSegment(trimmed) &&
    !lists.some((l) => l.name.toLowerCase() === trimmed.toLowerCase())
  ) {
    items.push({ name: trimmed, create: true });
  }
  return items;
};

const isPromptMode = (mode: PaletteInitialMode): mode is PromptMode =>
  mode !== "files" && mode !== "commands" && mode !== "symbols" && mode !== "tasks";

type PaletteProps = {
  initialMode: PaletteInitialMode;
  workspace: Workspace;
  cloudProvider?: CloudProvider;
  files: string[];
  loading: boolean;
  currentName?: string;
  activeWorkspaceFile?: string;
  dirtyNames: ReadonlySet<string>;
  commands: readonly PaletteCommand[];
  symbols: readonly DocumentSymbol[];
  taskLists: readonly TaskList[];
  taskToAdd?: string;
  activeTaskListName?: string;
  activeTaskName?: string;
  onSelectFile: (filename: string) => void;
  onRenameFile: (newFilename: string) => void;
  onSelectSymbol: (line: number) => void;
  onOpenTaskList: (list: TaskList) => void;
  onCreateTaskList: (name: string) => void;
  onCreateTask: (name: string) => void;
  onCreateTaskFile: (filename: string) => void;
  onRenameTaskList: (newName: string) => void;
  onRenameTask: (newName: string) => void;
  onEnterSymbols?: () => void;
  onClose: () => void;
};

const initialQueryFor = (
  mode: PaletteInitialMode,
  currentName?: string,
  activeTaskListName?: string,
  activeTaskName?: string,
) => {
  if (mode === "commands") return ">";
  if (mode === "symbols") return "@";
  if (mode === "rename") return currentName ?? "";
  if (mode === "rename-task-list") return activeTaskListName ?? "";
  if (mode === "rename-task") return activeTaskName ?? "";
  return "";
};

/** Unified VS Code-style quick file switcher (Cmd+P), command palette (Cmd+Shift+P / `>`), symbol outline (Cmd+Shift+O / `@`), and Tasks switcher (`Opt+T`). */
export function Palette({
  initialMode,
  workspace,
  cloudProvider,
  files,
  loading,
  currentName,
  activeWorkspaceFile,
  dirtyNames,
  commands,
  symbols,
  taskLists,
  taskToAdd,
  activeTaskListName,
  activeTaskName,
  onSelectFile,
  onRenameFile,
  onSelectSymbol,
  onOpenTaskList,
  onCreateTaskList,
  onCreateTask,
  onCreateTaskFile,
  onRenameTaskList,
  onRenameTask,
  onEnterSymbols,
  onClose,
}: PaletteProps) {
  const [promptMode, setPromptMode] = useState<PromptMode | null>(
    isPromptMode(initialMode) ? initialMode : null,
  );
  const [fileType, setFileType] = useState<FileType>("file");
  const [tasksView, setTasksView] = useState(initialMode === "tasks");
  const [query, setQuery] = useState(() =>
    initialQueryFor(initialMode, currentName, activeTaskListName, activeTaskName),
  );
  const parsed = useMemo(
    () => (taskToAdd ? { mode: "tasks" as const, query } : parsePaletteQuery(query)),
    [query, taskToAdd],
  );
  const mode: "files" | "commands" | "symbols" | "tasks" | PromptMode =
    promptMode ?? (tasksView && parsed.mode === "files" ? "tasks" : parsed.mode);
  const enterSymbolsRef = useRef(onEnterSymbols);
  enterSymbolsRef.current = onEnterSymbols;

  useLayoutEffect(() => {
    if (mode === "symbols") enterSymbolsRef.current?.();
  }, [mode]);

  const fileItems = useMemo<FileItem[]>(() => {
    if (mode !== "files") return [];
    const trimmed = parsed.query.trim();
    const matched = filterFiles(files, trimmed).map<FileItem>((name) => ({ name }));
    const exact = files.some((file) => file.toLowerCase() === trimmed.toLowerCase());
    if (trimmed && !exact && isValidFilename(trimmed) && isNavigableFile(trimmed)) {
      matched.push({ name: trimmed, create: true });
    }
    return matched;
  }, [mode, files, parsed.query]);

  const taskItems = useMemo(
    () => (mode === "tasks" ? filterTaskLists(taskLists, parsed.query) : []),
    [mode, taskLists, parsed.query],
  );

  const commandItems = useMemo<PaletteCommand[]>(() => {
    if (mode !== "commands") return [];
    return filterCommands(commands, parsed.query);
  }, [mode, commands, parsed.query]);

  const symbolItems = useMemo<DocumentSymbol[]>(() => {
    if (mode !== "symbols") return [];
    const q = parsed.query.trim();
    if (!q) return [...symbols];
    return symbols
      .map((sym, index) => ({ sym, index, score: scoreFile(sym.name, q) }))
      .filter((entry) => entry.score >= 0)
      .sort((a, b) => b.score - a.score || a.index - b.index)
      .map((entry) => entry.sym);
  }, [mode, symbols, parsed.query]);

  const itemCount =
    mode === "files"
      ? fileItems.length
      : mode === "tasks"
        ? taskItems.length
        : mode === "commands"
          ? commandItems.length
          : mode === "symbols"
            ? symbolItems.length
            : 0;

  const nav = usePaletteNavigation(query, itemCount, onClose, choose, !!promptMode);
  const { inputRef, setSelected } = nav;

  useEffect(() => {
    const input = inputRef.current;
    if (!input) return;
    input.focus();
    if (promptMode === "rename") {
      const dot = isSketch(input.value)
        ? input.value.length - sketchSuffix.length
        : input.value.lastIndexOf(".");
      input.setSelectionRange(0, dot > 0 ? dot : input.value.length);
    } else if (promptMode === "rename-task-list" || promptMode === "rename-task") {
      input.setSelectionRange(0, input.value.length);
    } else {
      const end = input.value.length;
      input.setSelectionRange(end, end);
    }
  }, [inputRef, promptMode, tasksView]);

  const runCommand = (cmd: PaletteCommand | undefined) => {
    if (!cmd) return;
    if (cmd.create) {
      setFileType(cmd.create);
      setTasksView(false);
      setPromptMode("create");
      setQuery("");
      setSelected(0);
      return;
    }
    if (cmd.id === "file:rename") {
      if (!currentName) {
        cmd.run();
        return;
      }
      setTasksView(false);
      setPromptMode("rename");
      setQuery(currentName);
      setSelected(0);
      return;
    }
    if (cmd.id === "file:switch") {
      setTasksView(false);
      setPromptMode(null);
      setQuery("");
      setSelected(0);
      return;
    }
    if (cmd.id === "go:symbol") {
      setTasksView(false);
      setPromptMode(null);
      setQuery("@");
      setSelected(0);
      return;
    }
    if (cmd.id === "tasks:open") {
      setPromptMode(null);
      setTasksView(true);
      setQuery("");
      setSelected(0);
      return;
    }
    if (cmd.id === "tasks:create-list") {
      setTasksView(false);
      setPromptMode("create-task-list");
      setQuery("");
      setSelected(0);
      return;
    }
    if (cmd.id === "tasks:create-task") {
      setTasksView(false);
      setPromptMode("create-task");
      setQuery("");
      setSelected(0);
      return;
    }
    if (cmd.id === "tasks:create-file") {
      if (!activeTaskListName) {
        cmd.run();
        return;
      }
      setTasksView(false);
      setPromptMode("create-task-file");
      setQuery("");
      setSelected(0);
      return;
    }
    if (cmd.id === "tasks:rename-list") {
      if (!activeTaskListName) {
        cmd.run();
        return;
      }
      setTasksView(false);
      setPromptMode("rename-task-list");
      setQuery(activeTaskListName);
      setSelected(0);
      return;
    }
    if (cmd.id === "tasks:rename-task") {
      if (!activeTaskName) {
        cmd.run();
        return;
      }
      setTasksView(false);
      setPromptMode("rename-task");
      setQuery(activeTaskName);
      setSelected(0);
      return;
    }
    cmd.run();
  };

  const trimmedPrompt = query.trim();
  const filename = creationFilename(trimmedPrompt, fileType);
  const filePrompt = promptMode === "create" || promptMode === "rename";
  const promptValid =
    filePrompt && fileType === "file"
      ? isValidFilename(trimmedPrompt)
      : isValidTaskSegment(trimmedPrompt);
  const invalidName =
    (filePrompt && fileType === "file") || mode === "files"
      ? trimmedPrompt === "." || trimmedPrompt === ".."
        ? 'choose a filename other than "." or ".."'
        : "use a filename without slashes"
      : "use a name without slashes or a leading dot";

  const submitPrompt = () => {
    if (!promptValid || !promptMode) return;
    switch (promptMode) {
      case "create":
        onSelectFile(filename);
        break;
      case "rename":
        onRenameFile(trimmedPrompt);
        break;
      case "create-task-list":
        onCreateTaskList(trimmedPrompt);
        break;
      case "create-task":
        onCreateTask(trimmedPrompt);
        break;
      case "create-task-file":
        onCreateTaskFile(trimmedPrompt);
        break;
      case "rename-task-list":
        onRenameTaskList(trimmedPrompt);
        break;
      case "rename-task":
        onRenameTask(trimmedPrompt);
        break;
    }
  };

  function choose(index: number) {
    if (promptMode) submitPrompt();
    else if (mode === "files") {
      const item = fileItems[index];
      if (item) onSelectFile(item.name);
    } else if (mode === "tasks") {
      const item = taskItems[index];
      if (item?.create) onCreateTaskList(item.name);
      else if (item) onOpenTaskList(item.list);
    } else if (mode === "commands") {
      runCommand(commandItems[index]);
    } else if (mode === "symbols") {
      const sym = symbolItems[index];
      if (sym) onSelectSymbol(sym.line);
    }
  }

  const folderLabel = workspace === "cloud" ? cloudLabel(cloudProvider) : "local folder";
  const scopeLabel =
    mode === "commands"
      ? "commands"
      : mode === "symbols"
        ? "symbols"
        : mode === "tasks"
          ? "task lists"
          : mode === "create"
            ? `new ${fileType}`
            : mode === "rename"
              ? "rename"
              : mode === "create-task-list"
                ? "new list"
                : mode === "create-task"
                  ? "new task"
                  : mode === "create-task-file"
                    ? (activeTaskName ?? activeTaskListName ?? "file")
                    : mode === "rename-task-list"
                      ? "rename list"
                      : mode === "rename-task"
                        ? "rename task"
                        : workspace === "cloud"
                          ? cloudShortLabel(cloudProvider)
                          : "local";

  const placeholder =
    mode === "commands"
      ? "type a command…"
      : mode === "symbols"
        ? "go to symbol or heading…"
        : mode === "tasks"
          ? taskToAdd
            ? `choose or create a list for "${taskToAdd}"…`
            : `find lists or tasks in ${folderLabel}…`
          : mode === "create"
            ? `new ${fileType} name in ${folderLabel}…`
            : mode === "rename"
              ? `rename "${currentName ?? ""}" to…`
              : mode === "create-task-list"
                ? "new task list name (e.g. sprint-a-tasks)…"
                : mode === "create-task"
                  ? activeTaskListName
                    ? `new task in ${activeTaskListName} (e.g. do-task-a)…`
                    : "new task name…"
                  : mode === "create-task-file"
                    ? `new file in ${activeTaskName ?? activeTaskListName ?? "task"}/…`
                    : mode === "rename-task-list"
                      ? `rename task list "${activeTaskListName ?? ""}" to…`
                      : mode === "rename-task"
                        ? `rename task "${activeTaskName ?? ""}" to…`
                        : "open or create a file…";

  const promptActionLabel =
    promptMode === "create"
      ? `create "${filename}"`
      : promptMode === "rename"
        ? `rename to "${trimmedPrompt}"`
        : promptMode === "create-task-list"
          ? `create task list "${trimmedPrompt}"`
          : promptMode === "create-task"
            ? `create task "${trimmedPrompt}"`
            : promptMode === "create-task-file"
              ? `create file "${trimmedPrompt}"`
              : promptMode === "rename-task-list"
                ? `rename list to "${trimmedPrompt}"`
                : `rename task to "${trimmedPrompt}"`;

  const emptyLabel = () => {
    if (mode === "commands") return "no matching commands";
    if (mode === "symbols")
      return symbols.length ? "no matching symbols" : "no symbols found in this file";
    if (loading) return mode === "tasks" ? "loading task lists…" : "loading files…";
    if (trimmedPrompt) return invalidName;
    return mode === "tasks"
      ? "no task lists yet. type a name to create one"
      : "no files yet. type a filename to create one";
  };

  const action =
    mode === "commands"
      ? "run"
      : mode === "symbols"
        ? "go to"
        : mode === "tasks"
          ? taskItems[nav.activeIndex]?.create
            ? "create list"
            : taskToAdd
              ? "add task"
              : "open list"
          : fileItems[nav.activeIndex]?.create
            ? "create"
            : "open";
  const hintId = useId();
  return (
    <div
      className="palette-backdrop"
      onMouseMove={nav.onMouseMove}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
        else if (
          e.target instanceof Element &&
          !e.target.matches("input, .palette-list, .palette-prompt-hint")
        )
          e.preventDefault();
      }}
    >
      <div
        className="palette"
        role="dialog"
        aria-modal="true"
        aria-label={
          mode === "commands" ? "command palette" : mode === "files" ? "quick open" : scopeLabel
        }
        tabIndex={-1}
        onKeyDown={nav.onKeyDown}
      >
        <div className="palette-input-row">
          <input
            ref={inputRef}
            {...nav.inputProps}
            className="palette-input"
            type="text"
            value={query}
            aria-label={placeholder}
            aria-describedby={promptMode && promptValid ? undefined : hintId}
            aria-invalid={promptMode && trimmedPrompt ? !promptValid : undefined}
            placeholder={placeholder}
            spellCheck={false}
            autoComplete="off"
            onChange={(e) => {
              setQuery(e.target.value);
              setSelected(0);
            }}
          />
          <span className="palette-scope" title={scopeLabel}>
            {scopeLabel}
          </span>
        </div>

        {promptMode ? (
          <div className="palette-prompt-hint">
            {promptValid ? (
              <button
                type="button"
                className="palette-item active palette-prompt-action"
                onClick={submitPrompt}
              >
                <span className="palette-name">{promptActionLabel}</span>
                <span className="palette-meta">
                  <kbd className="palette-kbd">↩</kbd>
                </span>
              </button>
            ) : (
              <div
                id={hintId}
                role="status"
                className={trimmedPrompt ? "palette-empty palette-error" : "palette-empty"}
              >
                {trimmedPrompt ? invalidName : "type a name and press enter"}
              </div>
            )}
          </div>
        ) : (
          <>
            <ul {...nav.listProps} aria-label={scopeLabel}>
              {mode === "files" &&
                fileItems.map((item, index) => {
                  const current = !item.create && item.name === activeWorkspaceFile;
                  const dirty = !item.create && dirtyNames.has(item.name);
                  return (
                    <li
                      key={item.create ? `create:${item.name}` : item.name}
                      {...nav.optionProps(index)}
                    >
                      <span className="palette-name" title={item.name}>
                        {item.create ? `create "${item.name}"` : item.name}
                      </span>
                      <span className="palette-meta">
                        {dirty && (
                          <span
                            className="palette-dirty"
                            role="img"
                            aria-label="unsaved edits"
                            title="unsaved edits"
                          />
                        )}
                        {current && <span>open</span>}
                        {item.create && <span>new</span>}
                      </span>
                    </li>
                  );
                })}

              {mode === "tasks" &&
                taskItems.map((item, index) => {
                  const current = !item.create && item.name === activeTaskListName;
                  const total = item.create ? 0 : item.list.tasks.length;
                  return (
                    <li
                      key={item.create ? `create-task:${item.name}` : item.name}
                      {...nav.optionProps(index)}
                    >
                      <span className="palette-name" title={item.name}>
                        {item.create ? `create task list "${item.name}"` : item.name}
                        {!item.create && item.match && (
                          <span className="palette-match" title={item.match.name}>
                            {item.match.done ? "done" : "task"} · {item.match.name}
                          </span>
                        )}
                      </span>
                      <span className="palette-meta">
                        {!item.create && (
                          <span>{total ? `${item.done}/${total} done` : "no tasks"}</span>
                        )}
                        {current && <span>open</span>}
                        {item.create && <span>new</span>}
                      </span>
                    </li>
                  );
                })}

              {mode === "commands" &&
                commandItems.map((cmd, index) => (
                  <li key={cmd.id} {...nav.optionProps(index)}>
                    <span className="palette-name" title={cmd.label}>
                      {cmd.label}
                    </span>
                    <span className="palette-meta">
                      {cmd.shortcut && <kbd className="palette-kbd">{cmd.shortcut}</kbd>}
                      {cmd.current && (
                        <span className="palette-current" title={cmd.currentLabel}>
                          {cmd.currentLabel ?? "open"}
                        </span>
                      )}
                    </span>
                  </li>
                ))}

              {mode === "symbols" &&
                symbolItems.map((sym, index) => (
                  <li key={`${sym.line}:${sym.kind}:${sym.name}`} {...nav.optionProps(index)}>
                    <span
                      className="palette-name"
                      title={sym.name}
                      style={
                        sym.depth ? { paddingLeft: `${Math.min(sym.depth, 6) * 10}px` } : undefined
                      }
                    >
                      {sym.name}
                    </span>
                    <span className="palette-meta">
                      {sym.detail && <span className="palette-symbol-kind">{sym.detail}</span>}
                      <span>L{sym.line}</span>
                    </span>
                  </li>
                ))}
            </ul>
            {!itemCount && (
              <div role="status" className="palette-empty">
                {emptyLabel()}
              </div>
            )}
            <div id={hintId} className="palette-hints">
              {mode === "files" && <span>&gt; commands · @ symbols</span>}
              {!!itemCount && <span>↑↓ move · ↵ {action}</span>}
              {mode !== "files" && <span>esc close</span>}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
