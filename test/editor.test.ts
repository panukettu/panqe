import { describe, expect, test } from "bun:test";
import { history, redo, undo } from "@codemirror/commands";
import { type ChangeSpec, EditorState, Transaction } from "@codemirror/state";
import { versionHistory, versions } from "../src/mainview/editor";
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
