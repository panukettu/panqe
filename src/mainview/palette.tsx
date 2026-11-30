import { useEffect, useMemo, useRef, useState } from "react";
import { cloudLabel, cloudShortLabel, isValidFilename } from "../shared/cloud";
import type { DocumentSymbol } from "../shared/symbols";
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

export type PaletteInitialMode = "files" | "commands" | "symbols" | "create" | "rename";

type FileItem = { name: string; create?: boolean };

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
  onSelectFile: (filename: string) => void;
  onRenameFile: (newFilename: string) => void;
  onSelectSymbol: (line: number) => void;
  onClose: () => void;
};

const initialQueryFor = (mode: PaletteInitialMode, currentName?: string) => {
  if (mode === "commands") return ">";
  if (mode === "symbols") return "@";
  if (mode === "rename") return currentName ?? "";
  return "";
};

/** Unified VS Code-style quick file switcher (Cmd+P), command palette (Cmd+Shift+P / `>`), and symbol outline (Cmd+Shift+O / `@`). */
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
  onSelectFile,
  onRenameFile,
  onSelectSymbol,
  onClose,
}: PaletteProps) {
  const [promptMode, setPromptMode] = useState<"create" | "rename" | null>(
    initialMode === "create" || initialMode === "rename" ? initialMode : null,
  );
  const [query, setQuery] = useState(() => initialQueryFor(initialMode, currentName));
  const [selected, setSelected] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const scrollNeededRef = useRef(true);
  const pointerRef = useRef<{ x: number; y: number } | null>(null);
  const ignoreHoverUntilMoveRef = useRef(false);

  const parsed = useMemo(() => parsePaletteQuery(query), [query]);
  const mode = promptMode ?? parsed.mode;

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
    } else {
      const end = input.value.length;
      input.setSelectionRange(end, end);
    }
  }, [promptMode]);

  useEffect(() => {
    if (!scrollNeededRef.current) return;
    scrollNeededRef.current = false;
    scrollSelected();
  }, [activeIndex, query]);

  const runCommand = (cmd: PaletteCommand | undefined) => {
    if (!cmd) return;
    if (cmd.id === "file:create") {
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
      setPromptMode("rename");
      setQuery(currentName);
      setSelected(0);
      return;
    }
    if (cmd.id === "file:switch") {
      setPromptMode(null);
      setQuery("");
      setSelected(0);
      return;
    }
    if (cmd.id === "go:symbol") {
      setPromptMode(null);
      setQuery("@");
      setSelected(0);
      return;
    }
    cmd.run();
  };

  const submitPrompt = () => {
    const trimmed = query.trim();
    if (!trimmed || !isValidFilename(trimmed)) return;
    if (promptMode === "create") onSelectFile(trimmed);
    else if (promptMode === "rename") onRenameFile(trimmed);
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
      ignoreHoverUntilMoveRef.current = true;
      scrollNeededRef.current = true;
      if (next === activeIndex) scrollSelected();
      else setSelected(next);
    } else if (e.key === "ArrowUp" || (e.ctrlKey && e.key.toLowerCase() === "p")) {
      e.preventDefault();
      if (!itemCount) return;
      const next = stepPaletteIndex(activeIndex, -1, itemCount);
      ignoreHoverUntilMoveRef.current = true;
      scrollNeededRef.current = true;
      if (next === activeIndex) scrollSelected();
      else setSelected(next);
    } else if (e.key === "Enter") {
      e.preventDefault();
      if (mode === "files") {
        const item = fileItems[activeIndex];
        if (item) onSelectFile(item.name);
      } else if (mode === "commands") {
        runCommand(commandItems[activeIndex]);
      } else if (mode === "symbols") {
        const sym = symbolItems[activeIndex];
        if (sym) onSelectSymbol(sym.line);
      }
    }
  };

  const onHoverIndex = (index: number, e: React.MouseEvent) => {
    const prev = pointerRef.current;
    if (prev && prev.x === e.clientX && prev.y === e.clientY) return;
    pointerRef.current = { x: e.clientX, y: e.clientY };
    if (ignoreHoverUntilMoveRef.current) {
      ignoreHoverUntilMoveRef.current = false;
      if (!prev) return;
    }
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
        : mode === "create"
          ? "new file"
          : mode === "rename"
            ? "rename"
            : workspace === "cloud"
              ? cloudShortLabel(cloudProvider)
              : "local";

  const placeholder =
    mode === "commands"
      ? "Type a command…"
      : mode === "symbols"
        ? "Go to symbol or heading…"
        : mode === "create"
          ? `New filename in ${folderLabel}…`
          : mode === "rename"
            ? `Rename "${currentName ?? ""}" to…`
            : `Switch file in ${folderLabel} (type > for commands, @ for symbols)…`;

  const trimmedPrompt = query.trim();
  const promptValid = !!trimmedPrompt && isValidFilename(trimmedPrompt);

  return (
    <div
      className="palette-backdrop"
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
                <span className="palette-name">
                  {promptMode === "create"
                    ? `Create "${trimmedPrompt}"`
                    : `Rename to "${trimmedPrompt}"`}
                </span>
                <span className="palette-meta">
                  <kbd className="palette-kbd">↩</kbd>
                </span>
              </button>
            ) : (
              <div className="palette-empty">
                {trimmedPrompt
                  ? "Enter a plain filename without slashes"
                  : promptMode === "create"
                    ? "Enter a filename to create"
                    : "Enter a new filename"}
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
