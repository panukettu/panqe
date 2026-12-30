import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, utimes } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  applySettingsText,
  DEFAULT_SETTINGS,
  expandHome,
  listLocalFiles,
  openDoc,
  openSettingsFile,
  parseSettings,
  readLocalFiles,
  readSettings,
  renameLocalFile,
  scratchPath,
  SETTINGS_SCHEMA_URL,
  settingsPath,
  updateAppearanceSetting,
  validateSettings,
} from "../src/bun/store";
import { languageForPath } from "../src/shared/languages";
import type { CloudLocation, Settings } from "../src/shared/types";

let home: string;
beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), "panqe-test-"));
});
afterEach(async () => {
  await rm(home, { recursive: true, force: true });
});

describe("expandHome", () => {
  test("expands ~ and ~/ only", () => {
    expect(expandHome("~", "/h")).toBe("/h");
    expect(expandHome("~/notes", "/h")).toBe("/h/notes");
    expect(expandHome("/abs/~x", "/h")).toBe("/abs/~x");
  });
});

describe("validateSettings", () => {
  const base = { ...DEFAULT_SETTINGS, editor: { ...DEFAULT_SETTINGS.editor, fontSize: 13 } };
  const local = (over: object) => ({ ...base, local: { ...base.local, ...over } });
  const cloud = { provider: "gdrive", workingDirectory: "panqe", defaultFilename: "s.md" };
  const withCloud = (over: object) => ({ ...base, cloud: { ...cloud, ...over } }) as Settings;
  test("trims values and keeps the rest", () => {
    expect(
      validateSettings(local({ workingDirectory: " ~/n ", defaultFilename: " a.md " }), "/h"),
    ).toEqual(local({ workingDirectory: "~/n", defaultFilename: "a.md" }));
    expect(
      validateSettings(withCloud({ workingDirectory: " a/b/ ", defaultFilename: " c.md" }), "/h"),
    ).toEqual(withCloud({ workingDirectory: "a/b/", defaultFilename: "c.md" }));
  });
  test("rejects relative directories, path-like filenames and bad delays", () => {
    expect(() => validateSettings(local({ workingDirectory: "notes" }), "/h")).toThrow(
      "local.workingDirectory must be an absolute path",
    );
    expect(() => validateSettings(local({ defaultFilename: "../a.md" }), "/h")).toThrow(
      "local.defaultFilename must be a plain file name",
    );
    expect(() => validateSettings(local({ defaultFilename: " " }), "/h")).toThrow("required");
    expect(() => validateSettings({ ...base, autoSaveDelay: -1 }, "/h")).toThrow("autoSaveDelay");
    expect(() => validateSettings({ ...base, autoSaveDelay: Infinity }, "/h")).toThrow(
      "autoSaveDelay",
    );
  });
  test("checks cloud only when set: provider, folder path and file name", () => {
    expect(validateSettings({ ...base, cloud: undefined }, "/h")).not.toHaveProperty("cloud");
    expect(() => validateSettings(withCloud({ provider: "dropbox" }), "/h")).toThrow(
      "cloud.provider must be one of: gdrive, r2",
    );
    expect(validateSettings(withCloud({ provider: "r2" }), "/h").cloud?.provider).toBe("r2");
    for (const workingDirectory of ["a//b", "../a", "a/./b", " "]) {
      expect(() => validateSettings(withCloud({ workingDirectory }), "/h")).toThrow(
        "cloud.workingDirectory",
      );
    }
    expect(() => validateSettings(withCloud({ defaultFilename: "a/b.md" }), "/h")).toThrow(
      "cloud.defaultFilename must be a plain file name",
    );
  });
});

