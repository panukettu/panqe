import { expect, test } from "bun:test";
import { inkStroke } from "../src/mainview/sketch-ink";
import { initialContent, readSketch, writeSketch } from "../src/shared/sketch-format";

const background = {
  id: 0,
  name: "Background",
  hidden: false,
  locked: false,
  background: "#143254",
  marks: [],
};
const layers = [
  background,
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
const drawing = { width: 1810, height: 920, layers };

test("SVG preserves layer order, visibility, locks and literal labels across formatting changes", () => {
  const svg = writeSketch(drawing);
  expect(svg).toContain('xmlns="http://www.w3.org/2000/svg"');
  expect(svg).toContain('viewBox="0 0 1810 920" width="1810" height="920"');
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
  expect(readSketch(svg)?.layers.map((layer) => layer.marks)).toEqual([[], layers[1].marks]);
});

test("unknown SVG stays in the source editor instead of losing content on the next stroke", () => {
  expect(
    readSketch(writeSketch(drawing).replace("</svg>", '<image href="photo.png"/>\n</svg>')),
  ).toBeUndefined();
  expect(
    readSketch(writeSketch(drawing).replace('data-panqe="2"', 'data-panqe="3"')),
  ).toBeUndefined();
});

test("the base layer owns the SVG fill and text uses Erisevka Term", () => {
  const svg = writeSketch({
    ...drawing,
    layers: [{ ...background, hidden: true }, ...layers.slice(1)],
  });
  expect(svg).toContain('font-family="Erisevka Term, Erisevka, monospace"');
  expect(svg).toContain(
    '<g id="layer-0" aria-label="Background" display="none">\n<rect width="100%" height="100%" fill="#143254"/>',
  );
  expect(svg).not.toContain('fill="white"');
  expect(readSketch(svg)?.layers[0]).toEqual({ ...background, hidden: true });
});

test("blank sketches follow the editor and retain a viewable SVG fill", () => {
  const doc = readSketch(initialContent("new.sketch.svg"))!;
  expect(doc.layers[0].followTheme).toBe(true);
  doc.layers[0].background = "#001122";
  const svg = writeSketch(doc);
  expect(svg).toContain('fill="#001122"');
  expect(readSketch(svg)?.layers[0].followTheme).toBe(true);
});

test("only untouched old white sheets adopt the theme, not a chosen white fill", () => {
  const doc = readSketch(initialContent("new.sketch.svg"))!;
  doc.layers[0].background = "#ffffff";
  doc.layers[0].followTheme = false;
  const white = writeSketch(doc);
  expect(readSketch(white)?.layers[0].background).toBe("#ffffff");
  const original = white.replace(' data-theme="false"', "");
  expect(readSketch(original)?.layers[0].followTheme).toBe(true);
});

test("existing layered files keep their paper when the lowest drawing layer is hidden", () => {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1200 800" width="1200" height="800" stroke-linecap="round" stroke-linejoin="round" font-family="sans-serif" font-size="32" data-panqe="1">
<rect width="100%" height="100%" fill="white"/>
<g id="layer-1" aria-label="notes" display="none">
<text fill="#112233" x="41" y="62">Idea</text>
</g>
</svg>`;
  const layers = readSketch(svg)?.layers;
  expect(layers?.[0].background).toBe("#ffffff");
  expect(layers?.[1]).toMatchObject({ name: "notes", hidden: true, marks: [{ text: "Idea" }] });
});

test("fills follow their layers when reordered, removed or drawn over with an ellipse", () => {
  const ellipse = { color: "#123456", width: 4, d: "M0 5 A9 5 0 1 0 18 5 A9 5 0 1 0 0 5 Z" };
  const top = { ...background, marks: [ellipse] };
  const bottom = { ...layers[1], background: "#567890" };
  const ordered = { ...drawing, layers: [bottom, top] };
  expect(readSketch(writeSketch(ordered))).toEqual(ordered);
  const transparent = { ...drawing, layers: [layers[1]] };
  expect(readSketch(writeSketch(transparent))).toEqual(transparent);
});

test("smooth ink and moved brush outlines reopen without adding a frame to labels", () => {
  const ink = {
    samples: Array.from({ length: 50 }, (_, i) => ({ x: 5 + i * 4, y: 30 + (i % 2) * 2 })),
    width: 13,
    smoothing: 0.5,
    color: "#abcdef",
  };
  const marks = [
    inkStroke({ ...ink, tool: "pen" }),
    { ...inkStroke({ ...ink, tool: "brush" }), offset: { x: 7, y: -3 } },
    { color: "#abc123", x: 30, y: 90, text: "idea" },
  ];
  const doc = { ...drawing, layers: [{ ...layers[1], marks }] };
  const svg = writeSketch(doc);
  expect(svg).toMatch(/stroke-width="13" d="M5 30 Q.* L201 32"/);
  expect(svg).toMatch(/<path fill="#abcdef" d="M.* Z" transform="translate\(7 -3\)"\/>/);
  expect(svg).not.toMatch(/<rect|<foreignObject|<input/);
  expect(readSketch(svg)).toEqual(doc);
});

test("only a single near-circular loop at maximum smoothing saves as a circle", () => {
  const samples = Array.from({ length: 62 }, (_, i) => {
    const angle = (i * Math.PI) / 32;
    const radius = 50 + 3 * Math.sin(3 * angle);
    return {
      x: Math.round(100 + radius * Math.cos(angle)),
      y: Math.round(100 + radius * Math.sin(angle)),
    };
  });
  const ink = { tool: "pen" as const, samples, smoothing: 1, color: "#123456", width: 7 };
  const circle = inkStroke(ink);
  expect(circle.d).toMatch(/ A([\d.]+) \1 .* A\1 \1 .* Z$/);
  expect(circle).toMatchObject({ color: ink.color, width: ink.width });
  expect(inkStroke(ink, "preview").d).not.toContain("A");
  const brush = inkStroke({ ...ink, tool: "brush", samples: samples.toReversed() });
  expect(brush).toEqual(circle);
  const doc = { ...drawing, layers: [{ ...layers[1], marks: [circle] }] };
  expect(readSketch(writeSketch(doc))).toEqual(doc);
  expect(inkStroke({ ...ink, smoothing: 0.99 }).d).not.toContain("A");
  expect(inkStroke({ ...ink, samples: samples.slice(0, 49) }).d).not.toContain("A");
  expect(
    inkStroke({ ...ink, samples: samples.map((p) => ({ ...p, x: p.x * 1.5 })) }).d,
  ).not.toContain("A");
  expect(inkStroke({ ...ink, samples: [...samples, ...samples] }).d).not.toContain("A");
});
