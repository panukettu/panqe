import { existsSync } from "node:fs";
import { mkdir, readdir, rename, stat } from "node:fs/promises";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { isValidFilename } from "../shared/cloud";
import defaults from "../shared/default-settings.json";
import {
  applyKeybindingsText,
  DEFAULT_KEYBINDINGS,
  KEYBINDINGS_SCHEMA_URL,
  parseKeybindings,
  seedKeybindings,
  type Keybindings,
  type KeybindingsState,
} from "../shared/keybindings";
import { isPlainObject, mergeDeep, type PlainObject } from "../shared/objects";
import { parseShortcut } from "../shared/shortcut";
import { THEME_IDS } from "../shared/themes";
import type {
  CloudLocation,
  EditorOptions,
  CloudProvider,
  Doc,
  FileLocation,
  Settings,
  SettingsState,
  ThemeId,
} from "../shared/types";

export {
  applyKeybindingsText,
  DEFAULT_KEYBINDINGS,
  KEYBINDINGS_SCHEMA_URL,
  parseKeybindings,
  seedKeybindings,
};

export const SETTINGS_SCHEMA_URL =
  "https://raw.githubusercontent.com/panukettu/panqe/main/schemas/settings.schema.json";

const { $schema: _, ...defaultValues } = defaults;
export const DEFAULT_SETTINGS = defaultValues as Settings;

export const expandHome = (path: string, home: string): string =>
  path === "~" ? home : path.startsWith("~/") ? join(home, path.slice(2)) : path;

const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

/**
 * Where settings.json is, decided once at launch:
 * 1. `$PANQE_HOME/settings.json` when PANQE_HOME is set (created there when missing;
 *    `~` and relative paths are taken from the home folder).
 * 2. `$XDG_CONFIG_HOME/panqe/settings.json`, `~/.config/panqe/settings.json` when
 *    XDG_CONFIG_HOME is unset, if that file exists. Apps opened from Finder or the
 *    Dock don't get shell variables, so this is the one that works without a terminal.
 * 3. The app's data folder (`~/Library/Application Support/dev.pk.panqe/<channel>/`).
 */
export const settingsPath = (
  env: Record<string, string | undefined>,
  home: string,
  userData: string,
  exists: (path: string) => boolean = existsSync,
): string => {
  const panqeHome = env["PANQE_HOME"]?.trim();
  if (panqeHome) return join(resolve(home, expandHome(panqeHome, home)), "settings.json");
  const xdg = env["XDG_CONFIG_HOME"]?.trim();
  const config = join(
    xdg && isAbsolute(xdg) ? xdg : join(home, ".config"),
    "panqe",
    "settings.json",
  );
  return exists(config) ? config : join(userData, "settings.json");
};

/** `keybindings.json` always lives alongside `settings.json`. */
export const keybindingsPath = (settingsFile: string): string =>
  join(dirname(settingsFile), "keybindings.json");

/** `value` trimmed; throws when it is missing or blank. */
const required = (value: string | undefined, name: string): string => {
  const trimmed = value?.trim();
  if (!trimmed) throw new Error(`${name} is required.`);
  return trimmed;
};

export const plainFilename = (value: string | undefined, name: string): string => {
  const filename = required(value, name);
  if (!isValidFilename(filename)) {
    throw new Error(`${name} must be a plain file name, not a path.`);
  }
  return filename;
};

const validateLocal = (input: FileLocation, home: string): FileLocation => {
  const workingDirectory = required(input.workingDirectory, "local.workingDirectory");
  if (!isAbsolute(expandHome(workingDirectory, home))) {
    throw new Error("local.workingDirectory must be an absolute path or start with ~/.");
  }
  return {
    workingDirectory,
    defaultFilename: plainFilename(input.defaultFilename, "local.defaultFilename"),
  };
};

const CLOUD_PROVIDERS = ["gdrive", "r2"] as const satisfies readonly CloudProvider[];

const validateCloud = (input: CloudLocation): CloudLocation => {
  if (!CLOUD_PROVIDERS.includes(input.provider)) {
    throw new Error(`cloud.provider must be one of: ${CLOUD_PROVIDERS.join(", ")}.`);
  }
  const workingDirectory = required(input.workingDirectory, "cloud.workingDirectory");
  const folders = workingDirectory.replace(/^\/+|\/+$/g, "").split("/");
  if (folders.some((folder) => !folder.trim() || folder === "." || folder === "..")) {
    throw new Error(
      'cloud.workingDirectory must be a folder path such as "panqe" or "notes/panqe".',
    );
  }
  return {
    workingDirectory,
    defaultFilename: plainFilename(input.defaultFilename, "cloud.defaultFilename"),
    provider: input.provider,
  };
};

