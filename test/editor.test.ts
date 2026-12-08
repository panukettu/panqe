import { describe, expect, test } from "bun:test";
import { history, redo, undo } from "@codemirror/commands";
import { type ChangeSpec, EditorSelection, EditorState, Transaction } from "@codemirror/state";
import { indentUnit } from "@codemirror/language";
import {
  insertLineAbove,
  insertTabAtCursor,
  runOptionKeyFallback,
  versionHistory,
  versions,
} from "../src/mainview/editor";
import { parseShortcut } from "../src/shared/shortcut";
import { jsonLanguage, shellLanguage } from "../src/mainview/languages";
import { THEMES } from "../src/mainview/themes";
import { codemirrorTheme, resolveScope } from "../src/mainview/themes/codemirror";
import { THEME_IDS } from "../src/shared/themes";

describe("resolveScope", () => {
  const violet = THEMES["overload-violet"];
  test("the most specific matching rule wins, property by property", () => {
    expect(resolveScope(violet, ["source.ts", "keyword.control.flow.ts"]).color).toBe("#fb6394");
    expect(resolveScope(violet, ["source.ts", "string.quoted.double.ts"]).color).toBe("#fe8c7f");
    expect(resolveScope(violet, ["source.ts", "constant.numeric.decimal.ts"]).color).toBe(
      "#ffd06d",
    );
    expect(resolveScope(violet, ["source.ts", "variable.language.this.ts"])).toMatchObject({
      color: "#47b8ec",
      fontStyle: "italic",
    });
  });
  test("selectors with ancestors need those ancestors", () => {
    const param = ["source.ts", "meta.parameters.ts", "variable.parameter.ts"];
    expect(resolveScope(violet, param)).toMatchObject({ color: "#adffd4", fontStyle: "italic" });
    expect(resolveScope(violet, ["source.ts", "variable.parameter.ts"]).color).not.toBe("#adffd4");
    // "source.solidity …" rules don't apply to TypeScript.
    expect(resolveScope(violet, ["source.ts", "storage.type.function.ts"]).color).toBe("#ec86df");
  });
  test("every theme gives comments, strings and keywords a colour", () => {
    for (const id of THEME_IDS) {
      for (const scope of [
        "comment.line.double-slash.ts",
        "string.quoted.double.ts",
        "keyword.control.ts",
      ]) {
        expect(resolveScope(THEMES[id], ["source.ts", scope]).color).toMatch(/^#[0-9a-f]{3,8}$/i);
      }
    }
  });
  test("non-bold syntax tokens inherit editor fontWeight instead of resetting to normal", () => {
    const { styles } = codemirrorTheme(violet, { json: jsonLanguage, shell: shellLanguage });
    const rules = styles.map((style) => style.module?.getRules() ?? "").join("\n");
    expect(rules).not.toContain("font-weight: normal");
    expect(rules).toContain("font-weight: var(--panqe-font-weight, inherit)");
    expect(rules).toContain("font-weight: bold");
  });
});

describe("versions", () => {
  const start = () =>
    EditorState.create({ doc: "a", extensions: [history(), versions, versionHistory] });
  /** Run a history command on `state`, returning the new state. */
  const run = (state: EditorState, command: typeof undo) => {
    let next = state;
    command({ state, dispatch: (tr: Transaction) => (next = tr.state) });
    return next;
  };
  /** An edit at `time` ms: history joins adjacent edits less than 500 ms apart. */
  const edit = (state: EditorState, change: ChangeSpec, time: number) =>
    state.update({
      changes: change,
      userEvent: "input.type",
      annotations: Transaction.time.of(time),
    }).state;
  const append = (state: EditorState, insert: string, time: number) =>
    edit(state, { from: state.doc.length, insert }, time);

  test("every edit is a new version; undo and redo come back to earlier ones", () => {
    const saved = start();
    const id = saved.field(versions);
    const edited = append(saved, "b", 1000);
    expect(edited.field(versions)).not.toBe(id);
    const undone = run(edited, undo);
    expect(undone.doc.toString()).toBe("a");
    expect(undone.field(versions)).toBe(id);
    expect(run(undone, redo).field(versions)).toBe(edited.field(versions));
  });
  test("undo finds the save's version even when the same text came back in between", () => {
    const saved = start();
    const typed = append(saved, "b", 1000);
    // Backspace later: "a" again, as a separate history event with a new version.
    const erased = edit(typed, { from: 1, to: 2 }, 3000);
    expect(erased.doc.toString()).toBe("a");
    expect(erased.field(versions)).not.toBe(saved.field(versions));
    const once = run(erased, undo);
    expect(once.field(versions)).toBe(typed.field(versions));
    expect(run(once, undo).field(versions)).toBe(saved.field(versions));
  });
  test("edits joined into one undo event go back to the version before the first", () => {
    const saved = start();
    const typed = append(append(append(saved, "b", 1000), "c", 1100), "d", 1200);
    const undone = run(typed, undo);
    expect(undone.doc.toString()).toBe("a");
    expect(undone.field(versions)).toBe(saved.field(versions));
    expect(run(undone, redo).field(versions)).toBe(typed.field(versions));
  });
  test("typing the same text again is still a new version", () => {
    const state = start();
    const retyped = edit(append(state, "b", 1000), { from: 1, to: 2 }, 1100);
    expect(retyped.doc.toString()).toBe("a");
    expect(retyped.field(versions)).not.toBe(state.field(versions));
  });
});

describe("insertLineAbove", () => {
  test("opens one indented line per cursor line and undoes the edit in one step", () => {
    const original = EditorState.create({
      doc: "\tfirst\n  second",
      selection: EditorSelection.create(
        [EditorSelection.cursor(2), EditorSelection.cursor(4), EditorSelection.range(7, 12)],
        2,
      ),
      extensions: [EditorState.allowMultipleSelections.of(true), history()],
    });
    let state = original;
    const dispatch = (tr: Transaction) => {
      state = tr.state;
    };
    expect(insertLineAbove({ state, dispatch })).toBe(true);
    expect(state.doc.toString()).toBe("\t\n\tfirst\n  \n  second");
    expect(state.selection.ranges.map((r) => r.head)).toEqual([1, 11]);
    expect(state.selection.main.head).toBe(11);
    expect(undo({ state, dispatch })).toBe(true);
    expect(state.doc.eq(original.doc)).toBe(true);
    expect(state.selection.eq(original.selection)).toBe(true);
  });

  test("works in an empty document and respects read-only editors", () => {
    let state = EditorState.create();
    const dispatch = (tr: Transaction) => {
      state = tr.state;
    };
    expect(insertLineAbove({ state, dispatch })).toBe(true);
    expect(state.doc.toString()).toBe("\n");
    expect(state.selection.main.head).toBe(0);
    state = EditorState.create({ extensions: EditorState.readOnly.of(true) });
    expect(insertLineAbove({ state, dispatch })).toBe(false);
    expect(state.doc.length).toBe(0);
  });
});

describe("insertTabAtCursor", () => {
  const runTab = (
    doc: string,
    selection: EditorSelection | { anchor: number; head?: number },
    { tabSize = 2, insertSpaces = true, readOnly = false } = {},
  ) => {
    let state = EditorState.create({
      doc,
      selection,
      extensions: [
        EditorState.allowMultipleSelections.of(true),
        EditorState.tabSize.of(tabSize),
        indentUnit.of(insertSpaces ? " ".repeat(tabSize) : "\t"),
        EditorState.readOnly.of(readOnly),
      ],
    });
    const handled = insertTabAtCursor({
      state,
      dispatch: (tr) => {
        state = tr.state;
      },
    });
    return { handled, state };
  };

  test("inserts spaces aligned to the next tab stop at cursor instead of indenting line start", () => {
    const { handled, state } = runTab("b", EditorSelection.cursor(1), {
      tabSize: 2,
      insertSpaces: true,
    });
    expect(handled).toBe(true);
    expect(state.doc.toString()).toBe("b ");
    expect(state.selection.main.head).toBe(2);

    const aligned = runTab("ab", EditorSelection.cursor(2), { tabSize: 2, insertSpaces: true });
    expect(aligned.state.doc.toString()).toBe("ab  ");
    expect(aligned.state.selection.main.head).toBe(4);

    const fourSpace = runTab("b", EditorSelection.cursor(1), { tabSize: 4, insertSpaces: true });
    expect(fourSpace.state.doc.toString()).toBe("b   ");
    expect(fourSpace.state.selection.main.head).toBe(4);
  });

  test("inserts a literal tab at cursor when insertSpaces is false", () => {
    const { handled, state } = runTab("b", EditorSelection.cursor(1), {
      tabSize: 2,
      insertSpaces: false,
    });
    expect(handled).toBe(true);
    expect(state.doc.toString()).toBe("b\t");
    expect(state.selection.main.head).toBe(2);
  });

  test("indents selected lines when a selection is non-empty", () => {
    const { handled, state } = runTab("alpha\nbeta", EditorSelection.range(0, 10), {
      tabSize: 2,
      insertSpaces: true,
    });
    expect(handled).toBe(true);
    expect(state.doc.toString()).toBe("  alpha\n  beta");
  });

  test("handles multiple cursors independently and respects readOnly", () => {
    const multi = runTab(
      "b\nab",
      EditorSelection.create([EditorSelection.cursor(1), EditorSelection.cursor(4)]),
      { tabSize: 2, insertSpaces: true },
    );
    expect(multi.state.doc.toString()).toBe("b \nab  ");

    const ro = runTab("b", EditorSelection.cursor(1), { readOnly: true });
    expect(ro.handled).toBe(false);
    expect(ro.state.doc.toString()).toBe("b");
  });
});

describe("runOptionKeyFallback", () => {
  test("matches macOS Option+<letter> glyphs via event.code and prevents typing the glyph", () => {
    let ran = 0;
    let prevented = false;
    const handled = runOptionKeyFallback(
      [
        {
          shortcut: parseShortcut("Opt+D"),
          run: () => {
            ran += 1;
            return true;
          },
        },
        {
          shortcut: parseShortcut("Opt+Shift+E"),
          run: () => {
            ran += 10;
            return true;
          },
        },
      ],
      {
        altKey: true,
        shiftKey: false,
        ctrlKey: false,
        metaKey: false,
        key: "∂",
        code: "KeyD",
        preventDefault: () => {
          prevented = true;
        },
      },
      null,
    );
    expect(handled).toBe(true);
    expect(ran).toBe(1);
    expect(prevented).toBe(true);

    // Dead keys on macOS (e.g. Opt+Shift+E) also match by physical code.
    let deadPrevented = false;
    const deadHandled = runOptionKeyFallback(
      [
        {
          shortcut: parseShortcut("Opt+Shift+E"),
          run: () => {
            ran += 10;
            return true;
          },
        },
      ],
      {
        altKey: true,
        shiftKey: true,
        ctrlKey: false,
        metaKey: false,
        key: "Dead",
        code: "KeyE",
        preventDefault: () => {
          deadPrevented = true;
        },
      },
      null,
    );
    expect(deadHandled).toBe(true);
    expect(ran).toBe(11);
    expect(deadPrevented).toBe(true);
  });

  test("ignores unbound Option combinations (preserving Nordic/European special characters)", () => {
    let prevented = false;
    const handled = runOptionKeyFallback(
      [{ shortcut: parseShortcut("Opt+D"), run: () => true }],
      {
        altKey: true,
        shiftKey: false,
        ctrlKey: false,
        metaKey: false,
        key: "@",
        code: "Digit2",
        preventDefault: () => {
          prevented = true;
        },
      },
      null,
    );
    expect(handled).toBe(false);
    expect(prevented).toBe(false);
  });
});
