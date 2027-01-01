import { useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { cloudShortLabel, isListedLocalFile } from "../shared/cloud";
import { SNIPS_FILENAME } from "../shared/snips";
import type { HttpSummary } from "../shared/http-file";
import type { CloudProvider, Workspace } from "../shared/types";
import { creationFilename, fileTypes, filterFiles } from "./palette";

const itemTypes = [...fileTypes, "task"] as const;

export type WorkspaceFileProps = {
  workspace: Workspace;
  cloudProvider?: CloudProvider;
  files: readonly string[];
  filesLoading?: boolean;
  /** The requests inside a .http file, once known. */
  httpRequests?: (filename: string) => readonly HttpSummary[] | undefined;
  activeFileName?: string;
  activeConfigName?: string;
  dirtyFileNames: ReadonlySet<string>;
  onOpenFile: (filename: string) => void;
  onCreateFile: (filename: string) => void;
  onNewTask: (name: string) => void;
  onRequestRename: (filename: string) => void;
  onFileError?: (message: string) => void;
};

type FileExplorerProps = WorkspaceFileProps & {
  visible: boolean;
  activeRelPath?: string;
  taskListCount: number;
  onShowTasks: () => void;
};

export function FileExplorer({
  visible,
  workspace,
  cloudProvider,
  files,
  filesLoading,
  httpRequests,
  activeFileName,
  activeConfigName,
  activeRelPath,
  dirtyFileNames,
  taskListCount,
  onShowTasks,
  onOpenFile,
  onCreateFile,
  onNewTask,
  onRequestRename,
  onFileError,
}: FileExplorerProps) {
  const [query, setQuery] = useState("");
  const [newName, setNewName] = useState("");
  const [itemType, setItemType] = useState<(typeof itemTypes)[number]>("file");
  const filterRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const listId = useId();
  const menuRef = useRef<HTMLDivElement>(null);
  const menuFile = useRef("");
  const activeRef = useRef<HTMLButtonElement>(null);
  const active =
    !activeRelPath && !activeConfigName && activeFileName && files.includes(activeFileName)
      ? activeFileName
      : undefined;
  const filter = query.trim();
  const matches = useMemo(() => (filter ? filterFiles(files, filter) : files), [files, filter]);
  const tabStop = filter ? matches[0] : (active ?? matches[0]);

  useLayoutEffect(() => {
    if (!visible || !listRef.current) return;
    if (filter || !activeRef.current) listRef.current.scrollTop = 0;
    else activeRef.current.scrollIntoView({ block: "nearest" });
  }, [visible, active, matches, filter]);

  // Keep the new-file draft across tab switches without rendering a hidden list.
  if (!visible) return null;

  const resetFilter = () => {
    setQuery("");
    filterRef.current?.focus();
  };

  const openFile = (name: string) => {
    setQuery("");
    onOpenFile(name);
  };

  const submitNewItem = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newName.trim();
    if (!trimmed) return;
    if (!isListedLocalFile(trimmed)) {
      onFileError?.("use a name without slashes or a leading dot.");
      return;
    }
    setNewName("");
    setQuery("");
    if (itemType === "task") onNewTask(trimmed);
    else onCreateFile(creationFilename(trimmed, itemType));
  };

  const focusFile = (index: number) => {
    if (index < 0) filterRef.current?.focus();
    else listRef.current?.children[index]?.querySelector("button")?.focus();
  };

  const showMenu = (name: string, row: HTMLButtonElement, x: number, y: number) => {
    const menu = menuRef.current;
    if (!menu) return;
    menuFile.current = name;
    row.focus({ preventScroll: true });
    menu.showPopover();
    menu.style.left = `${Math.max(0, Math.min(x, innerWidth - menu.offsetWidth))}px`;
    menu.style.top = `${Math.max(0, Math.min(y, innerHeight - menu.offsetHeight))}px`;
    menu.querySelector("button")?.focus({ preventScroll: true });
  };

  const workspaceLabel = workspace === "cloud" ? cloudShortLabel(cloudProvider ?? "r2") : "local";
  return (
    <div className="task-sidebar-body">
      <div className="explorer-header-row">
        <span className="explorer-workspace-badge">{workspaceLabel}</span>
        <span className="explorer-count" role="status">
          {filesLoading
            ? "loading…"
            : filter
              ? `${matches.length} of ${files.length}`
              : files.length}
        </span>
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
          onClick={onShowTasks}
        >
          <span className="explorer-context-kind">task</span>
          <span className="explorer-context-name">{activeRelPath.replace(/^tasks\//, "")}</span>
        </button>
      )}

      <div className="explorer-controls">
        <input
          ref={filterRef}
          className="task-quick-input"
          aria-label="filter files"
          placeholder="filter files…"
          title="↓ ↑ browse files · enter opens first · esc clears"
          spellCheck={false}
          autoComplete="off"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing) return;
            if (e.key === "Escape") {
              e.preventDefault();
              if (query) resetFilter();
              else e.currentTarget.blur();
            } else if (e.key === "Enter" && matches.length) {
              e.preventDefault();
              openFile(matches[0]);
            } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
              e.preventDefault();
              focusFile(e.key === "ArrowDown" ? 0 : matches.length - 1);
            }
          }}
        />
        {query && (
          <button
            type="button"
            className="explorer-action"
            aria-label="clear filter"
            title="clear filter (esc)"
            onClick={resetFilter}
          >
            clear
          </button>
        )}
      </div>

      <ul
        className="explorer-file-list"
        ref={listRef}
        aria-label="workspace files"
        aria-busy={filesLoading}
      >
        {!matches.length && (
          <li className="task-checklist-empty">
            {filesLoading
              ? "loading files…"
              : files.length
                ? "no matching files"
                : "no files yet — create one below"}
          </li>
        )}
        {matches.map((name, index) => {
          const isActive = name === active;
          const canRename = name.toLowerCase() !== SNIPS_FILENAME;
          const requests = httpRequests?.(name);
          const requestsId = requests?.length ? `${listId}-${index}` : undefined;
          return (
            <li key={name}>
              <button
                type="button"
                ref={isActive ? activeRef : undefined}
                className="explorer-file-btn"
                aria-current={isActive ? "true" : undefined}
                tabIndex={name === tabStop ? 0 : -1}
                title={name}
                aria-label={
                  requestsId && (dirtyFileNames.has(name) ? `${name}, unsaved edits` : name)
                }
                aria-describedby={requestsId}
                onClick={() => openFile(name)}
                aria-haspopup={canRename ? "menu" : undefined}
                onContextMenu={(e) => {
                  if (!canRename) return;
                  e.preventDefault();
                  showMenu(name, e.currentTarget, e.clientX, e.clientY);
                }}
                onKeyDown={(e) => {
                  if (canRename && (e.key === "ContextMenu" || (e.shiftKey && e.key === "F10"))) {
                    e.preventDefault();
                    const row = e.currentTarget.getBoundingClientRect();
                    showMenu(name, e.currentTarget, row.left + 12, row.bottom);
                  } else if (e.key === "Escape") {
                    e.preventDefault();
                    resetFilter();
                  } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
                    e.preventDefault();
                    focusFile(index + (e.key === "ArrowDown" ? 1 : -1));
                  } else if (e.key === "Home" || e.key === "End") {
                    e.preventDefault();
                    focusFile(e.key === "Home" ? 0 : matches.length - 1);
                  }
                }}
              >
                {dirtyFileNames.has(name) && (
                  <span className="task-tab-dirty" title="unsaved edits" />
                )}
                <span className="explorer-file-name">{name}</span>
                {requestsId && (
                  <span className="explorer-requests" id={requestsId}>
                    {requests!.map(({ id, method, url }) => (
                      <span key={id} title={`${id} · ${method} ${url}`}>
                        <strong>{method}</strong> {url}{" "}
                      </span>
                    ))}
                  </span>
                )}
              </button>
            </li>
          );
        })}
      </ul>

      <div
        ref={menuRef}
        popover="auto"
        role="menu"
        aria-label="File"
        className="explorer-file-menu"
      >
        <button
          type="button"
          role="menuitem"
          onClick={() => {
            menuRef.current?.hidePopover();
            const name = menuFile.current;
            if (!files.includes(name)) return;
            setQuery("");
            onRequestRename(name);
          }}
        >
          Rename
        </button>
      </div>

      {taskListCount > 0 && (
        <button type="button" className="explorer-tasks-link" onClick={onShowTasks}>
          <span>tasks/</span>
          <span className="explorer-count">{taskListCount}</span>
        </button>
      )}

      <form className="explorer-controls" onSubmit={submitNewItem}>
        <input
          className="task-quick-input"
          value={newName}
          placeholder="name…"
          aria-label={`new ${itemType} name`}
          spellCheck={false}
          autoComplete="off"
          onChange={(e) => setNewName(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              setNewName("");
              e.currentTarget.blur();
            }
          }}
        />
        <select
          className="explorer-type"
          aria-label="new item type"
          value={itemType}
          onChange={(e) => setItemType(itemTypes[e.currentTarget.selectedIndex])}
        >
          {itemTypes.map((type) => (
            <option key={type} value={type}>
              {type}
            </option>
          ))}
        </select>
        <button
          type="submit"
          className="explorer-action"
          aria-label={`new ${itemType}`}
          title={`new ${itemType}`}
          disabled={!newName.trim()}
        >
          +
        </button>
      </form>
    </div>
  );
}
