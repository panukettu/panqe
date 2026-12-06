import { describe, expect, test } from "bun:test";
import { EditorSelection, EditorState } from "@codemirror/state";
import { toggleCheckboxInState, toggleInlineFormatInState } from "../src/mainview/editor";
import type { InlineFormatMarker } from "../src/shared/markdown-edit";

describe("toggleCheckboxInState", () => {
  const runToggle = (
    doc: string,
    selection: EditorSelection | { anchor: number; head?: number },
    readOnly = false,
  ) => {
    let state = EditorState.create({
      doc,
      selection,
      extensions: [EditorState.allowMultipleSelections.of(true), EditorState.readOnly.of(readOnly)],
    });
    const handled = toggleCheckboxInState({
      state,
      dispatch: (tr) => {
        state = tr.state;
      },
    });
    return { handled, state };
  };

  test("toggles existing checkboxes between unchecked and checked without disturbing cursor", () => {
    const checked = runToggle("- [ ] buy milk", EditorSelection.cursor(9));
    expect(checked.handled).toBe(true);
    expect(checked.state.doc.toString()).toBe("- [x] buy milk");
    expect(checked.state.selection.main.head).toBe(9);

    const unchecked = runToggle("- [x] buy milk", EditorSelection.cursor(9));
    expect(unchecked.state.doc.toString()).toBe("- [ ] buy milk");
    expect(unchecked.state.selection.main.head).toBe(9);

    const upper = runToggle("  * [X] nested", EditorSelection.cursor(10));
    expect(upper.state.doc.toString()).toBe("  * [ ] nested");
  });

  test("upgrades plain list items, plain lines, and blank lines into checkboxes", () => {
    const bullet = runToggle("  - item", EditorSelection.cursor(4));
    expect(bullet.state.doc.toString()).toBe("  - [ ] item");
    expect(bullet.state.selection.main.head).toBe(8);

    const ordered = runToggle("1. step", EditorSelection.cursor(3));
    expect(ordered.state.doc.toString()).toBe("1. [ ] step");
    expect(ordered.state.selection.main.head).toBe(7);

    const plain = runToggle("  call dentist", EditorSelection.cursor(2));
    expect(plain.state.doc.toString()).toBe("  - [ ] call dentist");
    expect(plain.state.selection.main.head).toBe(8);

    const blank = runToggle("  ", EditorSelection.cursor(2));
    expect(blank.state.doc.toString()).toBe("  - [ ] ");
    expect(blank.state.selection.main.head).toBe(8);

    const multiBlank = runToggle(
      "\n",
      EditorSelection.create([EditorSelection.cursor(0), EditorSelection.cursor(1)]),
    );
    expect(multiBlank.state.doc.toString()).toBe("- [ ] \n- [ ] ");
  });

  test("handles multi-line selections consistently and ignores blank lines in blocks", () => {
    const doc = "one\n\ntwo";
    const step1 = runToggle(doc, EditorSelection.range(0, doc.length));
    expect(step1.state.doc.toString()).toBe("- [ ] one\n\n- [ ] two");

    const step2 = runToggle(
      step1.state.doc.toString(),
      EditorSelection.range(0, step1.state.doc.length),
    );
    expect(step2.state.doc.toString()).toBe("- [x] one\n\n- [x] two");

    const step3 = runToggle(
      step2.state.doc.toString(),
      EditorSelection.range(0, step2.state.doc.length),
    );
    expect(step3.state.doc.toString()).toBe("- [ ] one\n\n- [ ] two");

    // Mixed checked/unchecked checks all remaining unchecked items first.
    const mixed = "- [x] done\n- [ ] todo";
    const checkedAll = runToggle(mixed, EditorSelection.range(0, mixed.length));
    expect(checkedAll.state.doc.toString()).toBe("- [x] done\n- [x] todo");
  });

  test("respects readOnly", () => {
    const ro = runToggle("- [ ] locked", EditorSelection.cursor(6), true);
    expect(ro.handled).toBe(false);
    expect(ro.state.doc.toString()).toBe("- [ ] locked");
  });
});

