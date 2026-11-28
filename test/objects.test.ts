import { describe, expect, test } from "bun:test";
import { mergeDeep } from "../src/shared/objects";

describe("mergeDeep", () => {
  test("merges objects key by key; arrays and values replace", () => {
    expect(
      mergeDeep<unknown>(
        { a: 1, o: { x: 1, y: 2 }, list: [1, 2] },
        { o: { y: 3 }, list: [9], b: true },
      ),
    ).toEqual({ a: 1, o: { x: 1, y: 3 }, list: [9], b: true });
    expect(mergeDeep<unknown>({ o: { x: 1 } }, { o: false })).toEqual({ o: false });
  });
  test("leaves the base untouched and skips __proto__", () => {
    const base = { o: { x: 1 } };
    const merged = mergeDeep(base, JSON.parse('{"o": {"x": 2}, "__proto__": {"polluted": true}}'));
    expect(base).toEqual({ o: { x: 1 } });
    expect(merged).toEqual({ o: { x: 2 } });
    expect(Object.getPrototypeOf(merged)).toBe(Object.prototype);
  });
});
