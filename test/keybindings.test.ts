import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  DEFAULT_SETTINGS,
  keybindingsPath,
  openKeybindingsFile,
  readKeybindings,
} from "../src/bun/store";
import {
  applyKeybindingsText,
  DEFAULT_KEYBINDINGS,
  KEYBINDINGS_SCHEMA_URL,
  parseKeybindings,
} from "../src/shared/keybindings";
import {
  formatShortcutDisplay,
  matchesKeybinding,
  toCodeMirrorKey,
  toMenuAccelerator,
} from "../src/shared/shortcut";

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "panqe-kb-test-"));
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe("keybindings.json", () => {
  test("keybindingsPath places keybindings.json next to settings.json", () => {
    expect(keybindingsPath("/Users/a/.config/panqe/settings.json")).toBe(
      "/Users/a/.config/panqe/keybindings.json",
    );
  });

  test("parseKeybindings merges overrides over defaults, allows empty string to unbind, and supports chords", () => {
    const parsed = parseKeybindings(
      JSON.stringify({
        $schema: KEYBINDINGS_SCHEMA_URL,
        "run.code": "Cmd+Enter",
        "window.toggle": "",
        "edit.toggleComment": "Cmd+K C",
      }),
    );
    expect(parsed["run.code"]).toBe("Cmd+Enter");
    expect(parsed["window.toggle"]).toBe("");
    expect(parsed["edit.toggleComment"]).toBe("Cmd+K C");
    expect(parsed["palette.commands"]).toBe(DEFAULT_KEYBINDINGS["palette.commands"]);
  });

  test("parseKeybindings honors legacy settings fallback unless keybindings.json overrides it", () => {
    const fallback = { runShortcut: "Cmd+Enter", toggleShortcut: "" };
    const fromLegacy = parseKeybindings("{}", fallback);
    expect(fromLegacy["run.code"]).toBe("Cmd+Enter");
    expect(fromLegacy["window.toggle"]).toBe("");

    const overridden = parseKeybindings('{"run.code": "F5"}', fallback);
    expect(overridden["run.code"]).toBe("F5");
    expect(overridden["window.toggle"]).toBe("");
  });

  test("rejects unknown keybinding names, chords on single-stroke actions, and invalid JSON", () => {
    expect(() => parseKeybindings('{"unknown.action": "Cmd+P"}')).toThrow("isn't a known");
    expect(() => parseKeybindings('{"run.code": "Cmd+K Cmd+R"}')).toThrow("single keystroke");
    expect(() => parseKeybindings('{"run.code": 42}')).toThrow("must be a string");
    const broken = applyKeybindingsText("{bad", DEFAULT_KEYBINDINGS);
    expect(broken.keybindings).toBe(DEFAULT_KEYBINDINGS);
    expect(broken.error).toContain("keybindings.json: not valid JSON");
  });

  test("openKeybindingsFile seeds next to settings.json and readKeybindings loads it", async () => {
    const file = join(dir, "keybindings.json");
    const doc = await openKeybindingsFile(file, DEFAULT_KEYBINDINGS);
    expect(doc.kind).toBe("keybindings");
    expect(JSON.parse(doc.content)).toEqual({
      $schema: KEYBINDINGS_SCHEMA_URL,
      ...DEFAULT_KEYBINDINGS,
    });

    await Bun.write(file, JSON.stringify({ "run.allBlocks": "Cmd+Shift+R" }));
    const loaded = await readKeybindings(file, DEFAULT_SETTINGS);
    expect(loaded.error).toBeUndefined();
    expect(loaded.keybindings["run.allBlocks"]).toBe("Cmd+Shift+R");
    expect(loaded.keybindings["run.code"]).toBe(DEFAULT_KEYBINDINGS["run.code"]);
  });
});

describe("shortcut helpers for keybindings", () => {
  test("converts panqe shortcuts and chords to CodeMirror, menu accelerator, and display formats", () => {
    expect(toCodeMirrorKey("Cmd+K Cmd+C")).toBe("Mod-k Mod-c");
    expect(toCodeMirrorKey("Opt+Shift+R")).toBe("Alt-Shift-r");
    expect(toCodeMirrorKey("")).toBeUndefined();

    expect(toMenuAccelerator("Cmd+Shift+P")).toBe("Shift+p");
    expect(toMenuAccelerator("Cmd+,")).toBe(",");
    expect(toMenuAccelerator("Opt+R")).toBeUndefined();
    expect(toMenuAccelerator("Cmd+K Cmd+C")).toBeUndefined();

    expect(formatShortcutDisplay("Cmd+K Cmd+C")).toBe("⌘K ⌘C");
    expect(formatShortcutDisplay("Opt+Shift+R")).toBe("⌥⇧R");
  });

  test("matchesKeybinding handles shifted punctuation equivalents and disabled bindings", () => {
    expect(
      matchesKeybinding("Cmd+=", {
        metaKey: true,
        ctrlKey: false,
        altKey: false,
        shiftKey: true,
        key: "+",
        code: "Equal",
      }),
    ).toBe(true);
    expect(
      matchesKeybinding("Cmd+Shift+]", {
        metaKey: true,
        ctrlKey: false,
        altKey: false,
        shiftKey: true,
        key: "}",
        code: "BracketRight",
      }),
    ).toBe(true);
    expect(
      matchesKeybinding("", {
        metaKey: true,
        ctrlKey: false,
        altKey: false,
        shiftKey: false,
        key: "p",
        code: "KeyP",
      }),
    ).toBe(false);
  });
});
