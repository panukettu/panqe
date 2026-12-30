import { initialContent } from "../shared/sketch-format";
import { existsSync } from "node:fs";
import { lstat, mkdir, readdir, rename, rm, stat, writeFile } from "node:fs/promises";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import { APP_ICONS } from "../shared/app-icons";
import { isListedLocalFile, isValidFilename } from "../shared/cloud";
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
import { FORMATTER_LANGUAGES } from "../shared/languages";
import { isPlainObject, mergeDeep, type PlainObject } from "../shared/objects";
import { THEME_IDS } from "../shared/themes";
import {
  addSubtaskInMarkdown,
  addTaskCheckboxInMarkdown,
  isValidRelativePath,
  isValidTaskSegment,
  parseTaskSubtasks,
  parseTaskChecklist,
  parseTaskTree,
  removeTaskCheckboxInMarkdown,
  renameTaskCheckboxInMarkdown,
  taskFileRelPath,
  taskListMainRelPath,
  TASKS_DIR,
  taskMainRelPath,
  toggleSubtaskLineInMarkdown,
  toggleTaskCheckboxInMarkdown,
  type TaskList,
  type Subtask,
} from "../shared/tasks";
import type {
  AppearanceChange,
  CloudLocation,
  DirEntry,
  EditorOptions,
  CloudProvider,
  Doc,
  FileLocation,
  FormatterRule,
  FormatterSettings,
  Settings,
  SettingsState,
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

const atLeast = (value: number, min: number, name: string) => {
  if (!Number.isFinite(value) || value < min) throw new Error(`${name} must be ${min} or more.`);
};

const validateFontFamily = (family: string, name: string) => {
  if (!family.trim() || /[{};]/.test(family)) {
    throw new Error(`${name} must be a CSS font list, e.g. "Erisevka, monospace".`);
  }
};

const validateWeight = (weight: number, name: string) => {
  if (!Number.isInteger(weight) || weight < 1 || weight > 1000)
    throw new Error(`${name} must be a whole number from 1 to 1000.`);
};

const validateText = (text: Partial<EditorOptions>, prefix: string) => {
  if (text.fontFamily !== undefined) validateFontFamily(text.fontFamily, prefix + "fontFamily");
  if (text.fontWeight !== undefined) validateWeight(text.fontWeight, prefix + "fontWeight");
  if (text.fontSize !== undefined) atLeast(text.fontSize, 1, prefix + "fontSize");
  if (text.lineHeight !== undefined) atLeast(text.lineHeight, 8, prefix + "lineHeight");
  if (text.letterSpacing !== undefined && !Number.isFinite(text.letterSpacing))
    throw new Error(`${prefix}letterSpacing must be a number.`);
};

const validatePreview = (preview: Settings["markdownPreview"]) => {
  validateText(preview, "markdownPreview.");
  for (const key of ["headingFontFamily", "codeFontFamily"] as const) {
    if (preview[key] !== undefined) validateFontFamily(preview[key], "markdownPreview." + key);
  }
  validateWeight(preview.headingFontWeight, "markdownPreview.headingFontWeight");
  atLeast(preview.headingScale, 0.1, "markdownPreview.headingScale");
  atLeast(preview.headingLineHeight, 1, "markdownPreview.headingLineHeight");
  for (const [key, value] of Object.entries(preview.padding))
    atLeast(value, 0, "markdownPreview.padding." + key);
};

const validateEditor = (editor: EditorOptions) => {
  const { tabSize, padding } = editor;
  validateText(editor, "editor.");
  atLeast(editor.cursorWidth, 1, "editor.cursorWidth");
  atLeast(editor.cursorBlinkRate, 0, "editor.cursorBlinkRate");
  atLeast(editor.scrollbarSize, 0, "editor.scrollbarSize");
  atLeast(padding.top, 0, "editor.padding.top");
  atLeast(padding.bottom, 0, "editor.padding.bottom");
  if (!["line", "underline", "block"].includes(editor.cursorStyle)) {
    throw new Error('editor.cursorStyle must be "line", "underline" or "block".');
  }
  if (!["full", "directional", "auto"].includes(editor.jumpMode)) {
    throw new Error('editor.jumpMode must be "full", "directional" or "auto".');
  }
  if (!["auto", "antialiased"].includes(editor.fontSmoothing)) {
    throw new Error('editor.fontSmoothing must be "auto" or "antialiased".');
  }
  if (!Number.isInteger(tabSize) || tabSize < 1 || tabSize > 16) {
    throw new Error("editor.tabSize must be a whole number from 1 to 16.");
  }
};

const FORMATTER_ENUMS = {
  quoteProps: ["as-needed", "consistent", "preserve"],
  trailingComma: ["all", "es5", "none"],
  arrowParens: ["always", "avoid"],
  objectWrap: ["preserve", "collapse"],
  htmlWhitespaceSensitivity: ["css", "strict", "ignore"],
  proseWrap: ["preserve", "always", "never"],
  embeddedLanguageFormatting: ["auto", "off"],
  endOfLine: ["lf", "crlf", "cr", "auto"],
  flavor: ["prettier", "oxfmt"],
} as const;

const validateFormatterRule = (rule: FormatterRule, prefix: string) => {
  if (
    rule.printWidth !== undefined &&
    (!Number.isInteger(rule.printWidth) || rule.printWidth < 1)
  ) {
    throw new Error(`${prefix}printWidth must be a whole number of 1 or more.`);
  }
  if (
    rule.tabWidth !== undefined &&
    (!Number.isInteger(rule.tabWidth) || rule.tabWidth < 1 || rule.tabWidth > 16)
  ) {
    throw new Error(`${prefix}tabWidth must be a whole number from 1 to 16.`);
  }
  for (const [key, allowed] of Object.entries(FORMATTER_ENUMS)) {
    const value = rule[key as keyof typeof FORMATTER_ENUMS];
    if (value !== undefined && !(allowed as readonly string[]).includes(value)) {
      throw new Error(`${prefix}${key} must be one of: ${allowed.join(", ")}.`);
    }
  }
};

const validateFormatter = (formatter: FormatterSettings) => {
  validateFormatterRule(formatter, "formatter.");
  for (const lang of FORMATTER_LANGUAGES) {
    const langRule = formatter[lang];
    if (langRule !== undefined) validateFormatterRule(langRule, `formatter.${lang}.`);
  }
};

/** Trim and check the app keys; throws an Error whose message is shown under the editor. */
export const validateSettings = (input: Settings, home: string): Settings => {
  const local = validateLocal(input.local, home);
  const cloud = input.cloud && validateCloud(input.cloud);
  const {
    autoSave,
    autoSaveDelay,
    theme,
    appIcon,
    uiFontSize,
    fullFrameRate,
    autoUpdate,
    alwaysOnTop,
    allWorkspaces,
    editor,
    markdownPreview,
    formatter,
  } = input;
  const { runOnSave } = input;
  if (runOnSave !== undefined && typeof runOnSave !== "boolean" && runOnSave !== "outputOpen") {
    throw new Error('runOnSave must be true, false or "outputOpen".');
  }
  validateEditor(editor);
  validatePreview(markdownPreview);
  validateFormatter(formatter);
  if (!Number.isFinite(autoSaveDelay) || autoSaveDelay < 0) {
    throw new Error("autoSaveDelay must be 0 or more milliseconds.");
  }
  if (!THEME_IDS.includes(theme)) throw new Error(`theme must be one of: ${THEME_IDS.join(", ")}.`);
  if (!APP_ICONS.some(({ id }) => id === appIcon)) {
    throw new Error("appIcon must be primary, secondary or tertiary.");
  }
  if (!Number.isFinite(uiFontSize) || uiFontSize < 8 || uiFontSize > 32) {
    throw new Error("uiFontSize must be between 8 and 32 pixels.");
  }
  return {
    local,
    ...(cloud && { cloud }),
    autoSave,
    autoSaveDelay,
    theme,
    appIcon,
    uiFontSize,
    ...(runOnSave !== undefined && { runOnSave }),
    fullFrameRate,
    autoUpdate,
    ...(alwaysOnTop !== undefined && { alwaysOnTop }),
    ...(allWorkspaces !== undefined && { allWorkspaces }),
    editor,
    markdownPreview,
    formatter,
  };
};

type Shape = { [key: string]: "string" | "number" | "boolean" | "object" | Shape };

/** settings.json's "formatter" option keys (shared or per-language). */
const FORMATTER_RULE_SHAPE: Shape = {
  printWidth: "number",
  tabWidth: "number",
  useTabs: "boolean",
  semi: "boolean",
  singleQuote: "boolean",
  jsxSingleQuote: "boolean",
  quoteProps: "string",
  trailingComma: "string",
  bracketSpacing: "boolean",
  bracketSameLine: "boolean",
  arrowParens: "string",
  objectWrap: "string",
  singleAttributePerLine: "boolean",
  htmlWhitespaceSensitivity: "string",
  proseWrap: "string",
  embeddedLanguageFormatting: "string",
  endOfLine: "string",
  insertFinalNewline: "boolean",
  sortImports: "boolean",
  sortTailwindcss: "boolean",
  sortPackageJson: "boolean",
  jsdoc: "boolean",
  flavor: "string",
};

const FORMATTER_SHAPE: Shape = {
  ...FORMATTER_RULE_SHAPE,
  ...Object.fromEntries(FORMATTER_LANGUAGES.map((lang) => [lang, FORMATTER_RULE_SHAPE])),
};

const TEXT_SHAPE: Shape = {
  fontFamily: "string",
  fontSize: "number",
  fontWeight: "number",
  lineHeight: "number",
  letterSpacing: "number",
};

const PREVIEW_SHAPE: Shape = {
  ...TEXT_SHAPE,
  headingFontFamily: "string",
  headingFontWeight: "number",
  headingScale: "number",
  headingLineHeight: "number",
  codeFontFamily: "string",
  padding: { top: "number", horizontal: "number", bottom: "number" },
};

const EDITOR_SHAPE: Shape = {
  ...TEXT_SHAPE,
  fontLigatures: "boolean",
  fontSmoothing: "string",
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
  languageServer: "boolean",
  autoImports: "boolean",
  jumpMode: "string",
  scrollbarSize: "number",
};

const LOCATION_SHAPE: Shape = { workingDirectory: "string", defaultFilename: "string" };
const CLOUD_SHAPE: Shape = { ...LOCATION_SHAPE, provider: "string" };

/** JSON type of each key settings.json may set, checked before merging over the defaults. */
const SETTINGS_SHAPE: Shape = {
  local: LOCATION_SHAPE,
  cloud: CLOUD_SHAPE,
  autoSave: "boolean",
  autoSaveDelay: "number",
  theme: "string",
  appIcon: "string",
  uiFontSize: "number",
  fullFrameRate: "boolean",
  autoUpdate: "boolean",
  alwaysOnTop: "boolean",
  allWorkspaces: "boolean",
  editor: EDITOR_SHAPE,
  markdownPreview: PREVIEW_SHAPE,
  formatter: FORMATTER_SHAPE,
};

/** Shapes whose objects may only have the keys listed. */
const CLOSED = new Set<Shape>([
  LOCATION_SHAPE,
  CLOUD_SHAPE,
  PREVIEW_SHAPE,
  PREVIEW_SHAPE["padding"] as Shape,
  EDITOR_SHAPE,
  EDITOR_SHAPE["padding"] as Shape,
  FORMATTER_RULE_SHAPE,
  FORMATTER_SHAPE,
]);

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
    // Allow `"cloud": null` at top level to explicitly disable the default cloud workspace.
    if (prefix === "" && key === "cloud" && value === null) continue;
    if (type === "object" || typeof type === "object") {
      if (!isPlainObject(value)) throw new Error(`${name} must be an object.`);
      if (typeof type === "object") checkTypes(value, type, `${name}.`);
    } else if (typeof value !== type) {
      throw new Error(`${name} must be a ${type}.`);
    }
  }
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
  const saved = parsed;
  checkTypes(saved, SETTINGS_SHAPE);
  const merged = mergeDeep(DEFAULT_SETTINGS, saved);
  if (saved["cloud"] === null) delete merged.cloud;
  return validateSettings(merged, home);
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

