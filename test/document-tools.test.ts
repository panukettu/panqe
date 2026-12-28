import { expect, test } from "bun:test";
import { applyCloudChange } from "../src/mainview/cloud-change";
import { createSaver } from "../src/mainview/saver";
import { clipboardImage } from "../src/mainview/clipboard";
import { parseTable, visibleRows, editCell } from "../src/shared/data-table";
import { imageSvg, readPastedImage, pastedName } from "../src/shared/pasted-image";
import { fillPrompt } from "../src/shared/templates";

test("Repeated fields are normalized, replacements are literal and missing fields survive", () => {
  const text = "{{ user }} / {{user}} {{missing}} {{empty}}";
  const values = new Map([
    ["user", "$&\n{{empty}}"],
    ["empty", ""],
  ]);
  expect(fillPrompt(text, values)).toBe("$&\n{{empty}} / $&\n{{empty}} {{missing}} ");
});
test("CSV handles multiline quotes, empty cells, BOM, trailing commas and CRLF", () => {
  const text = '\ufeffname,value,last\r\n"first, row","line\n""two""",\r\nsecond,,3\r\n';
  const table = parseTable(text, false);
  expect(table.columns).toEqual(["name", "value", "last"]);
  expect(table.rows.map((row) => row.map((cell) => cell!.value))).toEqual([
    ["first, row", 'line\n"two"', ""],
    ["second", "", "3"],
  ]);
  expect(editCell(text, table.rows[1]![1]!, 'x,"y"', false)).toBe(
    text.replace("second,,", 'second,"x,""y""",'),
  );
  expect(() => parseTable('x\n"open', false)).toThrow();
});
test("CSV detects the delimiter outside a quoted header and preserves decimal commas", () => {
  for (const delimiter of [";", "\t"]) {
    const header = '\ufeff"label,""a,b""\n,;\t"' + delimiter + "price\r\n";
    const source = header + "tea" + delimiter + "1,23\r\n";
    const table = parseTable(source, false);
    expect(table.columns).toEqual(['label,"a,b"\n,;\t', "price"]);
    const [label, price] = table.rows[0]!;
    expect(price!.value).toBe("1,23");
    expect(editCell(source, price!, "3,45", false)).toBe(source.replace("1,23", "3,45"));
    const input = "hot" + delimiter + "tea";
    const edited = editCell(source, label!, input, false);
    expect(edited).toBe(source.replace("tea", '"' + input + '"'));
    expect(parseTable(edited, false).rows[0]![0]!.value).toBe(input);
  }
  const comma = '"a;\t;",b\nx;y,z';
  expect(parseTable(comma, false).rows[0]![0]!.value).toBe("x;y");
});
test("JSON grid edits preserve large numbers, nested values, whitespace and sparse columns", () => {
  const text =
    '[ { "n": 123456789012345678901, "name": "a", "items": [ true, {"text":"a,b}"} ] }, {"name":"b","__proto__":42} ]';
  const t = parseTable(text, true);
  expect(t.columns).toEqual(["n", "name", "items", "__proto__"]);
  expect(t.rows[0]![2]!.value).toBe('[ true, {"text":"a,b}"} ]');
  expect(t.rows[1]![0]).toBeUndefined();
  expect(editCell(text, t.rows[0]![1]!, '"c"', true)).toBe(text.replace('"a"', '"c"'));
  expect(() => editCell(text, t.rows[0]![1]!, "c", true)).toThrow();
  expect(() => parseTable('[{"a":1,"a":2}]', true)).toThrow();
  expect(parseTable('[1,false,""]', true).rows.length).toBe(3);
  expect(parseTable('[[1,"foo"],[2,{}]]', true).rows[1]![1]!.value).toBe("{}");
});
test("Filtering and numeric sorting preserve source row identity", () => {
  const source = "name,price\npear,12\npea,2\napple,-2";
  const t = parseTable(source, false);
  const sort = { column: 1, descending: false };
  expect(visibleRows(t, "PeA", sort)).toEqual([1, 0]);
  expect(visibleRows(t, "", { ...sort, descending: true })).toEqual([0, 1, 2]);
  expect(editCell(source, t.rows[1]![1]!, "3", false)).toBe(source.replace("pea,2", "pea,3"));
});
test("Clipboard text wins over a raster file, including whitespace-only text", () => {
  const image = new File(["png"], "shot.png", { type: "image/png" });
  const data = (text: string) => ({
    files: [image],
    getData: (type: string) => (type === "text/plain" ? text : ""),
  });
  expect(clipboardImage(data("copied text"))).toBeUndefined();
  expect(clipboardImage(data(" "))).toBeUndefined();
  expect(clipboardImage(data(""))).toBe(image);
  expect(clipboardImage({ files: [image] })).toBe(image);
});
test("Image links stay relative and only raster bytes round-trip", () => {
  const name = "panqe-image-" + crypto.randomUUID() + ".svg";
  expect(pastedName.test(name)).toBe(true);
  expect(pastedName.test("../" + name)).toBe(false);
  const url = "data:image/png;base64,abcd";
  expect(readPastedImage(imageSvg(url, 300, 150))).toBe(url);
  expect(() => imageSvg(url, 0, 9)).toThrow();
  expect(() =>
    readPastedImage(imageSvg(url, 1, 1).replace("image/png", "image/svg+xml")),
  ).toThrow();
});

test("auto refresh protects an invalid JSON draft and explicit reload discards it even for identical text", () => {
  const path = "/cloud/r2/data.json";
  for (const content of ["[1]", "[2]"]) {
    const saver = createSaver({ write: async () => {}, onDirty: () => {}, onError: () => {} });
    let text = saver.show(path, "[1]");
    let draft: string | undefined = "invalid";
    let commits = 0;
    const table = {
      commit: () => {
        commits++;
        return false;
      },
      discard: () => {
        draft = undefined;
      },
    };
    const source = { text: () => text, version: () => 1 };
    const editor = {
      source: () => source,
      replace: (value: string | object) => {
        text = String(value);
      },
    };
    const change = { path, content, md5: "next" };
    expect(applyCloudChange(change, "auto", saver, editor, table)).toBe(false);
    expect(draft).toBe("invalid");
    expect(text).toBe("[1]");
    expect(applyCloudChange(change, "reload", saver, editor, table)).toBe(true);
    expect(commits).toBe(1);
    expect(draft).toBeUndefined();
    expect(text).toBe(content);
    expect(saver.isDirty(path)).toBe(false);
    expect(saver.isSaved(path, content)).toBe(true);
  }
});