describe("parseSettings", () => {
  test("merges over the defaults, nested editor options key by key", () => {
    const settings = parseSettings(
      JSON.stringify({
        local: { defaultFilename: "z.md" },
        editor: { fontSize: 20, padding: { bottom: 4 } },
      }),
      "/h",
    );
    expect(settings.local).toEqual({ ...DEFAULT_SETTINGS.local, defaultFilename: "z.md" });
    expect(settings.editor).toEqual({
      ...DEFAULT_SETTINGS.editor,
      fontSize: 20,
      padding: { top: 6, bottom: 4 },
    });
  });
  test("editor takes only its own keys, typed and in range", () => {
    expect(() => parseSettings('{"editor": {"minimap": {}}}', "/h")).toThrow(
      "editor.minimap isn't a setting here: use fontFamily,",
    );
    expect(() => parseSettings('{"editor": {"padding": {"left": 1}}}', "/h")).toThrow(
      "editor.padding.left isn't a setting here",
    );
    expect(() => parseSettings('{"editor": {"wordWrap": "on"}}', "/h")).toThrow(
      "editor.wordWrap must be a boolean",
    );
    expect(() => parseSettings('{"editor": {"tabSize": 0}}', "/h")).toThrow("editor.tabSize");
    expect(() => parseSettings('{"editor": {"fontWeight": 450.5}}', "/h")).toThrow(
      "editor.fontWeight",
    );
    expect(() => parseSettings('{"editor": {"fontSmoothing": "subpixel"}}', "/h")).toThrow(
      'editor.fontSmoothing must be "auto" or "antialiased"',
    );
    expect(
      parseSettings('{"editor": {"fontSmoothing": "antialiased"}}', "/h").editor.fontSmoothing,
    ).toBe("antialiased");
    expect(() => parseSettings('{"editor": {"fontSize": 0}}', "/h")).toThrow(
      "editor.fontSize must be 1 or more",
    );
    expect(() => parseSettings('{"editor": {"cursorStyle": "bar"}}', "/h")).toThrow(
      "editor.cursorStyle must be",
    );
    expect(parseSettings('{"editor": {"cursorStyle": "underline"}}', "/h").editor.cursorStyle).toBe(
      "underline",
    );
    expect(() => parseSettings('{"editor": {"jumpMode": "line"}}', "/h")).toThrow(
      'editor.jumpMode must be "full", "directional" or "auto"',
    );
    expect(parseSettings('{"editor": {"jumpMode": "full"}}', "/h").editor.jumpMode).toBe("full");
    expect(() => parseSettings('{"editor": {"lineHeight": 1.5}}', "/h")).toThrow(
      "editor.lineHeight must be 8 or more",
    );
    expect(() => parseSettings('{"editor": {"fontFamily": "x} body {color: red"}}', "/h")).toThrow(
      "editor.fontFamily",
    );
    expect(() => parseSettings('{"editor": {"fontFamily": " "}}', "/h")).toThrow(
      "editor.fontFamily",
    );
  });
  test("formatter defaults to empty and validates shared and per-language options", () => {
    expect(DEFAULT_SETTINGS.formatter).toEqual({});
    const parsed = parseSettings(
      JSON.stringify({
        formatter: {
          printWidth: 100,
          singleQuote: true,
          typescript: { semi: false, trailingComma: "none" },
          markdown: { proseWrap: "always", printWidth: 80 },
        },
      }),
      "/h",
    );
    expect(parsed.formatter).toEqual({
      printWidth: 100,
      singleQuote: true,
      typescript: { semi: false, trailingComma: "none" },
      markdown: { proseWrap: "always", printWidth: 80 },
    });
    expect(() => parseSettings('{"formatter": {"unknownKey": true}}', "/h")).toThrow(
      "formatter.unknownKey isn't a setting here",
    );
    expect(() => parseSettings('{"formatter": {"markdown": {"nope": 1}}}', "/h")).toThrow(
      "formatter.markdown.nope isn't a setting here",
    );
    expect(() => parseSettings('{"formatter": {"printWidth": 0}}', "/h")).toThrow(
      "formatter.printWidth must be a whole number of 1 or more",
    );
    expect(() => parseSettings('{"formatter": {"typescript": {"tabWidth": 20}}}', "/h")).toThrow(
      "formatter.typescript.tabWidth must be a whole number from 1 to 16",
    );
    expect(() => parseSettings('{"formatter": {"markdown": {"proseWrap": "hard"}}}', "/h")).toThrow(
      "formatter.markdown.proseWrap must be one of: preserve, always, never",
    );
  });
  test("autosave defaults to off with 2000 ms delay, and can be overridden", () => {
    expect(DEFAULT_SETTINGS).toMatchObject({ autoSave: false, autoSaveDelay: 2000 });
    expect(parseSettings('{"autoSave": true, "autoSaveDelay": 0}', "/h")).toMatchObject({
      autoSave: true,
      autoSaveDelay: 0,
    });
  });
  test("theme defaults to overload-violet and takes any overload id", () => {
    expect(DEFAULT_SETTINGS.theme).toBe("overload-violet");
    expect(parseSettings('{"theme": "overload-ember"}', "/h").theme).toBe("overload-ember");
  });
  test("cloud defaults to r2 and can be overridden", () => {
    expect(DEFAULT_SETTINGS.cloud).toEqual({
      provider: "r2",
      workingDirectory: ".panqe",
      defaultFilename: "scratch.md",
    });
    const cloud: CloudLocation = {
      provider: "gdrive",
      workingDirectory: "panqe",
      defaultFilename: "s.md",
    };
    expect(parseSettings(JSON.stringify({ cloud }), "/h").cloud).toEqual(cloud);
    const r2Cloud: CloudLocation = {
      provider: "r2",
      workingDirectory: "panqe",
      defaultFilename: "s.md",
    };
    expect(parseSettings(JSON.stringify({ cloud: r2Cloud }), "/h").cloud).toEqual(r2Cloud);
  });
  test('runOnSave defaults to "outputOpen" and accepts true, false or "outputOpen"', () => {
    expect(DEFAULT_SETTINGS.runOnSave).toBe("outputOpen");
    expect(parseSettings("{}", "/h").runOnSave).toBe("outputOpen");
    expect(parseSettings('{"runOnSave": false}', "/h").runOnSave).toBe(false);
    expect(parseSettings('{"runOnSave": true}', "/h").runOnSave).toBe(true);
    expect(parseSettings('{"runOnSave": "outputOpen"}', "/h").runOnSave).toBe("outputOpen");
    expect(() => parseSettings('{"runOnSave": "always"}', "/h")).toThrow(
      'runOnSave must be true, false or "outputOpen"',
    );
  });
  test("alwaysOnTop and allWorkspaces are optional booleans", () => {
    expect(parseSettings("{}", "/h")).not.toHaveProperty("alwaysOnTop");
    expect(parseSettings('{"alwaysOnTop": true, "allWorkspaces": true}', "/h")).toMatchObject({
      alwaysOnTop: true,
      allWorkspaces: true,
    });
    expect(() => parseSettings('{"alwaysOnTop": "yes"}', "/h")).toThrow(
      "alwaysOnTop must be a boolean",
    );
    expect(() => parseSettings('{"allWorkspaces": 1}', "/h")).toThrow(
      "allWorkspaces must be a boolean",
    );
  });
  test("an empty file means no overrides", () => {
    expect(parseSettings(" \n", "/h")).toEqual(DEFAULT_SETTINGS);
  });
  test("says what is wrong", () => {
    expect(() => parseSettings("{not json", "/h")).toThrow("not valid JSON");
    expect(() => parseSettings("[]", "/h")).toThrow("JSON object");
    expect(() => parseSettings('{"editor": 3}', "/h")).toThrow("editor must be an object");
    expect(() => parseSettings('{"local": 3}', "/h")).toThrow("local must be an object");
    expect(() => parseSettings('{"local": {"defaultFilename": 3}}', "/h")).toThrow(
      "local.defaultFilename must be a string",
    );
    expect(() => parseSettings('{"cloud": 3}', "/h")).toThrow("cloud must be an object");
    expect(parseSettings('{"cloud": null}', "/h").cloud).toBeUndefined();
    expect(() => parseSettings('{"cloud": {"provider": 1}}', "/h")).toThrow(
      "cloud.provider must be a string",
    );
    expect(() =>
      parseSettings('{"cloud": {"provider": "gdrive", "workingDirectory": " "}}', "/h"),
    ).toThrow("cloud.workingDirectory is required");
    expect(() => parseSettings('{"autoSave": "off"}', "/h")).toThrow("autoSave must be a boolean");
    expect(() => parseSettings('{"autoSaveDelay": "1s"}', "/h")).toThrow("must be a number");
    expect(() => parseSettings('{"theme": 1}', "/h")).toThrow("theme must be a string");
    expect(() => parseSettings('{"uiFontSize": "12px"}', "/h")).toThrow(
      "uiFontSize must be a number",
    );
    expect(() => parseSettings('{"uiFontSize": 6}', "/h")).toThrow(
      "uiFontSize must be between 8 and 32 pixels",
    );
    expect(parseSettings('{"uiFontSize": 14}', "/h").uiFontSize).toBe(14);
    expect(() => parseSettings('{"fullFrameRate": "on"}', "/h")).toThrow(
      "fullFrameRate must be a boolean",
    );
    expect(() => parseSettings('{"theme": "overload violet"}', "/h")).toThrow(
      "theme must be one of: overload, overload-abyss",
    );
    expect(() => parseSettings('{"local": {"workingDirectory": "rel"}}', "/h")).toThrow("absolute");
  });
});

