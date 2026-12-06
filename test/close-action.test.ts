import { describe, expect, test } from "bun:test";
import { isConfigDocKind, resolveCloseAction } from "../src/shared/close-action";

describe("close-action resolution", () => {
  test("treats settings, keybindings, and snips as config document kinds", () => {
    expect(isConfigDocKind("settings")).toBe(true);
    expect(isConfigDocKind("keybindings")).toBe(true);
    expect(isConfigDocKind("snips")).toBe(true);
    expect(isConfigDocKind("local")).toBe(false);
    expect(isConfigDocKind("cloud")).toBe(false);
  });

  test("closes overlays, output panel, and markdown preview before config, todos, or hiding", () => {
    expect(
      resolveCloseAction({
        overlayOpen: true,
        outputOpen: true,
        previewVisible: true,
        kind: "snips",
        inTodo: true,
      }),
    ).toBe("close-overlay");

    expect(
      resolveCloseAction({
        overlayOpen: false,
        outputOpen: true,
        previewVisible: true,
        kind: "local",
        inTodo: false,
      }),
    ).toBe("close-output");

    expect(
      resolveCloseAction({
        overlayOpen: false,
        outputOpen: false,
        previewVisible: true,
        kind: "local",
        inTodo: false,
      }),
    ).toBe("close-preview");
  });

  test("returns to scratch from settings, keybindings, snips, and todos; hides window from scratch", () => {
    for (const kind of ["settings", "keybindings", "snips"] as const) {
      expect(
        resolveCloseAction({
          overlayOpen: false,
          outputOpen: false,
          previewVisible: false,
          kind,
          inTodo: false,
        }),
      ).toBe("return-from-config");
    }

    expect(
      resolveCloseAction({
        overlayOpen: false,
        outputOpen: false,
        previewVisible: false,
        kind: "local",
        inTodo: true,
      }),
    ).toBe("exit-todo");

    expect(
      resolveCloseAction({
        overlayOpen: false,
        outputOpen: false,
        previewVisible: false,
        kind: "local",
        inTodo: false,
      }),
    ).toBe("hide-window");

    expect(
      resolveCloseAction({
        overlayOpen: false,
        outputOpen: false,
        previewVisible: false,
        kind: "cloud",
        inTodo: false,
      }),
    ).toBe("hide-window");
  });
});
