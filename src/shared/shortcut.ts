import type { Shortcut } from "./types";

type Modifier = Exclude<keyof Shortcut, "key">;

const MODIFIERS: Record<string, Modifier> = {
  cmd: "cmd",
  command: "cmd",
  meta: "cmd",
  ctrl: "ctrl",
  control: "ctrl",
  alt: "alt",
  option: "alt",
  opt: "alt",
  shift: "shift",
};

/** Key names (lowercase) and the KeyboardEvent.key they stand for. */
const NAMED_KEYS: Record<string, string> = {
  enter: "Enter",
  return: "Enter",
  escape: "Escape",
  esc: "Escape",
  tab: "Tab",
  space: " ",
  backspace: "Backspace",
  delete: "Delete",
  up: "ArrowUp",
  down: "ArrowDown",
  left: "ArrowLeft",
  right: "ArrowRight",
  arrowup: "ArrowUp",
  arrowdown: "ArrowDown",
  arrowleft: "ArrowLeft",
  arrowright: "ArrowRight",
  home: "Home",
  end: "End",
  pageup: "PageUp",
  pagedown: "PageDown",
};

/** "Cmd+Enter" and the like; throws an Error saying what's wrong. */
export const parseShortcut = (text: string): Shortcut => {
  const parts = text.split("+").map((part) => part.trim());
  const name = parts.pop() ?? "";
  const shortcut: Shortcut = { cmd: false, ctrl: false, alt: false, shift: false, key: "" };
  for (const part of parts) {
    const modifier = MODIFIERS[part.toLowerCase()];
    if (!modifier) throw new Error(`"${part}" isn't a modifier: use Cmd, Ctrl, Alt or Shift.`);
    shortcut[modifier] = true;
  }
  const lower = name.toLowerCase();
  const fKey = /^f(?:[1-9]|1[0-9])$/.test(lower);
  shortcut.key =
    NAMED_KEYS[lower] ?? (fKey ? name.toUpperCase() : [...name].length === 1 ? lower : "");
  if (!shortcut.key) {
    throw new Error(
      `"${name}" isn't a key: use one character, F1–F19, Enter, Space, Tab, an arrow…`,
    );
  }
  if (!shortcut.cmd && !shortcut.ctrl && !shortcut.alt && !fKey) {
    throw new Error("needs Cmd, Ctrl or Alt (or an F key), or typing it would run the file.");
  }
  return shortcut;
};

type KeyEvent = Pick<KeyboardEvent, "metaKey" | "ctrlKey" | "altKey" | "shiftKey" | "key" | "code">;

export const matchesShortcut = (shortcut: Shortcut, event: KeyEvent): boolean => {
  const { cmd, ctrl, alt, shift, key } = shortcut;
  if (event.metaKey !== cmd || event.ctrlKey !== ctrl) return false;
  if (event.altKey !== alt || event.shiftKey !== shift) return false;
  if (event.key.toLowerCase() === key.toLowerCase()) return true;
  // With Option, macOS turns letters and digits into other characters (Alt+R is "®").
  if (alt && /^[a-z]$/.test(key)) return event.code === `Key${key.toUpperCase()}`;
  if (alt && /^[0-9]$/.test(key)) return event.code === `Digit${key}`;
  return false;
};

const DISPLAY_KEYS: Record<string, string> = {
  Enter: "↩",
  Escape: "Esc",
  Tab: "⇥",
  " ": "Space",
  Backspace: "⌫",
  Delete: "⌦",
  ArrowUp: "↑",
  ArrowDown: "↓",
  ArrowLeft: "←",
  ArrowRight: "→",
};

/** Format a config shortcut string (e.g. "opt+r", "Cmd+Shift+P") as compact macOS glyphs ("⌥R", "⇧⌘P"). */
export const formatShortcutDisplay = (text: string): string => {
  const trimmed = text.trim();
  if (!trimmed) return "";
  try {
    const { ctrl, alt, shift, cmd, key } = parseShortcut(trimmed);
    const glyph = DISPLAY_KEYS[key] ?? (key.length === 1 ? key.toUpperCase() : key);
    return `${ctrl ? "⌃" : ""}${alt ? "⌥" : ""}${shift ? "⇧" : ""}${cmd ? "⌘" : ""}${glyph}`;
  } catch {
    return trimmed;
  }
};