describe("settings file", () => {
  test("a broken edit keeps the previous settings and says why", () => {
    const previous = { ...DEFAULT_SETTINGS, theme: "overload-ember" as const };
    expect(applySettingsText("{", previous, "/h")).toEqual({
      settings: previous,
      error: expect.stringContaining("settings.json: not valid JSON"),
    });
  });
  test("at launch, missing gives defaults and broken gives defaults plus the error", async () => {
    expect(await readSettings(join(home, "nope.json"), home)).toEqual({
      settings: DEFAULT_SETTINGS,
    });
    const broken = join(home, "broken.json");
    await Bun.write(broken, "{not json");
    const state = await readSettings(broken, home);
    expect(state.settings).toEqual(DEFAULT_SETTINGS);
    expect(state.error).toContain("not valid JSON");
  });
  test("is seeded with the app keys and empty editor and preview sections, then left alone", async () => {
    const file = join(home, "deep/dir/settings.json");
    const local = { ...DEFAULT_SETTINGS.local, defaultFilename: "y.ts" };
    const doc = await openSettingsFile(file, { ...DEFAULT_SETTINGS, local });
    expect(doc.kind).toBe("settings");
    expect(JSON.parse(doc.content)).toEqual({
      $schema: SETTINGS_SCHEMA_URL,
      local,
      autoSave: false,
      autoSaveDelay: 2000,
      theme: "overload-violet",
      appIcon: "primary",
      uiFontSize: 12,
      fullFrameRate: true,
      editor: {},
      markdownPreview: {},
    });
    await Bun.write(file, '{"editor": {"fontSize": 9}}');
    expect((await openSettingsFile(file, DEFAULT_SETTINGS)).content).toBe(
      '{"editor": {"fontSize": 9}}',
    );
  });
  test("appIcon defaults to primary, persists and rejects invalid choices", async () => {
    const file = join(home, "settings.json");
    await Bun.write(file, '{"autoSave":true}');
    const { settings } = await readSettings(file, home);
    expect(settings.appIcon).toBe("primary");
    for (const appIcon of ["secondary", "tertiary", "primary"] as const) {
      await updateAppearanceSetting(file, settings, { appIcon }, home);
      expect((await readSettings(file, home)).settings).toMatchObject({ appIcon, autoSave: true });
    }
    expect(() => parseSettings('{"appIcon":"other"}', home)).toThrow("appIcon");
  });
  test("updateAppearanceSetting persists a new theme while preserving other settings", async () => {
    const file = join(home, "settings.json");
    await Bun.write(file, JSON.stringify({ autoSave: true, editor: { fontSize: 15 } }));
    const res = await updateAppearanceSetting(
      file,
      DEFAULT_SETTINGS,
      { theme: "overload-verdigris" },
      home,
    );
    expect(res.settings.theme).toBe("overload-verdigris");
    expect(res.settings.autoSave).toBe(true);
    expect(res.settings.editor.fontSize).toBe(15);
    expect(JSON.parse(await Bun.file(file).text())).toEqual({
      autoSave: true,
      editor: { fontSize: 15 },
      theme: "overload-verdigris",
    });
  });
});

