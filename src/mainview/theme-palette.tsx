import { useEffect, useId, useMemo, useRef, useState } from "react";
import { THEME_IDS } from "../shared/themes";
import type { ThemeId } from "../shared/types";
import { filterFiles, usePaletteNavigation } from "./palette";

type ThemePaletteProps = {
  currentTheme: ThemeId;
  onPreview: (theme: ThemeId) => void;
  onSelect: (theme: ThemeId) => void;
  onClose: () => void;
};

/** Theme switcher with live preview. */
export function ThemePalette({ currentTheme, onPreview, onSelect, onClose }: ThemePaletteProps) {
  const [query, setQuery] = useState("");
  const items = useMemo(() => filterFiles(THEME_IDS, query) as ThemeId[], [query]);
  const nav = usePaletteNavigation(
    query,
    items.length,
    onClose,
    (index) => onSelect(items[index]!),
    false,
    Math.max(0, THEME_IDS.indexOf(currentTheme)),
  );
  const { inputRef } = nav;
  const previewRef = useRef(onPreview);
  previewRef.current = onPreview;
  const preview = items[nav.activeIndex] ?? currentTheme;
  const hintId = useId();

  useEffect(() => {
    inputRef.current?.focus();
  }, [inputRef]);

  useEffect(() => {
    previewRef.current(preview);
  }, [preview]);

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
        aria-label="switch theme"
        aria-modal="true"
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
            aria-label="find a theme"
            aria-describedby={hintId}
            placeholder="find a theme…"
            spellCheck={false}
            autoComplete="off"
            onChange={(e) => {
              setQuery(e.target.value);
              nav.setSelected(0);
            }}
          />
          <span className="palette-scope">theme</span>
        </div>
        <ul {...nav.listProps} aria-label="themes">
          {items.map((theme, index) => (
            <li key={theme} {...nav.optionProps(index)}>
              <span className="palette-name">{theme}</span>
              {theme === currentTheme && <span className="palette-meta">active</span>}
            </li>
          ))}
        </ul>
        {!items.length && (
          <div role="status" className="palette-empty">
            no matching themes
          </div>
        )}
        <div id={hintId} className="palette-hints">
          {!!items.length && <span>↑↓ preview · ↵ apply</span>}
          <span>esc cancel</span>
        </div>
      </div>
    </div>
  );
}
