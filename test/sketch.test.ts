import { expect, test } from "bun:test";
import { readSketch, writeSketch } from "../src/shared/sketch-format";

const drawing = [
  {
    id: 1,
    name: "grid",
    locked: true,
    hidden: false,
    marks: [{ color: "#345678", width: 3, d: "M1 2 L3 4" }],
  },
  {
    id: 4,
    name: 'A & "B"',
    locked: false,
    hidden: true,
    marks: [{ color: "#112233", x: 41, y: 62, text: "A & B <script> → &lt;" }],
  },
];

test("SVG preserves layer order, visibility, locks and literal labels across formatting changes", () => {
  const svg = writeSketch(drawing);
  expect(svg).toContain('xmlns="http://www.w3.org/2000/svg"');
  expect(svg).toContain("<path ");
  expect(svg).toContain('display="none"');
  expect(svg).toContain("A &amp; B &lt;script&gt; → &amp;lt;");
  expect(readSketch(svg.replaceAll("\n", "\r\n").replaceAll("/>", " />"))).toEqual(drawing);
});

test("an existing flat sketch opens as a single layer", () => {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1200 800" width="1200" height="800" stroke-linecap="round" stroke-linejoin="round" font-family="sans-serif" font-size="32">
<rect width="100%" height="100%" fill="white"/>
<path fill="none" stroke="#345678" stroke-width="3" d="M1 2 L3 4"/>
</svg>`;
  expect(readSketch(svg)?.map((layer) => layer.marks)).toEqual([drawing[0].marks]);
});

test("unknown SVG stays in the source editor instead of losing content on the next stroke", () => {
  expect(
    readSketch(writeSketch(drawing).replace("</svg>", '<image href="photo.png"/>\n</svg>')),
  ).toBeUndefined();
  expect(
    readSketch(writeSketch(drawing).replace('data-panqe="1"', 'data-panqe="2"')),
  ).toBeUndefined();
});