/** The editor numbers in range; throws an Error naming the first that isn't. */
const validateEditor = (editor: EditorOptions) => {
  const { fontSize, fontWeight, lineHeight, tabSize, padding } = editor;
  const atLeast = (value: number, min: number, name: string) => {
    if (!Number.isFinite(value) || value < min)
      throw new Error(`editor.${name} must be ${min} or more.`);
  };
  atLeast(fontSize, 1, "fontSize");
  // Pixels, not a multiple of fontSize: 1.5 would be a line 1.5 px tall.
  atLeast(lineHeight, 8, "lineHeight");
  atLeast(editor.cursorWidth, 1, "cursorWidth");
  atLeast(editor.cursorBlinkRate, 0, "cursorBlinkRate");
  atLeast(editor.scrollbarSize, 0, "scrollbarSize");
  atLeast(padding.top, 0, "padding.top");
  atLeast(padding.bottom, 0, "padding.bottom");
  if (!Number.isFinite(editor.letterSpacing))
    throw new Error("editor.letterSpacing must be a number.");
  if (!["line", "underline", "block"].includes(editor.cursorStyle)) {
    throw new Error('editor.cursorStyle must be "line", "underline" or "block".');
  }
  if (!["full", "directional", "auto"].includes(editor.jumpMode)) {
    throw new Error('editor.jumpMode must be "full", "directional" or "auto".');
  }
  // It goes into the editor's CSS as is.
  if (!editor.fontFamily.trim() || /[{};]/.test(editor.fontFamily)) {
    throw new Error('editor.fontFamily must be a CSS font list, e.g. "Erisevka, monospace".');
  }
  if (
    fontWeight !== undefined &&
    (!Number.isInteger(fontWeight) || fontWeight < 1 || fontWeight > 1000)
  ) {
    throw new Error("editor.fontWeight must be a whole number from 1 to 1000.");
  }
  if (!Number.isInteger(tabSize) || tabSize < 1 || tabSize > 16) {
    throw new Error("editor.tabSize must be a whole number from 1 to 16.");
  }
};

/** Trim and check the app keys; throws an Error whose message is shown under the editor. */
export const validateSettings = (input: Settings, home: string): Settings => {
  const local = validateLocal(input.local, home);
  const cloud = input.cloud && validateCloud(input.cloud);
  const { autoSave, autoSaveDelay, theme, fullFrameRate, alwaysOnTop, allWorkspaces, editor } =
    input;
  const { runOnSave } = input;
  if (runOnSave !== undefined && typeof runOnSave !== "boolean" && runOnSave !== "outputOpen") {
    throw new Error('runOnSave must be true, false or "outputOpen".');
  }
  const runShortcut = input.runShortcut.trim();
  try {
    parseShortcut(runShortcut);
  } catch (error) {
    throw new Error(`runShortcut: ${message(error)}`);
  }
  const toggleShortcut = input.toggleShortcut.trim();
  try {
    if (toggleShortcut) parseShortcut(toggleShortcut);
  } catch (error) {
    throw new Error(`toggleShortcut: ${message(error)}`);
  }
  validateEditor(editor);
  if (!Number.isFinite(autoSaveDelay) || autoSaveDelay < 0) {
    throw new Error("autoSaveDelay must be 0 or more milliseconds.");
  }
  if (!THEME_IDS.includes(theme)) throw new Error(`theme must be one of: ${THEME_IDS.join(", ")}.`);
  return {
    local,
    ...(cloud && { cloud }),
    autoSave,
    autoSaveDelay,
    theme,
    runShortcut,
    toggleShortcut,
    ...(runOnSave !== undefined && { runOnSave }),
    fullFrameRate,
    ...(alwaysOnTop !== undefined && { alwaysOnTop }),
    ...(allWorkspaces !== undefined && { allWorkspaces }),
    editor,
  };
};

type Shape = { [key: string]: "string" | "number" | "boolean" | "object" | Shape };

/** settings.json's "editor" keys: no others are allowed. */
const EDITOR_SHAPE: Shape = {
  fontFamily: "string",
  fontSize: "number",
  fontWeight: "number",
  lineHeight: "number",
  letterSpacing: "number",
  fontLigatures: "boolean",
  lineNumbers: "boolean",
  wordWrap: "boolean",
  tabSize: "number",
  insertSpaces: "boolean",
  padding: { top: "number", bottom: "number" },
  highlightActiveLine: "boolean",
  cursorStyle: "string",
  cursorWidth: "number",
  cursorBlinkRate: "number",
  smoothCaret: "boolean",
  scrollPastEnd: "boolean",
  closeBrackets: "boolean",
  autocomplete: "boolean",
  jumpMode: "string",
  scrollbarSize: "number",
};

