import defaults from "./default-keybindings.json";
import { isPlainObject } from "./objects";
import { parseChord, parseShortcut, toCodeMirrorKey } from "./shortcut";

export const KEYBINDINGS_SCHEMA_URL =
  "https://raw.githubusercontent.com/panukettu/panqe/main/schemas/keybindings.schema.json";

const { $schema: _, ...defaultMap } = defaults;

export type Keybindings = typeof defaultMap;
export type KeybindingId = keyof Keybindings;

export const DEFAULT_KEYBINDINGS: Keybindings = { ...defaultMap };
export const KEYBINDING_IDS = Object.keys(DEFAULT_KEYBINDINGS) as KeybindingId[];

/** Actions that support two-stroke chords (all CodeMirror-handled `edit.*` commands). */
const CHORD_ALLOWED = new Set<KeybindingId>(KEYBINDING_IDS.filter((id) => id.startsWith("edit.")));

/** Actions registered inside CodeMirror's keymap (must not collide a single shortcut with a chord prefix). */
const CODEMIRROR_IDS: readonly KeybindingId[] = [
  "file.save",
  ...KEYBINDING_IDS.filter((id) => id.startsWith("edit.")),
];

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

  // CodeMirror throws if any key is registered both as a single-stroke shortcut and as a chord prefix.
  const singleStrokes = new Map<string, KeybindingId>();
  const chordPrefixes = new Map<string, KeybindingId>();
  for (const id of CODEMIRROR_IDS) {
    const cmKey = toCodeMirrorKey(result[id]);
    if (!cmKey) continue;
    const strokes = cmKey.split(" ");
    if (strokes.length === 1) {
      const existingChord = chordPrefixes.get(strokes[0]!);
      if (existingChord) {
        throw new Error(
          `${id} ("${result[id]}") conflicts with chord prefix of ${existingChord} ("${result[existingChord]}").`,
        );
      }
      singleStrokes.set(strokes[0]!, id);
    } else if (strokes.length > 1) {
      const prefix = strokes[0]!;
      const existingSingle = singleStrokes.get(prefix);
      if (existingSingle) {
        throw new Error(
          `${id} ("${result[id]}") uses chord prefix already bound to ${existingSingle} ("${result[existingSingle]}").`,
        );
      }
      chordPrefixes.set(prefix, id);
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

/** Seeded keybindings.json content with $schema and all active bindings (unbound optional actions remain available via autocomplete). */
export const seedKeybindings = (keybindings: Keybindings = DEFAULT_KEYBINDINGS): string => {
  const active: Record<string, string> = { $schema: KEYBINDINGS_SCHEMA_URL };
  for (const id of KEYBINDING_IDS) {
    const value = keybindings[id];
    if (value !== "" || DEFAULT_KEYBINDINGS[id] !== "") {
      active[id] = value;
    }
  }
  return `${JSON.stringify(active, null, 2)}\n`;
};
