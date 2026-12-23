import { expect, test } from "bun:test";
import { readSketch, writeSketch } from "../src/mainview/sketch-format";

test("a drawing reopens with editable strokes and literal label text", () => {
  const marks = [
    { color: "#345678", width: 3, d: "M1 2 L3 4" },
    { color: "#112233", x: 41, y: 62, text: "A & B <script> → &lt;" },
  ];
  const svg = writeSketch(marks);
  expect(svg).toContain('xmlns="http://www.w3.org/2000/svg"');
  expect(svg).toContain("<path ");
  expect(svg).toContain("A &amp; B &lt;script&gt; → &amp;lt;");
  expect(readSketch(svg)).toEqual(marks);
});

test("unknown SVG stays in the source editor instead of losing content on the next stroke", () => {
  expect(
    readSketch(writeSketch([]).replace("</svg>", '<image href="photo.png"/>\n</svg>')),
  ).toBeUndefined();
});
