import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { cloudLabel, cloudShortLabel, isValidFilename } from "../shared/cloud";
import type { DocumentSymbol } from "../shared/symbols";
import { isValidTodoSegment, type TodoList } from "../shared/todos";
import type { CloudProvider, Workspace } from "../shared/types";

/** Score a string against a query: exact > prefix > substring > subsequence; -1 = no match. */
export const scoreFile = (name: string, query: string): number => {
  const q = query.trim().toLowerCase();
  if (!q) return 0;
  const lower = name.toLowerCase();
  if (lower === q) return 1000;
  if (lower.startsWith(q)) return 500 - lower.length;
  const idx = lower.indexOf(q);
  if (idx !== -1) return 200 - idx - lower.length * 0.1;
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

export type PaletteCommand = {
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
export const stepPaletteIndex = (current: number, delta: -1 | 1, length: number): number => {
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

export type PromptMode =
  | "create"
  | "rename"
  | "create-todo-list"
  | "create-todo-task"
  | "create-todo-file"
  | "rename-todo-list"
  | "rename-todo-task";

export type PaletteInitialMode = "files" | "commands" | "symbols" | "todos" | PromptMode;

type FileItem = { name: string; create?: boolean };
type TodoItem = { name: string; list?: TodoList; create?: boolean };

const isPromptMode = (mode: PaletteInitialMode): mode is PromptMode =>
  mode !== "files" && mode !== "commands" && mode !== "symbols" && mode !== "todos";

type PaletteProps = {
  initialMode: PaletteInitialMode;
  workspace: Workspace;
  cloudProvider?: CloudProvider;
  files: string[];
  loading: boolean;
  currentName?: string;
  dirtyNames: ReadonlySet<string>;
  commands: readonly PaletteCommand[];
  symbols: readonly DocumentSymbol[];
  todoLists: readonly TodoList[];
  activeTodoListName?: string;
  activeTodoTaskName?: string;
  onSelectFile: (filename: string) => void;
  onRenameFile: (newFilename: string) => void;
  onSelectSymbol: (line: number) => void;
  onOpenTodoList: (list: TodoList) => void;
  onCreateTodoList: (name: string) => void;
  onCreateTodoTask: (name: string) => void;
  onCreateTodoFile: (filename: string) => void;
  onRenameTodoList: (newName: string) => void;
  onRenameTodoTask: (newName: string) => void;
  onEnterSymbols?: () => void;
  onClose: () => void;
};

const initialQueryFor = (
  mode: PaletteInitialMode,
  currentName?: string,
  activeTodoListName?: string,
  activeTodoTaskName?: string,
) => {
  if (mode === "commands") return ">";
  if (mode === "symbols") return "@";
  if (mode === "rename") return currentName ?? "";
  if (mode === "rename-todo-list") return activeTodoListName ?? "";
  if (mode === "rename-todo-task") return activeTodoTaskName ?? "";
  return "";
};

/** Unified VS Code-style quick file switcher (Cmd+P), command palette (Cmd+Shift+P / `>`), symbol outline (Cmd+Shift+O / `@`), and Todos switcher (`Opt+T`). */
export function Palette({
  initialMode,
  workspace,
  cloudProvider,
  files,
  loading,
  currentName,
  dirtyNames,
  commands,
  symbols,
  todoLists,
  activeTodoListName,
  activeTodoTaskName,
  onSelectFile,
  onRenameFile,
  onSelectSymbol,
  onOpenTodoList,
  onCreateTodoList,
  onCreateTodoTask,
  onCreateTodoFile,
  onRenameTodoList,
  onRenameTodoTask,
  onEnterSymbols,
  onClose,
}: PaletteProps) {
  const [promptMode, setPromptMode] = useState<PromptMode | null>(
    isPromptMode(initialMode) ? initialMode : null,
  );
  const [todosView, setTodosView] = useState(initialMode === "todos");
  const [query, setQuery] = useState(() =>
    initialQueryFor(initialMode, currentName, activeTodoListName, activeTodoTaskName),
  );
  const [selected, setSelected] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const scrollNeededRef = useRef(true);
  const pointerRef = useRef<HoverPointer>(null);

  const parsed = useMemo(() => parsePaletteQuery(query), [query]);
  const mode: "files" | "commands" | "symbols" | "todos" | PromptMode =
    promptMode ?? (todosView && parsed.mode === "files" ? "todos" : parsed.mode);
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
    if (trimmed && !exact && isValidFilename(trimmed)) {
      matched.push({ name: trimmed, create: true });
    }
    return matched;
  }, [mode, files, parsed.query]);

  const todoItems = useMemo<TodoItem[]>(() => {
    if (mode !== "todos") return [];
    const trimmed = parsed.query.trim();
    const names = todoLists.map((l) => l.name);
    const byName = new Map(todoLists.map((l) => [l.name, l]));
    const matched = filterFiles(names, trimmed).map<TodoItem>((name) => ({
      name,
      list: byName.get(name),
    }));
    const exact = names.some((n) => n.toLowerCase() === trimmed.toLowerCase());
    if (trimmed && !exact && isValidTodoSegment(trimmed)) {
      matched.push({ name: trimmed, create: true });
    }
    return matched;
  }, [mode, todoLists, parsed.query]);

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
      : mode === "todos"
        ? todoItems.length
        : mode === "commands"
          ? commandItems.length
          : mode === "symbols"
            ? symbolItems.length
            : 0;

  const activeIndex = itemCount ? Math.min(selected, itemCount - 1) : 0;

  const scrollSelected = () => {
    listRef.current
      ?.querySelector<HTMLElement>('[aria-selected="true"]')
      ?.scrollIntoView({ block: "nearest" });
  };

  useEffect(() => {
    const input = inputRef.current;
    if (!input) return;
    input.focus();
    if (promptMode === "rename") {
      const dot = input.value.lastIndexOf(".");
      input.setSelectionRange(0, dot > 0 ? dot : input.value.length);
    } else if (promptMode === "rename-todo-list" || promptMode === "rename-todo-task") {
      input.setSelectionRange(0, input.value.length);
    } else {
      const end = input.value.length;
      input.setSelectionRange(end, end);
    }
  }, [promptMode, todosView]);

  useEffect(() => {
    if (!scrollNeededRef.current) return;
    scrollNeededRef.current = false;
    scrollSelected();
  }, [activeIndex, query]);

  const runCommand = (cmd: PaletteCommand | undefined) => {
    if (!cmd) return;
    if (cmd.id === "file:create") {
      setTodosView(false);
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
      setTodosView(false);
      setPromptMode("rename");
      setQuery(currentName);
      setSelected(0);
      return;
    }
    if (cmd.id === "file:switch") {
      setTodosView(false);
      setPromptMode(null);
      setQuery("");
      setSelected(0);
      return;
    }
    if (cmd.id === "go:symbol") {
      setTodosView(false);
      setPromptMode(null);
      setQuery("@");
      setSelected(0);
      return;
    }
    if (cmd.id === "todos:open") {
      setPromptMode(null);
      setTodosView(true);
      setQuery("");
      setSelected(0);
      return;
    }
    if (cmd.id === "todos:create-list") {
      setTodosView(false);
      setPromptMode("create-todo-list");
      setQuery("");
      setSelected(0);
      return;
    }
    if (cmd.id === "todos:create-task") {
      if (!activeTodoListName) {
        cmd.run();
        return;
      }
      setTodosView(false);
      setPromptMode("create-todo-task");
      setQuery("");
      setSelected(0);
      return;
    }
    if (cmd.id === "todos:create-file") {
      if (!activeTodoListName) {
        cmd.run();
        return;
      }
      setTodosView(false);
      setPromptMode("create-todo-file");
      setQuery("");
      setSelected(0);
      return;
    }
    if (cmd.id === "todos:rename-list") {
      if (!activeTodoListName) {
        cmd.run();
        return;
      }
      setTodosView(false);
      setPromptMode("rename-todo-list");
      setQuery(activeTodoListName);
      setSelected(0);
      return;
    }
    if (cmd.id === "todos:rename-task") {
      if (!activeTodoTaskName) {
        cmd.run();
        return;
      }
      setTodosView(false);
      setPromptMode("rename-todo-task");
      setQuery(activeTodoTaskName);
      setSelected(0);
      return;
    }
    cmd.run();
  };

  const trimmedPrompt = query.trim();
  const promptValid =
    promptMode === "create" || promptMode === "rename"
      ? !!trimmedPrompt && isValidFilename(trimmedPrompt)
      : !!trimmedPrompt && isValidTodoSegment(trimmedPrompt);

  const submitPrompt = () => {
    if (!promptValid || !promptMode) return;
    switch (promptMode) {
      case "create":
        onSelectFile(trimmedPrompt);
        break;
      case "rename":
        onRenameFile(trimmedPrompt);
        break;
      case "create-todo-list":
        onCreateTodoList(trimmedPrompt);
        break;
      case "create-todo-task":
        onCreateTodoTask(trimmedPrompt);
        break;
      case "create-todo-file":
        onCreateTodoFile(trimmedPrompt);
        break;
      case "rename-todo-list":
        onRenameTodoList(trimmedPrompt);
        break;
      case "rename-todo-task":
        onRenameTodoTask(trimmedPrompt);
        break;
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      onClose();
    } else if (promptMode) {
      if (e.key === "Enter") {
        e.preventDefault();
        submitPrompt();
      }
    } else if (e.key === "ArrowDown" || (e.ctrlKey && e.key.toLowerCase() === "n")) {
      e.preventDefault();
      if (!itemCount) return;
      const next = stepPaletteIndex(activeIndex, 1, itemCount);
      scrollNeededRef.current = true;
      if (next === activeIndex) scrollSelected();
      else setSelected(next);
    } else if (e.key === "ArrowUp" || (e.ctrlKey && e.key.toLowerCase() === "p")) {
      e.preventDefault();
      if (!itemCount) return;
      const next = stepPaletteIndex(activeIndex, -1, itemCount);
      scrollNeededRef.current = true;
      if (next === activeIndex) scrollSelected();
      else setSelected(next);
    } else if (e.key === "Enter") {
      e.preventDefault();
      if (mode === "files") {
        const item = fileItems[activeIndex];
        if (item) onSelectFile(item.name);
      } else if (mode === "todos") {
        const item = todoItems[activeIndex];
        if (item) {
          if (item.create || !item.list) onCreateTodoList(item.name);
          else onOpenTodoList(item.list);
        }
      } else if (mode === "commands") {
        runCommand(commandItems[activeIndex]);
      } else if (mode === "symbols") {
        const sym = symbolItems[activeIndex];
        if (sym) onSelectSymbol(sym.line);
      }
    }
  };

  const onHoverIndex = (index: number, e: React.MouseEvent) => {
    const res = shouldAcceptHoverMove(pointerRef.current, { x: e.clientX, y: e.clientY });
    pointerRef.current = res.pointer;
    if (!res.accept) return;
    if (index !== activeIndex) {
      scrollNeededRef.current = false;
      setSelected(index);
    }
  };

  const folderLabel = workspace === "cloud" ? cloudLabel(cloudProvider) : "local folder";
  const scopeLabel =
    mode === "commands"
      ? "commands"
      : mode === "symbols"
        ? "symbols"
        : mode === "todos"
          ? "todos"
          : mode === "create"
            ? "new file"
            : mode === "rename"
              ? "rename"
              : mode === "create-todo-list"
                ? "new todo"
                : mode === "create-todo-task"
                  ? "new task"
                  : mode === "create-todo-file"
                    ? (activeTodoTaskName ?? activeTodoListName ?? "file")
                    : mode === "rename-todo-list"
                      ? "rename list"
                      : mode === "rename-todo-task"
                        ? "rename task"
                        : workspace === "cloud"
                          ? cloudShortLabel(cloudProvider)
                          : "local";

  const placeholder =
    mode === "commands"
      ? "Type a command…"
      : mode === "symbols"
        ? "Go to symbol or heading…"
        : mode === "todos"
          ? `Open or create todo list in ${folderLabel}…`
          : mode === "create"
            ? `New filename in ${folderLabel}…`
            : mode === "rename"
              ? `Rename "${currentName ?? ""}" to…`
              : mode === "create-todo-list"
                ? "New todo list name (e.g. sprint-a-todos)…"
                : mode === "create-todo-task"
                  ? `New task in ${activeTodoListName ?? "todo"} (e.g. do-task-a)…`
                  : mode === "create-todo-file"
                    ? `New file in ${activeTodoTaskName ?? activeTodoListName ?? "todo"}/…`
                    : mode === "rename-todo-list"
                      ? `Rename todo list "${activeTodoListName ?? ""}" to…`
                      : mode === "rename-todo-task"
                        ? `Rename task "${activeTodoTaskName ?? ""}" to…`
                        : `Switch file in ${folderLabel} (type > for commands, @ for symbols)…`;

  const promptActionLabel =
    promptMode === "create"
      ? `Create "${trimmedPrompt}"`
      : promptMode === "rename"
        ? `Rename to "${trimmedPrompt}"`
        : promptMode === "create-todo-list"
          ? `Create todo list "${trimmedPrompt}"`
          : promptMode === "create-todo-task"
            ? `Create task "${trimmedPrompt}"`
            : promptMode === "create-todo-file"
              ? `Create file "${trimmedPrompt}"`
              : promptMode === "rename-todo-list"
                ? `Rename list to "${trimmedPrompt}"`
                : `Rename task to "${trimmedPrompt}"`;

  return (
    <div
      className="palette-backdrop"
      onMouseMove={(e) => {
        pointerRef.current = { x: e.clientX, y: e.clientY };
      }}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className="palette"
        role="dialog"
        aria-label={mode === "commands" ? "Command palette" : "Quick open"}
        tabIndex={-1}
        onKeyDown={handleKeyDown}
      >
        <div className="palette-input-row">
          <input
            ref={inputRef}
            className="palette-input"
            type="text"
            value={query}
            placeholder={placeholder}
            spellCheck={false}
            autoComplete="off"
            onChange={(e) => {
              scrollNeededRef.current = true;
              setQuery(e.target.value);
              setSelected(0);
            }}
          />
          <span className="palette-scope">{scopeLabel}</span>
        </div>

        {promptMode ? (
          <div className="palette-prompt-hint">
            {promptValid ? (
              <button
                type="button"
                className="palette-item active palette-prompt-action"
                onMouseDown={(e) => {
                  e.preventDefault();
                  submitPrompt();
                }}
              >
                <span className="palette-name">{promptActionLabel}</span>
                <span className="palette-meta">
                  <kbd className="palette-kbd">↩</kbd>
                </span>
              </button>
            ) : (
              <div className="palette-empty">
                {trimmedPrompt
                  ? "Enter a plain name without slashes or leading dot"
                  : "Type a name and press Enter"}
              </div>
            )}
          </div>
        ) : (
          <ul ref={listRef} className="palette-list" role="listbox">
            {mode === "files" && loading && !fileItems.length && (
              <li className="palette-empty">Loading files…</li>
            )}
            {mode === "files" && !loading && !fileItems.length && (
              <li className="palette-empty">
                {parsed.query.trim() ? "Enter a plain file name to create it" : "No files yet"}
              </li>
            )}
            {mode === "files" &&
              fileItems.map((item, index) => {
                const active = index === activeIndex;
                const current = !item.create && item.name === currentName;
                const dirty = !item.create && dirtyNames.has(item.name);
                return (
                  <li
                    key={item.create ? `create:${item.name}` : item.name}
                    role="option"
                    aria-selected={active}
                    className={active ? "palette-item active" : "palette-item"}
                    onMouseMove={(e) => onHoverIndex(index, e)}
                    onMouseDown={(e) => {
                      e.preventDefault();
                      onSelectFile(item.name);
                    }}
                  >
                    <span className="palette-name">
                      {item.create ? `Create "${item.name}"` : item.name}
                    </span>
                    <span className="palette-meta">
                      {dirty && <span className="palette-dirty" title="Unsaved edits" />}
                      {current && <span>open</span>}
                      {item.create && <span>new</span>}
                    </span>
                  </li>
                );
              })}

            {mode === "todos" && !todoItems.length && (
              <li className="palette-empty">
                {parsed.query.trim()
                  ? "Enter a plain todo list name to create it"
                  : "No todo lists yet — type a name to create one"}
              </li>
            )}
            {mode === "todos" &&
              todoItems.map((item, index) => {
                const active = index === activeIndex;
                const current = !item.create && item.name === activeTodoListName;
                const taskCount = item.list?.tasks.length ?? 0;
                return (
                  <li
                    key={item.create ? `create-todo:${item.name}` : item.name}
                    role="option"
                    aria-selected={active}
                    className={active ? "palette-item active" : "palette-item"}
                    onMouseMove={(e) => onHoverIndex(index, e)}
                    onMouseDown={(e) => {
                      e.preventDefault();
                      if (item.create || !item.list) onCreateTodoList(item.name);
                      else onOpenTodoList(item.list);
                    }}
                  >
                    <span className="palette-name">
                      {item.create ? `Create todo list "${item.name}"` : item.name}
                    </span>
                    <span className="palette-meta">
                      {!item.create && (
                        <span>
                          {taskCount} {taskCount === 1 ? "task" : "tasks"}
                        </span>
                      )}
                      {current && <span>open</span>}
                      {item.create && <span>new</span>}
                    </span>
                  </li>
                );
              })}

            {mode === "commands" && !commandItems.length && (
              <li className="palette-empty">No matching commands</li>
            )}
            {mode === "commands" &&
              commandItems.map((cmd, index) => {
                const active = index === activeIndex;
                return (
                  <li
                    key={cmd.id}
                    role="option"
                    aria-selected={active}
                    className={active ? "palette-item active" : "palette-item"}
                    onMouseMove={(e) => onHoverIndex(index, e)}
                    onMouseDown={(e) => {
                      e.preventDefault();
                      runCommand(cmd);
                    }}
                  >
                    <span className="palette-name">{cmd.label}</span>
                    <span className="palette-meta">
                      {cmd.shortcut && <kbd className="palette-kbd">{cmd.shortcut}</kbd>}
                      {cmd.current && <span>{cmd.currentLabel ?? "open"}</span>}
                    </span>
                  </li>
                );
              })}

            {mode === "symbols" && !symbolItems.length && (
              <li className="palette-empty">
                {symbols.length ? "No matching symbols" : "No symbols found in this file"}
              </li>
            )}
            {mode === "symbols" &&
              symbolItems.map((sym, index) => {
                const active = index === activeIndex;
                return (
                  <li
                    key={`${sym.line}:${sym.kind}:${sym.name}`}
                    role="option"
                    aria-selected={active}
                    className={active ? "palette-item active" : "palette-item"}
                    onMouseMove={(e) => onHoverIndex(index, e)}
                    onMouseDown={(e) => {
                      e.preventDefault();
                      onSelectSymbol(sym.line);
                    }}
                  >
                    <span
                      className="palette-name"
                      style={sym.depth ? { paddingLeft: `${sym.depth * 10}px` } : undefined}
                    >
                      {sym.name}
                    </span>
                    <span className="palette-meta">
                      {sym.detail && <span className="palette-symbol-kind">{sym.detail}</span>}
                      <span>L{sym.line}</span>
                    </span>
                  </li>
                );
              })}
          </ul>
        )}
      </div>
    </div>
  );
}
