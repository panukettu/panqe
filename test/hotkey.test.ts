import { describe, expect, test } from "bun:test";
import { carbonModifiers, hotkeyFor } from "../src/bun/hotkey";
import { parseShortcut } from "../src/shared/shortcut";

/** hotkey_keycode for a Finnish layout: "<" is its own key (50), ">" is Shift on it. */
const finnish = (character: number) =>
  ({ "<": 50, ">": 50 | 0x10000, a: 0 })[String.fromCodePoint(character)] ?? -1;

describe("hotkeyFor", () => {
  test("Carbon modifier bits", () => {
    expect(carbonModifiers(parseShortcut("Shift+Ctrl+Opt+Cmd+<"))).toBe(
      0x100 | 0x200 | 0x800 | 0x1000,
    );
    expect(carbonModifiers(parseShortcut("Alt+Space"))).toBe(0x800);
  });
  test("a character is the layout's key; one that needs Shift adds it", () => {
    expect(hotkeyFor(parseShortcut("Shift+Ctrl+Opt+Cmd+<"), finnish)).toEqual({
      code: 50,
      modifiers: 0x1b00,
    });
    expect(hotkeyFor(parseShortcut("Cmd+>"), finnish)).toEqual({ code: 50, modifiers: 0x300 });
    expect(hotkeyFor(parseShortcut("Ctrl+A"), finnish)).toEqual({ code: 0, modifiers: 0x1000 });
  });
  test("named keys have fixed codes; a character no key types throws", () => {
    expect(hotkeyFor(parseShortcut("Alt+Space"), finnish).code).toBe(49);
    expect(hotkeyFor(parseShortcut("F5"), finnish).code).toBe(96);
    expect(() => hotkeyFor(parseShortcut("Cmd+é"), finnish)).toThrow('no key types "é"');
  });
});
