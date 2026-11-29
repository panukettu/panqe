import { useEffect, useMemo, useRef, useState } from "react";
import { THEME_IDS } from "../shared/themes";
import type { ThemeId } from "../shared/types";
import { filterFiles, stepPaletteIndex } from "./palette";

type ThemePaletteProps = {
  currentTheme: ThemeId;
  onPreview: (theme: ThemeId) => void;
  onSelect: (theme: ThemeId) => void;
  onClose: () => void;
};

/** Theme switcher with live preview (Cmd+Shift+T). */
export function ThemePalette({ currentTheme, onPreview, onSelect, onClose }: ThemePaletteProps) {
  const [query, setQuery] = useState("");
  const items = useMemo(() => filterFiles(THEME_IDS, query) as ThemeId[], [query]);
  const initialIndex = Math.max(0, THEME_IDS.indexOf(currentTheme));
  const [selected, setSelected] = useState(initialIndex);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const scrollNeededRef = useRef(true);
  const pointerRef = useRef<{ x: number; y: number } | null>(null);
  const ignoreHoverUntilMoveRef = useRef(false);
  const previewRef = useRef(onPreview);
  previewRef.current = onPreview;
  const activeIndex = items.length ? Math.min(selected, items.length - 1) : 0;
  const activeTheme = items[activeIndex];

  const scrollSelected = () => {
    listRef.current
      ?.querySelector<HTMLElement>('[aria-selected="true"]')
      ?.scrollIntoView({ block: "nearest" });
  };

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  useEffect(() => {
    if (activeTheme) previewRef.current(activeTheme);
  }, [activeTheme]);

  useEffect(() => {
    if (!scrollNeededRef.current) return;
    scrollNeededRef.current = false;
    scrollSelected();
  }, [activeIndex, query]);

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
      if (activeTheme) onSelect(activeTheme);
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
        aria-label="Switch theme"
        tabIndex={-1}
        onKeyDown={handleKeyDown}
      >
        <div className="palette-input-row">
          <input
            ref={inputRef}
            className="palette-input"
            type="text"
            value={query}
            placeholder="Switch theme (live preview)…"
            spellCheck={false}
            autoComplete="off"
            onChange={(e) => {
              scrollNeededRef.current = true;
              setQuery(e.target.value);
              setSelected(0);
            }}
          />
          <span className="palette-scope">theme</span>
        </div>
        <ul ref={listRef} className="palette-list" role="listbox">
          {!items.length && <li className="palette-empty">No matching theme</li>}
          {items.map((theme, index) => {
            const active = index === activeIndex;
            const current = theme === currentTheme;
            return (
              <li
                key={theme}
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
                  onSelect(theme);
                }}
              >
                <span className="palette-name">{theme}</span>
                <span className="palette-meta">{current && <span>active</span>}</span>
              </li>
            );
          })}
        </ul>
      </div>
    </div>
  );
}