const LOCATION_SHAPE: Shape = { workingDirectory: "string", defaultFilename: "string" };

/** JSON type of each key settings.json may set, checked before merging over the defaults. */
const SETTINGS_SHAPE: Shape = {
  local: LOCATION_SHAPE,
  cloud: { ...LOCATION_SHAPE, provider: "string" },
  autoSave: "boolean",
  autoSaveDelay: "number",
  theme: "string",
  runShortcut: "string",
  toggleShortcut: "string",
  fullFrameRate: "boolean",
  alwaysOnTop: "boolean",
  allWorkspaces: "boolean",
  editor: EDITOR_SHAPE,
};

/** Shapes whose objects may only have the keys listed. */
const CLOSED = new Set<Shape>([EDITOR_SHAPE, EDITOR_SHAPE["padding"] as Shape]);

/** Throws on the first key of `saved` that isn't the JSON type `shape` gives it. */
const checkTypes = (saved: PlainObject, shape: Shape, prefix = ""): void => {
  if (CLOSED.has(shape)) {
    const unknown = Object.keys(saved).find((key) => !(key in shape));
    if (unknown !== undefined) {
      throw new Error(
        `${prefix}${unknown} isn't a setting here: use ${Object.keys(shape).join(", ")}.`,
      );
    }
  }
  for (const [key, type] of Object.entries(shape)) {
    const value = saved[key];
    const name = prefix + key;
    if (value === undefined) continue;
    if (type === "object" || typeof type === "object") {
      if (!isPlainObject(value)) throw new Error(`${name} must be an object.`);
      if (typeof type === "object") checkTypes(value, type, `${name}.`);
    } else if (typeof value !== type) {
      throw new Error(`${name} must be a ${type}.`);
    }
  }
};

/**
 * settings.json from before `local` set workingDirectory and defaultFilename
 * at the top level: read them as `local`'s, which wins where both are set.
 */
const liftLegacyLocal = (saved: PlainObject): PlainObject => {
  const { workingDirectory, defaultFilename, ...rest } = saved;
  if (workingDirectory === undefined && defaultFilename === undefined) return saved;
  return { ...rest, local: mergeDeep({ workingDirectory, defaultFilename }, rest["local"]) };
};

/** settings.json text merged over the defaults; throws an Error saying what is wrong. */
export const parseSettings = (text: string, home: string): Settings => {
  let parsed: unknown = {};
  if (text.trim()) {
    try {
      parsed = JSON.parse(text);
    } catch (error) {
      throw new Error(`not valid JSON (${message(error)})`);
    }
  }
  if (!isPlainObject(parsed)) throw new Error("must be a JSON object.");
  const saved = liftLegacyLocal(parsed);
  checkTypes(saved, SETTINGS_SHAPE);
  return validateSettings(mergeDeep(DEFAULT_SETTINGS, saved), home);
};

/** The settings `text` gives, or `previous` plus the reason when it can't be used. */
export const applySettingsText = (
  text: string,
  previous: Settings,
  home: string,
): SettingsState => {
  try {
    return { settings: parseSettings(text, home) };
  } catch (error) {
    return { settings: previous, error: `settings.json: ${message(error)}` };
  }
};

/** Settings at launch: a missing file gives the defaults, a broken one the defaults plus why. */
export const readSettings = async (file: string, home: string): Promise<SettingsState> => {
  const saved = Bun.file(file);
  if (!(await saved.exists())) return { settings: DEFAULT_SETTINGS };
  return applySettingsText(await saved.text(), DEFAULT_SETTINGS, home);
};

/** settings.json as first created: the app keys, and an empty editor section to fill in. */
export const seedSettings = (settings: Settings): string => {
  const { local, autoSave, autoSaveDelay, theme, runShortcut, toggleShortcut, fullFrameRate } =
    settings;
  const seed = {
    $schema: SETTINGS_SCHEMA_URL,
    local,
    autoSave,
    autoSaveDelay,
    theme,
    runShortcut,
    toggleShortcut,
    fullFrameRate,
    editor: {},
  };
  return `${JSON.stringify(seed, null, 2)}\n`;
};

/** Create settings.json when missing, then read it. */
export const openSettingsFile = async (file: string, settings: Settings): Promise<Doc> => {
  const saved = Bun.file(file);
  if (await saved.exists()) return { kind: "settings", path: file, content: await saved.text() };
  // Return what was written: this BunFile read back as empty after the write.
  const content = seedSettings(settings);
  await mkdir(dirname(file), { recursive: true });
  await Bun.write(file, content);
  return { kind: "settings", path: file, content };
};

