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

  test("closes overlays, output panel, and markdown preview before config, tasks, or hiding", () => {
    expect(
      resolveCloseAction({
        overlayOpen: true,
        outputOpen: true,
        previewVisible: true,
        kind: "snips",
        inTask: true,
      }),
    ).toBe("close-overlay");

    expect(
      resolveCloseAction({
        overlayOpen: false,
        outputOpen: true,
        previewVisible: true,
        kind: "local",
        inTask: false,
      }),
    ).toBe("close-output");

    expect(
      resolveCloseAction({
        overlayOpen: false,
        outputOpen: false,
        previewVisible: true,
        kind: "local",
        inTask: false,
      }),
    ).toBe("close-preview");
  });

  test("returns to scratch from settings, keybindings, snips, and tasks; hides window from scratch", () => {
    for (const kind of ["settings", "keybindings", "snips"] as const) {
      expect(
        resolveCloseAction({
          overlayOpen: false,
          outputOpen: false,
          previewVisible: false,
          kind,
          inTask: false,
        }),
      ).toBe("return-from-config");
    }

    expect(
      resolveCloseAction({
        overlayOpen: false,
        outputOpen: false,
        previewVisible: false,
        kind: "local",
        inTask: true,
      }),
    ).toBe("exit-task");

    expect(
      resolveCloseAction({
        overlayOpen: false,
        outputOpen: false,
        previewVisible: false,
        kind: "local",
        inTask: false,
      }),
    ).toBe("hide-window");

    expect(
      resolveCloseAction({
        overlayOpen: false,
        outputOpen: false,
        previewVisible: false,
        kind: "cloud",
        inTask: false,
      }),
    ).toBe("hide-window");
  });
});
