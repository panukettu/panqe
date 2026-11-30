import defaults from "./default-keybindings.json";
import { isPlainObject } from "./objects";
import { parseChord, parseShortcut } from "./shortcut";

export const KEYBINDINGS_SCHEMA_URL =
  "https://raw.githubusercontent.com/panukettu/panqe/main/schemas/keybindings.schema.json";

const { $schema: _, ...defaultMap } = defaults;

export type Keybindings = typeof defaultMap;
export type KeybindingId = keyof Keybindings;

export const DEFAULT_KEYBINDINGS: Keybindings = { ...defaultMap };
export const KEYBINDING_IDS = Object.keys(DEFAULT_KEYBINDINGS) as KeybindingId[];

/** Actions that support two-stroke chords (handled in CodeMirror). */
const CHORD_ALLOWED = new Set<KeybindingId>([
  "edit.toggleComment",
  "edit.wrapCodeBlock",
  "edit.nextPlaceholder",
  "edit.prevPlaceholder",
  "edit.jumpForward",
  "edit.jumpBackward",
  "edit.sortLines",
]);

const KNOWN_IDS = new Set<string>(KEYBINDING_IDS);

const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** Validate a single keybinding value ("" disables the shortcut). */
const validateBinding = (id: KeybindingId, raw: unknown): string => {
  if (typeof raw !== "string") throw new Error(`${id} must be a string.`);
  const trimmed = raw.trim();
  if (!trimmed) return "";
  try {
    if (CHORD_ALLOWED.has(id)) {
      parseChord(trimmed);
    } else {
      if (/\s/.test(trimmed)) throw new Error("must be a single keystroke, not a chord.");
      parseShortcut(trimmed);
    }
  } catch (error) {
    throw new Error(`${id}: ${message(error)}`);
  }
  return trimmed;
};

/**
 * Parse keybindings.json merged over DEFAULT_KEYBINDINGS.
 * Optional `legacyFallback` applies deprecated `settings.json` keys
 * (`runShortcut` -> `run.code`, `toggleShortcut` -> `window.toggle`) only
 * when `keybindings.json` doesn't explicitly set them.
 */
export const parseKeybindings = (
  text: string,
  legacyFallback?: { runShortcut?: string; toggleShortcut?: string },
): Keybindings => {
  let parsed: unknown = {};
  if (text.trim()) {
    try {
      parsed = JSON.parse(text);
    } catch (error) {
      throw new Error(`not valid JSON (${message(error)})`);
    }
  }
  if (!isPlainObject(parsed)) throw new Error("must be a JSON object.");

  for (const key of Object.keys(parsed)) {
    if (key === "$schema") continue;
    if (!KNOWN_IDS.has(key)) {
      throw new Error(`"${key}" isn't a known keybinding.`);
    }
  }

  const result: Keybindings = { ...DEFAULT_KEYBINDINGS };

  if (legacyFallback?.runShortcut !== undefined && !("run.code" in parsed)) {
    result["run.code"] = validateBinding("run.code", legacyFallback.runShortcut);
  }
  if (legacyFallback?.toggleShortcut !== undefined && !("window.toggle" in parsed)) {
    result["window.toggle"] = validateBinding("window.toggle", legacyFallback.toggleShortcut);
  }

  for (const id of KEYBINDING_IDS) {
    if (id in parsed) {
      result[id] = validateBinding(id, parsed[id]);
    }
  }

  return result;
};

export type KeybindingsState = { keybindings: Keybindings; error?: string };

/** Parse keybindings.json text, keeping `previous` plus an error message when invalid. */
export const applyKeybindingsText = (
  text: string,
  previous: Keybindings,
  legacyFallback?: { runShortcut?: string; toggleShortcut?: string },
): KeybindingsState => {
  try {
    return { keybindings: parseKeybindings(text, legacyFallback) };
  } catch (error) {
    return { keybindings: previous, error: `keybindings.json: ${message(error)}` };
  }
};

/** Seeded keybindings.json content with $schema and all active bindings. */
export const seedKeybindings = (keybindings: Keybindings = DEFAULT_KEYBINDINGS): string =>
  `${JSON.stringify({ $schema: KEYBINDINGS_SCHEMA_URL, ...keybindings }, null, 2)}\n`;
