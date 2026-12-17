import { describe, expect, test } from "bun:test";
import { formatShortcutDisplay, matchesShortcut, parseShortcut } from "../src/shared/shortcut";

const key = (
  key: string,
  mods: Partial<Record<"meta" | "ctrl" | "alt" | "shift", boolean>> = {},
  code = "",
) => ({
  key,
  code,
  metaKey: !!mods.meta,
  ctrlKey: !!mods.ctrl,
  altKey: !!mods.alt,
  shiftKey: !!mods.shift,
});

describe("parseShortcut", () => {
  test("reads modifiers and a key, any case and spacing", () => {
    expect(parseShortcut("Cmd+Enter")).toEqual({
      cmd: true,
      ctrl: false,
      alt: false,
      shift: false,
      key: "Enter",
    });
    expect(parseShortcut(" ctrl + shift + R ")).toMatchObject({
      ctrl: true,
      shift: true,
      key: "r",
    });
    expect(parseShortcut("Option+Space")).toMatchObject({ alt: true, key: " " });
    expect(parseShortcut("F5")).toMatchObject({ cmd: false, key: "F5" });
  });
  test("says what is wrong", () => {
    expect(() => parseShortcut("Hyper+R")).toThrow('"Hyper" isn\'t a modifier');
    expect(() => parseShortcut("Cmd+Banana")).toThrow('"Banana" isn\'t a key');
    expect(() => parseShortcut("Shift+R")).toThrow("needs Cmd, Ctrl or Alt");
    expect(() => parseShortcut("")).toThrow("isn't a key");
  });
});

describe("matchesShortcut", () => {
  test("needs exactly the modifiers and the key", () => {
    const run = parseShortcut("Cmd+Enter");
    expect(matchesShortcut(run, key("Enter", { meta: true }))).toBe(true);
    expect(matchesShortcut(run, key("Enter", { meta: true, shift: true }))).toBe(false);
    expect(matchesShortcut(run, key("Enter"))).toBe(false);
    expect(matchesShortcut(parseShortcut("Cmd+R"), key("R", { meta: true }))).toBe(true);
  });
  test("Option-minus accepts the macOS dash and the physical minus key", () => {
    const shortcut = parseShortcut("Opt+-");
    expect(matchesShortcut(shortcut, key("–", { alt: true }, "Minus"))).toBe(true);
    expect(matchesShortcut(shortcut, key("–", { alt: true }, "Slash"))).toBe(true);
    expect(matchesShortcut(shortcut, key("–", {}, "Minus"))).toBe(false);
    expect(matchesShortcut(shortcut, key("—", { alt: true, shift: true }, "Minus"))).toBe(false);
  });
  test("with Alt, letters match by key position (macOS types ® for Alt+R)", () => {
    expect(matchesShortcut(parseShortcut("Alt+R"), key("®", { alt: true }, "KeyR"))).toBe(true);
    expect(matchesShortcut(parseShortcut("Alt+R"), key("®", { alt: true }, "KeyT"))).toBe(false);
  });
});

describe("formatShortcutDisplay", () => {
  test("formats modifier + key shortcuts as compact macOS glyphs", () => {
    expect(formatShortcutDisplay("opt+r")).toBe("⌥R");
    expect(formatShortcutDisplay("Cmd+Shift+P")).toBe("⇧⌘P");
    expect(formatShortcutDisplay("Cmd+Enter")).toBe("⌘↩");
    expect(formatShortcutDisplay("")).toBe("");
  });
});