describe("settingsPath", () => {
  const data = "/data/dev.pk.panqe/stable";
  const none = () => false;
  test("PANQE_HOME wins, with ~ and relative paths from home, file or not", () => {
    expect(settingsPath({ PANQE_HOME: "/etc/panqe" }, "/h", data, none)).toBe(
      "/etc/panqe/settings.json",
    );
    expect(settingsPath({ PANQE_HOME: "~/cfg" }, "/h", data, none)).toBe("/h/cfg/settings.json");
    expect(settingsPath({ PANQE_HOME: "cfg" }, "/h", data, none)).toBe("/h/cfg/settings.json");
  });
  test("~/.config/panqe (or XDG_CONFIG_HOME) when that file exists", () => {
    const only = (path: string) => (p: string) => p === path;
    expect(settingsPath({}, "/h", data, only("/h/.config/panqe/settings.json"))).toBe(
      "/h/.config/panqe/settings.json",
    );
    expect(
      settingsPath({ XDG_CONFIG_HOME: "/x" }, "/h", data, only("/x/panqe/settings.json")),
    ).toBe("/x/panqe/settings.json");
    expect(
      settingsPath({ PANQE_HOME: " " }, "/h", data, only("/h/.config/panqe/settings.json")),
    ).toBe("/h/.config/panqe/settings.json");
  });
  test("otherwise the app data folder", () => {
    expect(settingsPath({}, "/h", data, none)).toBe(`${data}/settings.json`);
    expect(settingsPath({ XDG_CONFIG_HOME: "relative" }, "/h", data, none)).toBe(
      `${data}/settings.json`,
    );
  });
});

