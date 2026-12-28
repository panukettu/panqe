import { expect, test } from "bun:test";
import {
  addArrow,
  arrowPath,
  detach,
  linkAt,
  linkedArrow,
  reconnect,
} from "../src/mainview/sketch-connect";
import { ellipsePath } from "../src/mainview/sketch-ink";
import {
  newLayer,
  readSketch,
  writeSketch,
  type Mark,
  type Point,
  type Stroke,
} from "../src/shared/sketch-format";

const ink = { color: "#123456", width: 4 };
const box = (x: number, y: number, size = 100): Stroke => ({
  ...ink,
  d: `M${x} ${y} H${x + size} V${y + size} H${x} Z`,
});
const draw = (marks: Mark[], start: Point, end: Point) => {
  const link = linkAt(marks, start, end);
  const arrow = { ...ink, d: arrowPath(start, end, ink.width) };
  return addArrow(marks, linkedArrow(start, end, arrow, link), link);
};
const ends = (mark: Mark) =>
  /^M(\S+) (\S+) L(\S+) (\S+)/
    .exec((mark as Stroke).d)!
    .slice(1)
    .map(Number);
const move = (marks: Mark[], index: number, offset: Point) =>
  reconnect(marks.with(index, { ...(marks[index] as Stroke), offset }));

test("an arrow between shapes stops at their outlines and follows either one", () => {
  const marks = draw([box(0, 0), box(300, 0)], { x: 80, y: 20 }, { x: 310, y: 90 });
  expect(marks).toMatchObject([{ id: 1 }, { id: 2 }, { from: 1, to: 2 }]);
  expect(ends(marks[2])).toEqual([106, 50, 294, 50]);
  const below = move(marks, 1, { x: -300, y: 300 });
  expect(ends(below[2])).toEqual([50, 106, 50, 294]);
  expect(below[0]).toBe(marks[0]);
  expect(reconnect(below)[2]).toBe(below[2]);
});

test("narrow gaps leave room for the arrow and moving back restores the original route", () => {
  const marks = draw([box(0, 0), box(113, 0)], { x: 50, y: 50 }, { x: 163, y: 50 });
  const [start, , end] = ends(marks[2]);
  expect(start).toBeGreaterThan(100);
  expect(end).toBeLessThan(113);
  expect(end - start).toBeGreaterThanOrEqual(8);
  const apart = move(marks, 1, { x: 100, y: 0 });
  expect(ends(apart[2])).toEqual([106, 50, 207, 50]);
  expect(move(apart, 1, { x: 0, y: 0 })[2]).toEqual(marks[2]);
  expect(reconnect(marks.slice(0, 2))).toEqual([box(0, 0), box(113, 0)]);
});

test("a short single attachment keeps the free end fixed in either direction", () => {
  const center = { x: 50, y: 50 };
  const free = { x: 107, y: 50 };
  for (const forward of [true, false]) {
    const marks = draw([box(0, 0)], forward ? center : free, forward ? free : center);
    const [start, , end] = ends(marks[1]);
    expect(forward ? end : start).toBe(free.x);
    expect(Math.abs(end - start)).toBeGreaterThanOrEqual(5);
    const apart = move(marks, 0, { x: -100, y: 0 });
    expect(ends(apart[1])).toEqual(forward ? [6, 50, 107, 50] : [107, 50, 6, 50]);
    expect(move(apart, 0, { x: 0, y: 0 })[1]).toEqual(marks[1]);
  }
});

test("ellipses, triangles and diamonds attach at their outlines", () => {
  const ellipse = { ...ink, d: ellipsePath({ x: 0, y: 0 }, { x: 100, y: 60 }) };
  const diamond = { ...ink, d: "M350 0 L400 30 L350 60 L300 30 Z" };
  const triangle = { ...ink, d: "M50 200 L100 300 H0 Z" };
  const marks = [ellipse, diamond, triangle];
  expect(ends(draw(marks, { x: 50, y: 30 }, { x: 350, y: 30 })[3])).toEqual([106, 30, 294, 30]);
  expect(ends(draw(marks, { x: 50, y: 30 }, { x: 50, y: 250 })[3])).toEqual([50, 66, 50, 194]);
});

test("ends attach near an outline, to the innermost shape, and otherwise stay free", () => {
  const outer = box(0, 0, 400);
  const inner = box(50, 50);
  const marks = [inner, outer, box(600, 100)];
  expect(linkAt(marks, { x: 100, y: 100 }, { x: 590, y: 150 })).toEqual({
    from: inner,
    to: marks[2] as Stroke,
  });
  // Drawn within the large box: only the shape inside it counts.
  expect(linkAt(marks, { x: 100, y: 100 }, { x: 300, y: 300 })).toEqual({
    from: inner,
    to: undefined,
  });
  expect(linkAt([inner], { x: 60, y: 60 }, { x: 120, y: 120 })).toEqual({
    from: undefined,
    to: undefined,
  });
  // Ink, brush outlines, lines and labels aren't shapes.
  const others: Mark[] = [
    { ...ink, d: "M0 0 L100 0 L100 100" },
    { color: "#123456", d: "M0 0 Q100 0 100 100 Q0 100 0 0 Z" },
    { color: "#123456", x: 0, y: 32, text: "idea" },
  ];
  expect(linkAt(others, { x: 50, y: 20 })).toEqual({ from: undefined, to: undefined });
});

test("erasing a shape leaves its end in place; the other end stays attached", () => {
  const marks = draw([box(0, 0), box(300, 0)], { x: 50, y: 50 }, { x: 350, y: 50 });
  const left = reconnect(marks.toSpliced(0, 1));
  expect(left[1]).not.toHaveProperty("from");
  expect(ends(left[1])).toEqual([106, 50, 294, 50]);
  expect(ends(move(left, 0, { x: 100, y: 0 })[1])).toEqual([106, 50, 394, 50]);
  const alone = reconnect(left.toSpliced(0, 1));
  expect(Object.keys(alone[0]).sort()).toEqual(["color", "d", "width"]);
  // Erasing the arrow clears ids nothing refers to, so the file is as before.
  expect(reconnect(marks.toSpliced(2, 1))).toEqual([box(0, 0), box(300, 0)]);
  expect(reconnect(marks.with(2, detach(marks[2])))[0]).not.toHaveProperty("id");
});

test("overlapping shapes keep a finite arrow that recovers when they separate", () => {
  const marks = draw([box(0, 0), box(300, 0)], { x: 50, y: 50 }, { x: 350, y: 50 });
  const same = move(marks, 1, { x: -300, y: 0 });
  expect(ends(same[2])).toEqual([50, 50, 50, 50]);
  expect((same[2] as Stroke).d).not.toContain("NaN");
  expect(ends(move(same, 1, { x: 0, y: 0 })[2])).toEqual([106, 50, 294, 50]);
});

test("connectors persist in the SVG as plain paths, and unattached drawings are unchanged", () => {
  const marks = draw([box(0, 0), box(300, 0)], { x: 50, y: 50 }, { x: 350, y: 50 });
  const moved = move(marks, 1, { x: 40, y: -7 });
  const doc = { width: 800, height: 600, layers: [{ ...newLayer(1), marks: moved }] };
  const svg = writeSketch(doc);
  expect(svg).toContain('transform="translate(40 -7)" data-id="2"/>');
  expect(svg).toContain(' data-from="1" data-to="2"/>');
  expect(readSketch(svg)).toEqual(doc);
  const plain = { ...doc, layers: [{ ...newLayer(1), marks: [box(0, 0)] }] };
  expect(writeSketch(plain)).not.toContain("data-id");
});
