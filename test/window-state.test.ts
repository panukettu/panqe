import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  DEFAULT_WINDOW_FRAME,
  loadWindowFrame,
  parseWindowFrame,
  saveWindowFrame,
} from "../src/bun/window-state";

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "panqe-winstate-"));
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe("window-state", () => {
  test("parseWindowFrame validates dimensions and optional coordinates", () => {
    expect(parseWindowFrame('{"x": 100.4, "y": 50.6, "width": 720, "height": 480}')).toEqual({
      x: 100,
      y: 51,
      width: 720,
      height: 480,
    });
    expect(parseWindowFrame('{"width": 500, "height": 400}')).toEqual({
      width: 500,
      height: 400,
    });
    expect(parseWindowFrame('{"width": 100, "height": 400}')).toBeUndefined();
    expect(parseWindowFrame("{bad")).toBeUndefined();
  });

  test("round-trips saved window frame and falls back to default when missing", () => {
    const file = join(dir, "nested/window-state.json");
    expect(loadWindowFrame(file)).toEqual(DEFAULT_WINDOW_FRAME);
    saveWindowFrame(file, { x: 40, y: 80, width: 820, height: 600 });
    expect(loadWindowFrame(file)).toEqual({ x: 40, y: 80, width: 820, height: 600 });
  });
});