/** Deprecated settings.json shortcut keys carried forward when non-default. */
export const legacyShortcutFallback = (settings: Settings) => ({
  ...(settings.runShortcut !== DEFAULT_SETTINGS.runShortcut && {
    runShortcut: settings.runShortcut,
  }),
  ...(settings.toggleShortcut !== DEFAULT_SETTINGS.toggleShortcut && {
    toggleShortcut: settings.toggleShortcut,
  }),
});

/** Keybindings at launch: missing gives defaults (+ legacy settings fallback), broken gives defaults plus why. */
export const readKeybindings = async (
  file: string,
  settings?: Settings,
): Promise<KeybindingsState> => {
  const fallback = settings ? legacyShortcutFallback(settings) : undefined;
  const saved = Bun.file(file);
  if (!(await saved.exists())) {
    return applyKeybindingsText("", DEFAULT_KEYBINDINGS, fallback);
  }
  return applyKeybindingsText(await saved.text(), DEFAULT_KEYBINDINGS, fallback);
};

/** Create keybindings.json next to settings.json when missing, then read it. */
export const openKeybindingsFile = async (file: string, keybindings: Keybindings): Promise<Doc> => {
  const saved = Bun.file(file);
  if (await saved.exists()) {
    return { kind: "keybindings", path: file, content: await saved.text() };
  }
  const content = seedKeybindings(keybindings);
  await mkdir(dirname(file), { recursive: true });
  await Bun.write(file, content);
  return { kind: "keybindings", path: file, content };
};

/** Persist a new `theme` value into settings.json and return the applied SettingsState. */
export const updateThemeSetting = async (
  file: string,
  previous: Settings,
  theme: ThemeId,
  home: string,
): Promise<SettingsState & { settingsContent?: string }> => {
  if (!THEME_IDS.includes(theme)) {
    throw new Error(`theme must be one of: ${THEME_IDS.join(", ")}.`);
  }
  const doc = await openSettingsFile(file, previous);
  let parsed: unknown = {};
  if (doc.content.trim()) {
    try {
      parsed = JSON.parse(doc.content);
    } catch (error) {
      throw new Error(`settings.json: not valid JSON (${message(error)})`);
    }
  }
  if (!isPlainObject(parsed)) throw new Error("settings.json: must be a JSON object.");
  const updated = { ...parsed, theme };
  const content = `${JSON.stringify(updated, null, 2)}\n`;
  const next = applySettingsText(content, previous, home);
  if (next.error) throw new Error(next.error);
  await mkdir(dirname(file), { recursive: true });
  await Bun.write(file, content);
  return { ...next, settingsContent: content };
};

/** Where these settings put the local scratch file (or a specific file in its folder). */
export const scratchPath = (settings: Settings, home: string, filename?: string): string =>
  join(
    expandHome(settings.local.workingDirectory, home),
    filename ? plainFilename(filename, "filename") : settings.local.defaultFilename,
  );

/** Non-hidden regular files in `workingDirectory`, sorted most recently modified first. */
export const listLocalFiles = async (workingDirectory: string, home: string): Promise<string[]> => {
  const dir = expandHome(workingDirectory, home);
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch {
    return [];
  }
  const files: { name: string; mtimeMs: number }[] = [];
  for (const entry of entries) {
    if (entry.name.startsWith(".") || (!entry.isFile() && !entry.isSymbolicLink())) continue;
    try {
      const info = await stat(join(dir, entry.name));
      if (info.isFile()) files.push({ name: entry.name, mtimeMs: info.mtimeMs });
    } catch {
      // Ignore broken symlinks or files removed during listing.
    }
  }
  files.sort((a, b) => b.mtimeMs - a.mtimeMs || a.name.localeCompare(b.name));
  return files.map((f) => f.name);
};

/** Create the local scratch file (and its folder) when missing, then read it. */
export const openDoc = async (path: string): Promise<Doc> => {
  await mkdir(dirname(path), { recursive: true });
  const file = Bun.file(path);
  if (!(await file.exists())) await Bun.write(path, "");
  return { kind: "local", path, content: await file.text() };
};

/** Rename a local scratch file in place without overwriting an existing different file. */
export const renameLocalFile = async (oldPath: string, newFilename: string): Promise<Doc> => {
  const cleanName = plainFilename(newFilename, "filename");
  const newPath = join(dirname(oldPath), cleanName);
  if (newPath === oldPath) {
    return { kind: "local", path: oldPath, content: await Bun.file(oldPath).text() };
  }
  if (await Bun.file(newPath).exists()) {
    throw new Error(`"${cleanName}" already exists in this folder.`);
  }
  await rename(oldPath, newPath);
  return { kind: "local", path: newPath, content: await Bun.file(newPath).text() };
};