describe("toggleInlineFormatInState", () => {
  const runFormat = (
    doc: string,
    selection: EditorSelection | { anchor: number; head?: number },
    marker: InlineFormatMarker,
    readOnly = false,
  ) => {
    let state = EditorState.create({
      doc,
      selection,
      extensions: [EditorState.allowMultipleSelections.of(true), EditorState.readOnly.of(readOnly)],
    });
    const handled = toggleInlineFormatInState(marker)({
      state,
      dispatch: (tr) => {
        state = tr.state;
      },
    });
    return { handled, state };
  };

  test("wraps and unwraps selected text for bold, italic, and strikethrough", () => {
    const bold = runFormat("hello world", EditorSelection.range(6, 11), "**");
    expect(bold.handled).toBe(true);
    expect(bold.state.doc.toString()).toBe("hello **world**");
    expect(bold.state.selection.main).toMatchObject({ from: 8, to: 13 });

    const unbold = runFormat("hello **world**", EditorSelection.range(8, 13), "**");
    expect(unbold.state.doc.toString()).toBe("hello world");
    expect(unbold.state.selection.main).toMatchObject({ from: 6, to: 11 });

    // Selection including the markers themselves unwraps cleanly.
    const unboldOuter = runFormat("hello **world**", EditorSelection.range(6, 15), "**");
    expect(unboldOuter.state.doc.toString()).toBe("hello world");
    expect(unboldOuter.state.selection.main).toMatchObject({ from: 6, to: 11 });

    // Reversed selection preserves direction (anchor > head).
    const reversed = runFormat("hello world", EditorSelection.range(11, 6), "**");
    expect(reversed.state.doc.toString()).toBe("hello **world**");
    expect(reversed.state.selection.main).toMatchObject({ anchor: 13, head: 8 });

    const strike = runFormat("old text", EditorSelection.range(0, 8), "~~");
    expect(strike.state.doc.toString()).toBe("~~old text~~");
    expect(runFormat("~~old text~~", EditorSelection.range(2, 10), "~~").state.doc.toString()).toBe(
      "old text",
    );
  });

  test("handles outer whitespace, Cmd+L trailing newlines, and multi-paragraph selections", () => {
    const wrapped = runFormat("hello world now", EditorSelection.range(5, 12), "**");
    expect(wrapped.state.doc.toString()).toBe("hello **world** now");
    expect(wrapped.state.selection.main).toMatchObject({ from: 8, to: 13 });

    // Accidental spaces around already-formatted text unwrap rather than double-wrap.
    const unwrapPadded = runFormat("hello **world** now", EditorSelection.range(5, 16), "**");
    expect(unwrapPadded.state.doc.toString()).toBe("hello world now");
    expect(unwrapPadded.state.selection.main).toMatchObject({ from: 6, to: 11 });

    // Cmd+L selects the full line including its trailing newline; closing delimiter stays on line 1.
    const cmdL = runFormat("hello world\nnext line", EditorSelection.range(0, 12), "**");
    expect(cmdL.state.doc.toString()).toBe("**hello world**\nnext line");
    expect(cmdL.state.selection.main).toMatchObject({ from: 2, to: 13 });

    // Multi-paragraph selection across blank lines formats each paragraph separately.
    const multiPara = runFormat("first\n\nsecond", EditorSelection.range(0, 13), "**");
    expect(multiPara.state.doc.toString()).toBe("**first**\n\n**second**");
    const unwrapPara = runFormat(
      multiPara.state.doc.toString(),
      EditorSelection.range(0, multiPara.state.doc.length),
      "**",
    );
    expect(unwrapPara.state.doc.toString()).toBe("first\n\nsecond");
  });

  test("does not corrupt selections spanning multiple separate formatted runs", () => {
    const multiBold = runFormat("**foo** and **bar**", EditorSelection.range(0, 19), "**");
    expect(multiBold.state.doc.toString()).toBe("****foo** and **bar****");

    const multiItalic = runFormat("*foo* and *bar*", EditorSelection.range(0, 15), "*");
    expect(multiItalic.state.doc.toString()).toBe("**foo* and *bar**");

    const multiStrike = runFormat("~~foo~~ and ~~bar~~", EditorSelection.range(0, 19), "~~");
    expect(multiStrike.state.doc.toString()).toBe("~~~~foo~~ and ~~bar~~~~");

    // Nested bold inside italic still unwraps the outer italic cleanly.
    const nested = runFormat("*foo **bar** baz*", EditorSelection.range(0, 17), "*");
    expect(nested.state.doc.toString()).toBe("foo **bar** baz");
  });

  test("handles nested bold + italic (***word***) cleanly without corrupting markers", () => {
    const boldItalic = runFormat("**word**", EditorSelection.range(2, 6), "*");
    expect(boldItalic.state.doc.toString()).toBe("***word***");
    expect(boldItalic.state.selection.main).toMatchObject({ from: 3, to: 7 });

    const backToBold = runFormat("***word***", EditorSelection.range(3, 7), "*");
    expect(backToBold.state.doc.toString()).toBe("**word**");
    expect(backToBold.state.selection.main).toMatchObject({ from: 2, to: 6 });

    const backToItalic = runFormat("***word***", EditorSelection.range(3, 7), "**");
    expect(backToItalic.state.doc.toString()).toBe("*word*");
    expect(backToItalic.state.selection.main).toMatchObject({ from: 1, to: 5 });

    const plain = runFormat("*word*", EditorSelection.range(1, 5), "*");
    expect(plain.state.doc.toString()).toBe("word");
  });

  test("toggles word under cursor, ignores standalone hyphens, and toggles empty pairs", () => {
    const onWord = runFormat("say hello there", EditorSelection.cursor(6), "**");
    expect(onWord.state.doc.toString()).toBe("say **hello** there");
    expect(onWord.state.selection.main.head).toBe(8);

    const unwrapWord = runFormat("say **hello** there", EditorSelection.cursor(8), "**");
    expect(unwrapWord.state.doc.toString()).toBe("say hello there");
    expect(unwrapWord.state.selection.main.head).toBe(6);

    // Standalone bullet `-` is not treated as a word; inserts empty bold pair instead.
    const dash = runFormat("- item", EditorSelection.cursor(0), "**");
    expect(dash.state.doc.toString()).toBe("****- item");
    expect(dash.state.selection.main.head).toBe(2);

    const emptyPair = runFormat("say ", EditorSelection.cursor(4), "**");
    expect(emptyPair.state.doc.toString()).toBe("say ****");
    expect(emptyPair.state.selection.main.head).toBe(6);

    const clearEmptyPair = runFormat("say ****", EditorSelection.cursor(6), "**");
    expect(clearEmptyPair.state.doc.toString()).toBe("say ");
    expect(clearEmptyPair.state.selection.main.head).toBe(4);
  });

  test("handles multi-cursor, overlapping cursors combined with selections/empty pairs, and readOnly", () => {
    const multi = runFormat(
      "foo bar",
      EditorSelection.create([EditorSelection.cursor(1), EditorSelection.cursor(5)]),
      "**",
    );
    expect(multi.state.doc.toString()).toBe("**foo** **bar**");
    expect(multi.state.selection.ranges.map((r) => r.head)).toEqual([3, 11]);

    // Overlapping cursors at word start/end keep both cursors inside the formatted word.
    const wordEdges = runFormat(
      "hello",
      EditorSelection.create([EditorSelection.cursor(0), EditorSelection.cursor(5)]),
      "**",
    );
    expect(wordEdges.state.doc.toString()).toBe("**hello**");
    expect(wordEdges.state.selection.ranges.map((r) => r.head)).toEqual([2, 7]);

    // Overlapping cursors on word 1 do not corrupt a selection on word 2.
    const overlapPlusSelection = runFormat(
      "hello world",
      EditorSelection.create([
        EditorSelection.cursor(1),
        EditorSelection.cursor(3),
        EditorSelection.range(6, 11),
      ]),
      "**",
    );
    expect(overlapPlusSelection.state.doc.toString()).toBe("**hello** **world**");
    expect(overlapPlusSelection.state.selection.ranges.map((r) => [r.from, r.to])).toEqual([
      [3, 3],
      [5, 5],
      [12, 17],
    ]);

    // Overlapping cursors on word 1 do not corrupt an empty-pair cursor later on the line.
    const overlapPlusEmpty = runFormat(
      "hello   ",
      EditorSelection.create([
        EditorSelection.cursor(1),
        EditorSelection.cursor(3),
        EditorSelection.cursor(7),
      ]),
      "**",
    );
    expect(overlapPlusEmpty.state.doc.toString()).toBe("**hello**  **** ");
    expect(overlapPlusEmpty.state.selection.ranges.map((r) => r.head)).toEqual([3, 5, 13]);

    const ro = runFormat("hello", EditorSelection.range(0, 5), "**", true);
    expect(ro.handled).toBe(false);
    expect(ro.state.doc.toString()).toBe("hello");
  });
});