/** settings.json as first created: the app keys, and empty appearance sections to fill in. */
export const seedSettings = (settings: Settings): string => {
  const { local, autoSave, autoSaveDelay, theme, appIcon, uiFontSize, fullFrameRate } = settings;
  const seed = {
    $schema: SETTINGS_SCHEMA_URL,
    local,
    autoSave,
    autoSaveDelay,
    theme,
    appIcon,
    uiFontSize,
    fullFrameRate,
    editor: {},
    markdownPreview: {},
  };
  return `${JSON.stringify(seed, null, 2)}\n`;
};

const fileMtimeMs = async (path: string): Promise<number | undefined> => {
  try {
    return (await stat(path)).mtimeMs;
  } catch {
    return undefined;
  }
};

/** Create settings.json when missing, then read it. */
export const openSettingsFile = async (file: string, settings: Settings): Promise<Doc> => {
  const saved = Bun.file(file);
  if (await saved.exists()) {
    const [content, lastModifiedMs] = await Promise.all([saved.text(), fileMtimeMs(file)]);
    return {
      kind: "settings",
      path: file,
      content,
      ...(lastModifiedMs !== undefined && { lastModifiedMs }),
    };
  }
  // Return what was written: this BunFile read back as empty after the write.
  const content = seedSettings(settings);
  await mkdir(dirname(file), { recursive: true });
  await Bun.write(file, content);
  return { kind: "settings", path: file, content, lastModifiedMs: Date.now() };
};

