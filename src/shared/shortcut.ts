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
  plus: "+",
  minus: "-",
  comma: ",",
  period: ".",
};

export const parseStroke = (text: string, allowBare: boolean): Shortcut => {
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
  if (!allowBare && !shortcut.cmd && !shortcut.ctrl && !shortcut.alt && !fKey) {
    throw new Error("needs Cmd, Ctrl or Alt (or an F key), or typing it would run the file.");
  }
  return shortcut;
};

/** "Cmd+Enter" and the like; throws an Error saying what's wrong. */
export const parseShortcut = (text: string): Shortcut => parseStroke(text, false);

/** Parse a single shortcut or a two-stroke chord (e.g. "Cmd+K Cmd+C" or "Cmd+K C"). */
export const parseChord = (text: string): Shortcut[] => {
  const tokens = text.trim().split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return [];
  if (tokens.length > 2) throw new Error("chords can have at most two strokes.");
  return tokens.map((token, index) => parseStroke(token, index > 0));
};

const SHIFT_EQUIVALENTS: Record<string, string> = {
  "[": "{",
  "]": "}",
  "=": "+",
  "-": "_",
  ",": "<",
  ".": ">",
  ";": ":",
  "'": '"',
  "/": "?",
  "\\": "|",
  "`": "~",
};

type KeyEvent = Pick<KeyboardEvent, "metaKey" | "ctrlKey" | "altKey" | "shiftKey" | "key" | "code">;

export const matchesShortcut = (shortcut: Shortcut, event: KeyEvent): boolean => {
  const { cmd, ctrl, alt, shift, key } = shortcut;
  if (event.metaKey !== cmd || event.ctrlKey !== ctrl) return false;
  if (event.altKey !== alt) return false;
  if (event.shiftKey !== shift) {
    // Allow Shift+= ("+") when binding is Cmd+= without Shift (common on US/ISO layouts).
    if (key === "=" && !shift && event.shiftKey && event.key === "+") return true;
    return false;
  }
  if (event.key.toLowerCase() === key.toLowerCase()) return true;
  if (shift && SHIFT_EQUIVALENTS[key] && event.key === SHIFT_EQUIVALENTS[key]) return true;
  // With Option, macOS turns letters and digits into other characters (Alt+R is "®").
  if (alt && key === "-") return event.code === "Minus" || event.key === "–";
  if (alt && /^[a-z]$/.test(key)) return event.code === `Key${key.toUpperCase()}`;
  if (alt && /^[0-9]$/.test(key)) return event.code === `Digit${key}`;
  return false;
};

/** Safely test an event against a configured single-stroke keybinding string ("" = disabled). */
export const matchesKeybinding = (binding: string, event: KeyEvent): boolean => {
  const trimmed = binding.trim();
  if (!trimmed || /\s/.test(trimmed)) return false;
  try {
    return matchesShortcut(parseShortcut(trimmed), event);
  } catch {
    return false;
  }
};

const CM_KEY_NAMES: Record<string, string> = {
  " ": "Space",
};

const strokeToCodeMirror = ({ cmd, ctrl, alt, shift, key }: Shortcut): string => {
  const parts: string[] = [];
  if (ctrl) parts.push("Ctrl");
  if (alt) parts.push("Alt");
  if (shift) parts.push("Shift");
  if (cmd) parts.push("Mod");
  parts.push(CM_KEY_NAMES[key] ?? key);
  return parts.join("-");
};

/** Convert a keybinding string (single or chord) into CodeMirror's keymap format (e.g. "Mod-k Mod-c"). */
export const toCodeMirrorKey = (text: string): string | undefined => {
  const trimmed = text.trim();
  if (!trimmed) return undefined;
  try {
    const strokes = parseChord(trimmed);
    if (!strokes.length) return undefined;
    return strokes.map(strokeToCodeMirror).join(" ");
  } catch {
    return undefined;
  }
};

/**
 * Convert a keybinding string into an Electrobun macOS menu accelerator when it
 * is a simple Cmd-based single-stroke shortcut (e.g. `"Cmd+,"` or `"Cmd+Shift+p"`).
 * Electrobun's `parseAccelerator` only defaults to Command when no modifiers are
 * given, so `Cmd+` must be included explicitly whenever Shift is present.
 */
export const toMenuAccelerator = (text: string): string | undefined => {
  const trimmed = text.trim();
  if (!trimmed || /\s/.test(trimmed)) return undefined;
  try {
    const { cmd, ctrl, alt, shift, key } = parseShortcut(trimmed);
    if (!cmd || ctrl || alt) return undefined;
    if (key.length !== 1) return undefined;
    const keyToken = key === "+" ? "plus" : key;
    return shift ? `Cmd+Shift+${keyToken}` : `Cmd+${keyToken}`;
  } catch {
    return undefined;
  }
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

const formatStroke = ({ ctrl, alt, shift, cmd, key }: Shortcut): string => {
  const glyph = DISPLAY_KEYS[key] ?? (key.length === 1 ? key.toUpperCase() : key);
  return `${ctrl ? "⌃" : ""}${alt ? "⌥" : ""}${shift ? "⇧" : ""}${cmd ? "⌘" : ""}${glyph}`;
};

/** Format a shortcut or chord string (e.g. "opt+r", "Cmd+K Cmd+C") as compact macOS glyphs ("⌥R", "⌘K ⌘C"). */
export const formatShortcutDisplay = (text: string): string => {
  const trimmed = text.trim();
  if (!trimmed) return "";
  try {
    const strokes = parseChord(trimmed);
    return strokes.map(formatStroke).join(" ");
  } catch {
    return trimmed;
  }
};
