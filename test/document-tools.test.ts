import { expect, test } from "bun:test";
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