/** Keybindings at launch: missing gives defaults, broken gives defaults plus why. */
export const readKeybindings = async (file: string): Promise<KeybindingsState> => {
  const saved = Bun.file(file);
  if (!(await saved.exists())) return { keybindings: DEFAULT_KEYBINDINGS };
  return applyKeybindingsText(await saved.text(), DEFAULT_KEYBINDINGS);
};

/** Create keybindings.json next to settings.json when missing, then read it. */
export const openKeybindingsFile = async (file: string, keybindings: Keybindings): Promise<Doc> => {
  const saved = Bun.file(file);
  if (await saved.exists()) {
    const [content, lastModifiedMs] = await Promise.all([saved.text(), fileMtimeMs(file)]);
    return {
      kind: "keybindings",
      path: file,
      content,
      ...(lastModifiedMs !== undefined && { lastModifiedMs }),
    };
  }
  const content = seedKeybindings(keybindings);
  await mkdir(dirname(file), { recursive: true });
  await Bun.write(file, content);
  return { kind: "keybindings", path: file, content, lastModifiedMs: Date.now() };
};

/** Persist a picker selection while retaining the user's other settings. */
export const updateAppearanceSetting = async (
  file: string,
  previous: Settings,
  change: AppearanceChange,
  home: string,
): Promise<SettingsState & { settingsContent?: string }> => {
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
  const updated =
    "theme" in change ? { ...parsed, theme: change.theme } : { ...parsed, appIcon: change.appIcon };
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
    if (!isListedLocalFile(entry.name) || (!entry.isFile() && !entry.isSymbolicLink())) continue;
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

/** Text of these files in `workingDirectory`, without the unreadable ones. */
export const readLocalFiles = async (
  workingDirectory: string,
  home: string,
  names: string[],
): Promise<Map<string, string>> => {
  const dir = expandHome(workingDirectory, home);
  const texts = new Map<string, string>();
  await Promise.all(
    names.map(async (name) => {
      try {
        texts.set(name, await Bun.file(join(dir, name)).text());
      } catch {
        // Removed or made unreadable since it was listed.
      }
    }),
  );
  return texts;
};

/** Missing files may be created. Reject directories, devices and broken links before switching. */
export const localFileInfo = async (path: string) => {
  const info = await stat(path).catch(async (error: NodeJS.ErrnoException) => {
    if (error.code !== "ENOENT") throw error;
    const entry = await lstat(path).catch((err: NodeJS.ErrnoException) => {
      if (err.code !== "ENOENT") throw err;
      return undefined;
    });
    if (entry?.isSymbolicLink()) throw new Error(`${path} is a broken symlink.`);
    return entry;
  });
  if (info?.isDirectory()) throw new Error(`${path} is a folder.`);
  if (info && !info.isFile()) throw new Error(`${path} isn't a regular file.`);
  return info;
};

/** Open a local file, creating missing parents and files without overwriting existing data. */
export const openDoc = async (path: string): Promise<Doc> => {
  let info = await localFileInfo(path);
  if (!info) {
    await mkdir(dirname(path), { recursive: true });
    try {
      await writeFile(path, initialContent(path), { flag: "wx" });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    }
    info = await localFileInfo(path);
    if (!info) throw new Error(`${path} disappeared while opening it.`);
  }
  return {
    kind: "local",
    path,
    content: await Bun.file(path).text(),
    lastModifiedMs: info.mtimeMs,
  };
};

/** True when two paths point to the exact same filesystem entry (e.g. case-only rename on APFS). */
const isSameFsEntry = async (a: string, b: string): Promise<boolean> => {
  try {
    const [sa, sb] = await Promise.all([stat(a), stat(b)]);
    return sa.dev === sb.dev && sa.ino === sb.ino;
  } catch {
    return false;
  }
};

/** Per-file serialization queue so rapid concurrent `<list>.md` updates never drop edits. */
const pathQueues = new Map<string, Promise<unknown>>();
export const serializePath = <T>(filePath: string, task: () => Promise<T>): Promise<T> => {
  const prev = pathQueues.get(filePath) ?? Promise.resolve();
  const next = prev.then(task, task);
  const settled = next.then(
    () => {
      if (pathQueues.get(filePath) === settled) pathQueues.delete(filePath);
    },
    () => {
      if (pathQueues.get(filePath) === settled) pathQueues.delete(filePath);
    },
  );
  pathQueues.set(filePath, settled);
  return next;
};

/** Rename a local scratch file in place without overwriting an existing different file. */
export const renameLocalFile = async (oldPath: string, newFilename: string): Promise<Doc> => {
  const cleanName = plainFilename(newFilename, "filename");
  const newPath = join(dirname(oldPath), cleanName);
  if (newPath === oldPath) {
    const [content, lastModifiedMs] = await Promise.all([
      Bun.file(oldPath).text(),
      fileMtimeMs(oldPath),
    ]);
    return {
      kind: "local",
      path: oldPath,
      content,
      ...(lastModifiedMs !== undefined && { lastModifiedMs }),
    };
  }
  if ((await Bun.file(newPath).exists()) && !(await isSameFsEntry(oldPath, newPath))) {
    throw new Error(`"${cleanName}" already exists in this folder.`);
  }
  await rename(oldPath, newPath);
  const [content, lastModifiedMs] = await Promise.all([
    Bun.file(newPath).text(),
    fileMtimeMs(newPath),
  ]);
  return {
    kind: "local",
    path: newPath,
    content,
    ...(lastModifiedMs !== undefined && { lastModifiedMs }),
  };
};

/** Resolve a validated workspace-relative path (e.g. `tasks/sprint-a/task/task.md`) inside local workingDirectory. */
export const localRelativePath = (
  workingDirectory: string,
  home: string,
  relPath: string,
): string => {
  const trimmed = relPath.trim();
  if (!isValidRelativePath(trimmed)) {
    throw new Error(`Invalid workspace path: ${relPath}`);
  }
  const root = resolve(expandHome(workingDirectory, home));
  const full = resolve(root, trimmed);
  const rel = relative(root, full);
  if (!rel || rel.startsWith("..") || isAbsolute(rel)) {
    throw new Error(`Path escapes workspace: ${relPath}`);
  }
  return full;
};

const requireTaskSegment = (value: string, label: string): string => {
  const trimmed = value.trim();
  if (!isValidTaskSegment(trimmed)) {
    throw new Error(`${label} must be a plain name (no slashes or leading dot).`);
  }
  return trimmed;
};

/** Walk `<workingDirectory>/tasks/` up to task depth and return structured TaskLists. */
export const listLocalTasks = async (
  workingDirectory: string,
  home: string,
): Promise<TaskList[]> => {
  const tasksRoot = join(expandHome(workingDirectory, home), TASKS_DIR);
  let listEntries;
  try {
    listEntries = await readdir(tasksRoot, { withFileTypes: true });
  } catch {
    return [];
  }

  const relPaths: string[] = [];
  const listDirs: string[] = [];
  const taskDirs: { list: string; task: string }[] = [];

  for (const listEntry of listEntries) {
    if (!isValidTaskSegment(listEntry.name) || !listEntry.isDirectory()) continue;
    const listName = listEntry.name;
    listDirs.push(listName);
    const listDir = join(tasksRoot, listName);
    let children;
    try {
      children = await readdir(listDir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const child of children) {
      if (!isValidTaskSegment(child.name)) continue;
      if (child.isFile()) {
        relPaths.push(`${TASKS_DIR}/${listName}/${child.name}`);
      } else if (child.isDirectory()) {
        const taskName = child.name;
        taskDirs.push({ list: listName, task: taskName });
        let taskFiles;
        try {
          taskFiles = await readdir(join(listDir, taskName), { withFileTypes: true });
        } catch {
          continue;
        }
        for (const f of taskFiles) {
          if (isValidTaskSegment(f.name) && f.isFile()) {
            relPaths.push(`${TASKS_DIR}/${listName}/${taskName}/${f.name}`);
          }
        }
      }
    }
  }

  const prelim = parseTaskTree(relPaths, listDirs, taskDirs);
  const doneByList = new Map<string, Map<string, boolean>>();
  const subtasksByTask = new Map<string, Subtask[]>();
  const localBase = expandHome(workingDirectory, home);

  await Promise.all([
    ...listDirs.map(async (listName) => {
      const mainPath = join(tasksRoot, listName, `${listName}.md`);
      try {
        const text = await Bun.file(mainPath).text();
        doneByList.set(listName, parseTaskChecklist(text));
      } catch {
        // Missing list overview markdown: tasks default to undone.
      }
    }),
    ...prelim.flatMap((list) =>
      list.tasks.map(async (task) => {
        if (!/\.mdx?$/i.test(task.mainFile) || !task.files.includes(task.mainFile)) return;
        const fullPath = join(localBase, task.mainFile);
        try {
          const text = await Bun.file(fullPath).text();
          subtasksByTask.set(task.mainFile, parseTaskSubtasks(text));
        } catch {
          // Ignore unreadable task markdown.
        }
      }),
    ),
  ]);

  return parseTaskTree(relPaths, listDirs, taskDirs, doneByList, subtasksByTask);
};

export const createLocalTaskList = async (
  workingDirectory: string,
  home: string,
  name: string,
): Promise<string> => {
  const clean = requireTaskSegment(name, "Task list name");
  const listDir = localRelativePath(workingDirectory, home, `${TASKS_DIR}/${clean}`);
  if (existsSync(listDir)) throw new Error(`Task list "${clean}" already exists.`);
  const relPath = taskListMainRelPath(clean);
  const mainFile = localRelativePath(workingDirectory, home, relPath);
  await mkdir(listDir, { recursive: true });
  await Bun.write(mainFile, `# ${clean}\n`);
  return relPath;
};

export const createLocalTask = async (
  workingDirectory: string,
  home: string,
  listName: string,
  taskName: string,
): Promise<string> => {
  const cleanList = requireTaskSegment(listName, "Task list name");
  const cleanTask = requireTaskSegment(taskName, "Task name");
  const taskDir = localRelativePath(
    workingDirectory,
    home,
    `${TASKS_DIR}/${cleanList}/${cleanTask}`,
  );
  if (existsSync(taskDir)) throw new Error(`Task "${cleanTask}" already exists in "${cleanList}".`);
  const relPath = taskMainRelPath(cleanList, cleanTask);
  const mainFile = localRelativePath(workingDirectory, home, relPath);
  await mkdir(taskDir, { recursive: true });
  await Bun.write(mainFile, `# ${cleanTask}\n`);
  // Sync `- [ ] <cleanTask>` into `<list>.md`.
  const listMain = localRelativePath(workingDirectory, home, taskListMainRelPath(cleanList));
  await serializePath(listMain, async () => {
    const currentListMd = await Bun.file(listMain)
      .text()
      .catch(() => `# ${cleanList}\n`);
    const updatedListMd = addTaskCheckboxInMarkdown(currentListMd, cleanTask);
    if (updatedListMd !== currentListMd) await Bun.write(listMain, updatedListMd);
  });
  return relPath;
};

export const createLocalTaskFile = async (
  workingDirectory: string,
  home: string,
  listName: string,
  filename: string,
  taskName?: string,
): Promise<string> => {
  const cleanList = requireTaskSegment(listName, "Task list name");
  const cleanTask = taskName ? requireTaskSegment(taskName, "Task name") : undefined;
  const cleanFile = requireTaskSegment(filename, "Filename");
  const relPath = taskFileRelPath(cleanList, cleanFile, cleanTask);
  const full = localRelativePath(workingDirectory, home, relPath);
  if (await Bun.file(full).exists()) throw new Error(`"${cleanFile}" already exists here.`);
  await mkdir(dirname(full), { recursive: true });
  await Bun.write(full, "");
  return relPath;
};

export const renameLocalTaskList = async (
  workingDirectory: string,
  home: string,
  oldName: string,
  newName: string,
): Promise<string> => {
  const cleanOld = requireTaskSegment(oldName, "Task list name");
  const cleanNew = requireTaskSegment(newName, "Task list name");
  const oldDir = localRelativePath(workingDirectory, home, `${TASKS_DIR}/${cleanOld}`);
  const newDir = localRelativePath(workingDirectory, home, `${TASKS_DIR}/${cleanNew}`);
  if (oldDir === newDir) return taskListMainRelPath(cleanNew);
  if (!existsSync(oldDir)) throw new Error(`Task list "${cleanOld}" does not exist.`);
  if (existsSync(newDir) && !(await isSameFsEntry(oldDir, newDir))) {
    throw new Error(`Task list "${cleanNew}" already exists.`);
  }
  await rename(oldDir, newDir);
  const oldMain = join(newDir, `${cleanOld}.md`);
  const newMain = join(newDir, `${cleanNew}.md`);
  if (
    (await Bun.file(oldMain).exists()) &&
    (!(await Bun.file(newMain).exists()) || (await isSameFsEntry(oldMain, newMain)))
  ) {
    await rename(oldMain, newMain);
  }
  return taskListMainRelPath(cleanNew);
};

export const renameLocalTask = async (
  workingDirectory: string,
  home: string,
  listName: string,
  oldName: string,
  newName: string,
): Promise<string> => {
  const cleanList = requireTaskSegment(listName, "Task list name");
  const cleanOld = requireTaskSegment(oldName, "Task name");
  const cleanNew = requireTaskSegment(newName, "Task name");
  const oldDir = localRelativePath(workingDirectory, home, `${TASKS_DIR}/${cleanList}/${cleanOld}`);
  const newDir = localRelativePath(workingDirectory, home, `${TASKS_DIR}/${cleanList}/${cleanNew}`);
  if (oldDir === newDir) return taskMainRelPath(cleanList, cleanNew);
  if (!existsSync(oldDir)) throw new Error(`Task "${cleanOld}" does not exist.`);
  if (existsSync(newDir) && !(await isSameFsEntry(oldDir, newDir))) {
    throw new Error(`Task "${cleanNew}" already exists in "${cleanList}".`);
  }
  await rename(oldDir, newDir);
  const oldMain = join(newDir, `${cleanOld}.md`);
  const newMain = join(newDir, `${cleanNew}.md`);
  if (
    (await Bun.file(oldMain).exists()) &&
    (!(await Bun.file(newMain).exists()) || (await isSameFsEntry(oldMain, newMain)))
  ) {
    await rename(oldMain, newMain);
  }
  const listMain = localRelativePath(workingDirectory, home, taskListMainRelPath(cleanList));
  await serializePath(listMain, async () => {
    if (await Bun.file(listMain).exists()) {
      const currentListMd = await Bun.file(listMain).text();
      const updated = renameTaskCheckboxInMarkdown(currentListMd, cleanOld, cleanNew);
      if (updated !== currentListMd) await Bun.write(listMain, updated);
    }
  });
  return taskMainRelPath(cleanList, cleanNew);
};

export const toggleLocalTaskDone = async (
  workingDirectory: string,
  home: string,
  listName: string,
  taskName: string,
  explicitDone?: boolean,
): Promise<{ done: boolean; mainFilePath: string; content: string }> => {
  const cleanList = requireTaskSegment(listName, "Task list name");
  const cleanTask = requireTaskSegment(taskName, "Task name");
  const mainFilePath = localRelativePath(workingDirectory, home, taskListMainRelPath(cleanList));
  return serializePath(mainFilePath, async () => {
    await mkdir(dirname(mainFilePath), { recursive: true });
    const current = await Bun.file(mainFilePath)
      .text()
      .catch(() => `# ${cleanList}\n`);
    const { content, done } = toggleTaskCheckboxInMarkdown(current, cleanTask, explicitDone);
    await Bun.write(mainFilePath, content);
    return { done, mainFilePath, content };
  });
};

export const toggleLocalSubtask = async (
  workingDirectory: string,
  home: string,
  relPath: string,
  line: number,
  explicitDone?: boolean,
): Promise<{ done: boolean; path: string; content: string; subtasks: Subtask[] }> => {
  const trimmed = relPath.trim();
  if (!trimmed.startsWith(`${TASKS_DIR}/`) || !isValidRelativePath(trimmed)) {
    throw new Error(`Refusing to edit outside ${TASKS_DIR}/: ${relPath}`);
  }
  if (!/\.mdx?$/i.test(trimmed)) {
    throw new Error(`Sub-tasks are only supported in Markdown files: ${trimmed}`);
  }
  const filePath = localRelativePath(workingDirectory, home, trimmed);
  return serializePath(filePath, async () => {
    const current = await Bun.file(filePath).text();
    const toggled = toggleSubtaskLineInMarkdown(current, line, explicitDone);
    if (!toggled) {
      throw new Error(`No checkbox found at line ${line} in ${trimmed}.`);
    }
    await Bun.write(filePath, toggled.content);
    return {
      done: toggled.done,
      path: filePath,
      content: toggled.content,
      subtasks: parseTaskSubtasks(toggled.content),
    };
  });
};

export const addLocalSubtask = async (
  workingDirectory: string,
  home: string,
  relPath: string,
  text: string,
): Promise<{ line: number; path: string; content: string; subtasks: Subtask[] }> => {
  const trimmed = relPath.trim();
  if (!trimmed.startsWith(`${TASKS_DIR}/`) || !isValidRelativePath(trimmed)) {
    throw new Error(`Refusing to edit outside ${TASKS_DIR}/: ${relPath}`);
  }
  if (!/\.mdx?$/i.test(trimmed)) {
    throw new Error(`Sub-tasks are only supported in Markdown files: ${trimmed}`);
  }
  const filePath = localRelativePath(workingDirectory, home, trimmed);
  return serializePath(filePath, async () => {
    await mkdir(dirname(filePath), { recursive: true });
    const current = await Bun.file(filePath)
      .text()
      .catch(() => "");
    const added = addSubtaskInMarkdown(current, text);
    await Bun.write(filePath, added.content);
    return {
      line: added.line,
      path: filePath,
      content: added.content,
      subtasks: parseTaskSubtasks(added.content),
    };
  });
};

export const deleteLocalTaskPath = async (
  workingDirectory: string,
  home: string,
  relPath: string,
  recursive: boolean,
): Promise<void> => {
  const trimmed = relPath.trim();
  if (!trimmed.startsWith(`${TASKS_DIR}/`) || !isValidRelativePath(trimmed)) {
    throw new Error(`Refusing to delete outside ${TASKS_DIR}/: ${relPath}`);
  }
  const target = localRelativePath(workingDirectory, home, trimmed);
  await rm(target, { recursive, force: false });
  const parts = trimmed.split("/");
  if (recursive && parts.length === 3 && parts[0] === TASKS_DIR) {
    const listMain = localRelativePath(workingDirectory, home, taskListMainRelPath(parts[1]!));
    await serializePath(listMain, async () => {
      if (await Bun.file(listMain).exists()) {
        const current = await Bun.file(listMain).text();
        const updated = removeTaskCheckboxInMarkdown(current, parts[2]!);
        if (updated !== current) await Bun.write(listMain, updated);
      }
    });
  }
};

/**
 * Every file under a workspace-relative folder (e.g. `tasks/<list>`), read as
 * text and keyed by workspace-relative path. Dot-files are skipped. Empty when
 * the folder is missing.
 */
export const readLocalTree = async (
  workingDirectory: string,
  home: string,
  relDir: string,
): Promise<Map<string, string>> => {
  const dir = localRelativePath(workingDirectory, home, relDir);
  const out = new Map<string, string>();
  if (!existsSync(dir)) return out;
  for await (const rel of new Bun.Glob("**/*").scan({ cwd: dir, onlyFiles: true })) {
    const relPath = `${relDir}/${rel.split("\\").join("/")}`;
    if (!isValidRelativePath(relPath)) continue;
    out.set(relPath, await Bun.file(join(dir, rel)).text());
  }
  return out;
};

/** Write workspace-relative files, creating missing folders. */
export const writeLocalFiles = async (
  workingDirectory: string,
  home: string,
  files: ReadonlyMap<string, string>,
): Promise<void> => {
  for (const [relPath, content] of files) {
    const full = localRelativePath(workingDirectory, home, relPath);
    await mkdir(dirname(full), { recursive: true });
    await Bun.write(full, content);
  }
};

/** Files and folders directly inside a workspace-relative folder ("" for the root), folders first. Dot-files are skipped. */
export const listLocalDir = async (
  workingDirectory: string,
  home: string,
  relDir: string,
): Promise<DirEntry[]> => {
  const dir = relDir
    ? localRelativePath(workingDirectory, home, relDir)
    : resolve(expandHome(workingDirectory, home));
  const entries = await readdir(dir, { withFileTypes: true });
  const visible = entries.filter((e) => !e.name.startsWith("."));
  const names = (dirs: boolean) =>
    visible
      .filter((e) => e.isDirectory() === dirs)
      .map((e) => e.name)
      .sort((a, b) => a.localeCompare(b));
  return [
    ...names(true).map((name) => ({ name, dir: true })),
    ...names(false).map((name) => ({ name, dir: false })),
  ];
};

/** Create a workspace-relative folder (and missing parents); throws when it already exists. */
export const makeLocalDir = async (
  workingDirectory: string,
  home: string,
  relDir: string,
): Promise<void> => {
  const dir = localRelativePath(workingDirectory, home, relDir);
  if (existsSync(dir)) throw new Error(`${relDir} already exists.`);
  await mkdir(dir, { recursive: true });
};

/** Remove a workspace-relative file, or a folder when `recursive`. */
export const removeLocalPath = async (
  workingDirectory: string,
  home: string,
  relPath: string,
  recursive: boolean,
): Promise<void> => {
  const target = localRelativePath(workingDirectory, home, relPath);
  // lstat: a symlink is removed itself, never what it points to.
  const info = await lstat(target).catch(() => undefined);
  if (!info) throw new Error(`${relPath} doesn't exist.`);
  if (info.isDirectory() && !recursive) {
    throw new Error(`${relPath} is a folder: use rm -r to remove it and everything in it.`);
  }
  await rm(target, { recursive: info.isDirectory() });
};
