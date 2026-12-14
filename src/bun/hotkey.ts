/**
 * keybindings.json's window.toggle: one system-wide hotkey, registered through Carbon
 * by hotkey.c (see there for why not Electrobun's GlobalShortcut). macOS only.
 */
import { cc, dlopen, FFIType, JSCallback, type Pointer } from "bun:ffi";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseShortcut } from "../shared/shortcut";
import type { Shortcut } from "../shared/types";
import source from "./hotkey.c" with { type: "text" };

/** Carbon modifier bits (cmdKey, shiftKey, optionKey, controlKey). */
const MODIFIERS = { cmd: 0x100, shift: 0x200, alt: 0x800, ctrl: 0x1000 } as const;

/** Virtual key codes (kVK_*) of parseShortcut's named keys; characters come from the layout. */
const KEY_CODES: Record<string, number> = {
  Enter: 36,
  Tab: 48,
  " ": 49,
  Backspace: 51,
  Escape: 53,
  Delete: 117,
  Home: 115,
  End: 119,
  PageUp: 116,
  PageDown: 121,
  ArrowLeft: 123,
  ArrowRight: 124,
  ArrowDown: 125,
  ArrowUp: 126,
  F1: 122,
  F2: 120,
  F3: 99,
  F4: 118,
  F5: 96,
  F6: 97,
  F7: 98,
  F8: 100,
  F9: 101,
  F10: 109,
  F11: 103,
  F12: 111,
  F13: 105,
  F14: 107,
  F15: 113,
  F16: 106,
  F17: 64,
  F18: 79,
  F19: 80,
};

const OS_STATUS: Record<number, string> = {
  [-9878]: "another app already uses it",
  [-9879]: "macOS won't take that key",
};

/** Carbon modifier bits for a parsed shortcut. */
export const carbonModifiers = (shortcut: Shortcut): number =>
  (Object.keys(MODIFIERS) as (keyof typeof MODIFIERS)[]).reduce(
    (bits, name) => (shortcut[name] ? bits | MODIFIERS[name] : bits),
    0,
  );

/**
 * The key code and modifiers to register: named keys from KEY_CODES, a
 * character from `keycode` (hotkey_keycode: code, bit 16 when it needs Shift).
 */
export const hotkeyFor = (shortcut: Shortcut, keycode: (character: number) => number) => {
  const named = KEY_CODES[shortcut.key];
  const found = named ?? keycode(shortcut.key.codePointAt(0) ?? 0);
  if (found < 0) throw new Error(`no key types "${shortcut.key}" in this keyboard layout.`);
  const shift = found & 0x10000 ? MODIFIERS.shift : 0;
  return { code: found & 0xffff, modifiers: carbonModifiers(shortcut) | shift };
};

const native = () => {
  const libc = dlopen("/usr/lib/libSystem.B.dylib", {
    dlopen: { args: [FFIType.cstring, FFIType.i32], returns: FFIType.ptr },
    dlsym: { args: [FFIType.ptr, FFIType.cstring], returns: FFIType.ptr },
  }).symbols;
  // cc compiles a file: write the bundled source to a private temp folder, then clean up.
  const dir = mkdtempSync(join(tmpdir(), "panqe-hotkey-"));
  const file = join(dir, "hotkey.c");
  writeFileSync(file, source);
  try {
    return {
      libc,
      lib: cc({
        source: file,
        symbols: {
          hotkey_init: { args: [FFIType.ptr, FFIType.ptr, FFIType.ptr], returns: FFIType.i32 },
          hotkey_set: { args: [FFIType.u32, FFIType.u32], returns: FFIType.i32 },
          hotkey_keycode: { args: [FFIType.u32], returns: FFIType.i32 },
        },
      }).symbols,
    };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
};

type Native = ReturnType<typeof native>["lib"];

/**
 * The hotkey, calling `onPress` on the JS thread. `set` replaces the current
 * one ("" removes it) and throws an Error saying why it couldn't.
 */
export const createHotkey = (onPress: () => void) => {
  let lib: Native | undefined;
  /** Kept alive for as long as the C side may call it. */
  let callback: JSCallback | undefined;
  let applied: string | undefined;

  const load = (): Native => {
    if (lib) return lib;
    const { libc, lib: loaded } = native();
    callback = new JSCallback(onPress, { args: [], returns: FFIType.void, threadsafe: true });
    const status = loaded.hotkey_init(
      (libc.dlopen as unknown as { ptr: Pointer }).ptr,
      (libc.dlsym as unknown as { ptr: Pointer }).ptr,
      callback.ptr,
    );
    if (status !== 0) throw new Error(`the hotkey API isn't available (${status}).`);
    lib = loaded;
    return lib;
  };

  return {
    set(text: string) {
      if (process.platform !== "darwin" || text === applied) return;
      if (!text && !lib) {
        applied = text;
        return;
      }
      const native = load();
      if (!text) {
        native.hotkey_set(0xffffffff, 0);
        applied = text;
        return;
      }
      const { code, modifiers } = hotkeyFor(parseShortcut(text), native.hotkey_keycode);
      const status = native.hotkey_set(code, modifiers);
      // A failed set has already removed the previous hotkey.
      applied = status === 0 ? text : "";
      if (status !== 0) throw new Error(OS_STATUS[status] ?? `macOS said ${status}.`);
    },
  };
};
