import { useEffect, useMemo, useRef, useState } from "react";
import { cloudLabel, cloudShortLabel, isValidFilename } from "../shared/cloud";
import type { CloudProvider, Workspace } from "../shared/types";

/** Score a filename against a query: exact > prefix > substring > subsequence; -1 = no match. */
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

/** Clamp a keyboard step within `[0, length - 1]` so browsing past either edge stays put. */
export const stepPaletteIndex = (current: number, delta: -1 | 1, length: number): number => {
  if (length <= 0) return 0;
  return Math.max(0, Math.min(length - 1, current + delta));
};

type Item = { name: string; create?: boolean };

type PaletteProps = {
  workspace: Workspace;
  cloudProvider?: CloudProvider;
  files: string[];
  loading: boolean;
  currentName?: string;
  dirtyNames: ReadonlySet<string>;
  onSelect: (filename: string) => void;
  onClose: () => void;
};

/** Minimal floating file switcher & creator (Cmd+P). */
export function Palette({
  workspace,
  cloudProvider,
  files,
  loading,
  currentName,
  dirtyNames,
  onSelect,
  onClose,
}: PaletteProps) {
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const scrollNeededRef = useRef(true);
  const pointerRef = useRef<{ x: number; y: number } | null>(null);
  const ignoreHoverUntilMoveRef = useRef(false);

  const items = useMemo<Item[]>(() => {
    const trimmed = query.trim();
    const matched = filterFiles(files, trimmed).map<Item>((name) => ({ name }));
    const exact = files.some((file) => file.toLowerCase() === trimmed.toLowerCase());
    if (trimmed && !exact && isValidFilename(trimmed)) {
      matched.push({ name: trimmed, create: true });
    }
    return matched;
  }, [files, query]);

  const activeIndex = items.length ? Math.min(selected, items.length - 1) : 0;

  const scrollSelected = () => {
    listRef.current
      ?.querySelector<HTMLElement>('[aria-selected="true"]')
      ?.scrollIntoView({ block: "nearest" });
  };

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  useEffect(() => {
    if (!scrollNeededRef.current) return;
    scrollNeededRef.current = false;
    scrollSelected();
  }, [activeIndex, query]);

  const choose = (item: Item | undefined) => {
    if (!item) return;
    onSelect(item.name);
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      onClose();
    } else if (e.key === "ArrowDown" || (e.ctrlKey && e.key.toLowerCase() === "n")) {
      e.preventDefault();
      if (!items.length) return;
      const next = stepPaletteIndex(activeIndex, 1, items.length);
      ignoreHoverUntilMoveRef.current = true;
      scrollNeededRef.current = true;
      if (next === activeIndex) scrollSelected();
      else setSelected(next);
    } else if (e.key === "ArrowUp" || (e.ctrlKey && e.key.toLowerCase() === "p")) {
      e.preventDefault();
      if (!items.length) return;
      const next = stepPaletteIndex(activeIndex, -1, items.length);
      ignoreHoverUntilMoveRef.current = true;
      scrollNeededRef.current = true;
      if (next === activeIndex) scrollSelected();
      else setSelected(next);
    } else if (e.key === "Enter") {
      e.preventDefault();
      choose(items[activeIndex]);
    }
  };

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
        aria-label="Switch file"
        tabIndex={-1}
        onKeyDown={handleKeyDown}
      >
        <div className="palette-input-row">
          <input
            ref={inputRef}
            className="palette-input"
            type="text"
            value={query}
            placeholder={`Switch or create file in ${workspace === "cloud" ? cloudLabel(cloudProvider) : "local folder"}…`}
            spellCheck={false}
            autoComplete="off"
            onChange={(e) => {
              scrollNeededRef.current = true;
              setQuery(e.target.value);
              setSelected(0);
            }}
          />
          <span className="palette-scope">
            {workspace === "cloud" ? cloudShortLabel(cloudProvider) : "local"}
          </span>
        </div>
        <ul ref={listRef} className="palette-list" role="listbox">
          {loading && !items.length && <li className="palette-empty">Loading files…</li>}
          {!loading && !items.length && (
            <li className="palette-empty">
              {query.trim() ? "Enter a plain file name to create it" : "No files yet"}
            </li>
          )}
          {items.map((item, index) => {
            const active = index === activeIndex;
            const current = !item.create && item.name === currentName;
            const dirty = !item.create && dirtyNames.has(item.name);
            return (
              <li
                key={item.create ? `create:${item.name}` : item.name}
                role="option"
                aria-selected={active}
                className={active ? "palette-item active" : "palette-item"}
                onMouseMove={(e) => {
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
                }}
                onMouseDown={(e) => {
                  e.preventDefault();
                  choose(item);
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
        </ul>
      </div>
    </div>
  );
}