describe("openDoc", () => {
  test("creates the directory and an empty file when missing", async () => {
    const path = scratchPath(
      { ...DEFAULT_SETTINGS, local: { workingDirectory: "~/a/b", defaultFilename: "s.md" } },
      home,
    );
    const doc = await openDoc(path);
    expect(doc).toEqual({
      kind: "local",
      path: join(home, "a/b/s.md"),
      content: "",
      lastModifiedMs: expect.any(Number),
    });
    expect(await Bun.file(doc.path).exists()).toBe(true);
  });
  test("returns existing content untouched", async () => {
    await Bun.write(join(home, "s.md"), "# hello\n");
    const doc = await openDoc(join(home, "s.md"));
    expect(doc.content).toBe("# hello\n");
  });
  test("listLocalFiles returns non-hidden files sorted newest first", async () => {
    const dir = join(home, "notes");
    await mkdir(join(dir, "subdir"), { recursive: true });
    await Bun.write(join(dir, ".hidden"), "skip");
    await Bun.write(join(dir, " older.md"), "skip");
    const older = join(dir, "older.md");
    const newer = join(dir, "newer.ts");
    await Bun.write(older, "a");
    await Bun.write(newer, "b");
    await utimes(older, 1000, 1000);
    await utimes(newer, 2000, 2000);
    expect(await listLocalFiles("~/notes", home)).toEqual(["newer.ts", "older.md"]);
    expect(await listLocalFiles("~/missing", home)).toEqual([]);
  });
  test("readLocalFiles skips files removed since they were listed", async () => {
    await Bun.write(join(home, "notes", "users.http"), "GET /user");
    const texts = await readLocalFiles("~/notes", home, ["users.http", "gone.http"]);
    expect([...texts]).toEqual([["users.http", "GET /user"]]);
  });
  test("renameLocalFile renames in place and refuses to overwrite an existing file", async () => {
    const dir = join(home, "ren");
    await mkdir(dir, { recursive: true });
    const oldPath = join(dir, "a.md");
    const existing = join(dir, "taken.md");
    await Bun.write(oldPath, "hello");
    await Bun.write(existing, "keep");
    await expect(renameLocalFile(oldPath, "taken.md")).rejects.toThrow("already exists");
    const renamed = await renameLocalFile(oldPath, "b.mdx");
    expect(renamed).toEqual({
      kind: "local",
      path: join(dir, "b.mdx"),
      content: "hello",
      lastModifiedMs: expect.any(Number),
    });
    expect(await Bun.file(oldPath).exists()).toBe(false);
    expect(await Bun.file(renamed.path).text()).toBe("hello");
    // Case-only rename succeeds on macOS case-insensitive APFS.
    const recased = await renameLocalFile(renamed.path, "B.mdx");
    expect(recased.path).toBe(join(dir, "B.mdx"));
    expect(await Bun.file(recased.path).text()).toBe("hello");
  });
});

describe("languageForPath", () => {
  test("maps known extensions, falls back to plaintext", () => {
    expect(languageForPath("/x/scratch.md")).toBe("markdown");
    expect(languageForPath("/x/a.TSX")).toBe("tsx");
    expect(languageForPath("/x/run.zsh")).toBe("shell");
    expect(languageForPath("/x/a.jsonc")).toBe("json");
    expect(languageForPath("/x/.zshrc")).toBe("plaintext");
    expect(languageForPath("/x/notes.txt")).toBe("plaintext");
  });
});

test("opening a new sketch creates a viewable blank SVG", async () => {
  const doc = await openDoc(join(home, "ideas.sketch.svg"));
  expect(doc.content).toStartWith("<svg ");
  expect((await Bun.file(doc.path).text()).trim()).toEndWith("</svg>");
});
