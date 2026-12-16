import { describe, expect, test } from "bun:test";
import { EditorState } from "@codemirror/state";
import { toggleCheckboxInState } from "../src/mainview/editor";
import {
  checkboxParentChanges,
  LEGACY_TASKS_DIR,
  moveLegacyTaskFolder,
  TASKS_DIR,
  toggleSubtaskLineInMarkdown,
} from "../src/shared/tasks";

const doc = [
  "- [ ] parent",
  "  - [x] a",
  "  - [ ] b",
  "    - [ ] b1",
  "    - [ ] b2",
  "- [ ] other",
].join("\n");

describe("sub-task parents follow their children", () => {
  test("checking the last undone child checks every ancestor whose children are now all done", () => {
    const once = toggleSubtaskLineInMarkdown(doc, 4, true)!.content;
    expect(once.split("\n")[2]).toBe("  - [ ] b");
    const twice = toggleSubtaskLineInMarkdown(once, 5, true)!.content;
    expect(twice.split("\n")).toEqual([
      "- [x] parent",
      "  - [x] a",
      "  - [x] b",
      "    - [x] b1",
      "    - [x] b2",
      "- [ ] other",
    ]);
  });

  test("unchecking a child unchecks done ancestors", () => {
    const allDone = doc.replaceAll("[ ]", "[x]").replace("- [x] other", "- [ ] other");
    const undone = toggleSubtaskLineInMarkdown(allDone, 4, false)!.content.split("\n");
    expect(undone.slice(0, 4)).toEqual(["- [ ] parent", "  - [x] a", "  - [ ] b", "    - [ ] b1"]);
    expect(undone[5]).toBe("- [ ] other");
  });

  test("a non-checkbox line between parent and child cuts the link; fences are skipped", () => {
    const md = ["- [ ] p", "- plain", "  - [ ] c", "```", "- [ ] p2", "```"].join("\n");
    expect(checkboxParentChanges(md.replace("[ ] c", "[x] c"), [3])).toEqual([]);
    const fenced = ["- [ ] p", "  ```", "  - [ ] fake", "  ```", "  - [ ] c"].join("\n");
    expect(checkboxParentChanges(fenced.replace("[ ] c", "[x] c"), [5])).toEqual([
      { line: 1, done: true, mark: 3 },
    ]);
  });

  test("Opt+D in the editor flips parents in the same undoable change", () => {
    const text = "- [ ] p\n  - [x] a\n  - [ ] b";
    let state = EditorState.create({ doc: text, selection: { anchor: text.length - 1 } });
    toggleCheckboxInState({ state, dispatch: (tr) => (state = tr.state) });
    expect(state.doc.toString()).toBe("- [x] p\n  - [x] a\n  - [x] b");
    expect(state.selection.main.head).toBe(text.length - 1);
  });
});

describe("moveLegacyTaskFolder", () => {
  const tree = (dirs: string[]) => {
    const moves: string[] = [];
    return {
      moves,
      has: async (rel: string) => dirs.includes(rel),
      rename: async (from: string, to: string) => {
        moves.push(`${from}->${to}`);
      },
    };
  };

  test("moves todos/ to tasks/ only when tasks/ doesn't exist", async () => {
    const onlyOld = tree([LEGACY_TASKS_DIR]);
    expect(await moveLegacyTaskFolder(onlyOld)).toBe(true);
    expect(onlyOld.moves).toEqual([`${LEGACY_TASKS_DIR}->${TASKS_DIR}`]);
    const both = tree([LEGACY_TASKS_DIR, TASKS_DIR]);
    expect(await moveLegacyTaskFolder(both)).toBe(false);
    expect(both.moves).toEqual([]);
    expect(await moveLegacyTaskFolder(tree([]))).toBe(false);
  });
});
