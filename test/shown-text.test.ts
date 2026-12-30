import { expect, test } from "bun:test";
import { headLength, SHOWN_CHARS } from "../src/mainview/shown-text";

test("a long text is cut after the last line that fits", () => {
  expect(headLength("short")).toBe(5);
  expect(headLength("x".repeat(SHOWN_CHARS))).toBe(SHOWN_CHARS);
  expect(headLength("x".repeat(SHOWN_CHARS + 1))).toBe(SHOWN_CHARS);
  const lines = "123456789\n".repeat(SHOWN_CHARS);
  expect(lines.slice(0, headLength(lines + "x"))).toEndWith("9\n");
  expect(headLength(lines)).toBeWithin(SHOWN_CHARS - 10, SHOWN_CHARS + 1);
  // A short first line must not hide a long second one.
  expect(headLength("<!doctype html>\n" + "x".repeat(SHOWN_CHARS))).toBe(SHOWN_CHARS);
});
