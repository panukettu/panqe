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

test("pasted screenshots retain their position and size and only embed raster data", () => {
  const href = "data:image/png;base64,iVBORw0KGgo=";
  const image = { href, x: 40, y: 80, width: 640, height: 360 };
  const doc = { ...drawing, layers: [{ ...layers[1], marks: [image, ...layers[1].marks] }] };
  const svg = writeSketch(doc);
  expect(readSketch(svg)).toEqual(doc);
  expect(readSketch(svg.replace(href, "photo.png"))).toBeUndefined();
  expect(readSketch(svg.replace("image/png", "image/svg+xml"))).toBeUndefined();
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

test("a rectangular highlighter nib stays translucent through preview, snapping and SVG reload", () => {
  const ink = {
    tool: "highlighter" as const,
    color: "#ffea00",
    width: 24,
    smoothing: 0.5,
    samples: [
      { x: 10, y: 20 },
      { x: 60, y: 22 },
      { x: 110, y: 20 },
    ],
  };
  const marks = [
    inkStroke(ink, "preview"),
    inkStroke({ ...ink, smoothing: 0 }),
    inkStroke({ ...ink, snap: true }),
  ];
  for (const mark of marks) {
    expect(mark.color).toBe("#ffea0066");
    expect(mark.width).toBeUndefined();
  }
  expect(marks[2].d).toBe("M6 8 H114 V32 H6 Z");
  const start = ink.samples[0];
  expect(inkStroke({ ...ink, samples: [start] }).d).toBe("M6 8 H14 V32 H6 Z");
  expect(inkStroke({ ...ink, samples: [start, { x: 10, y: 80 }] }).d).toBe("M6 8 H14 V92 H6 Z");
  const doc = { ...drawing, layers: [{ ...layers[1], marks }] };
  expect(readSketch(writeSketch(doc))).toEqual(doc);
});

test("smooth ink and moved brush outlines reopen without adding a frame to labels", () => {
  const ink = {
    samples: Array.from({ length: 50 }, (_, i) => ({ x: 5 + i * 4, y: 30 + (i % 2) * 2 })),
    width: 13.5,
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
  expect(svg).toMatch(/stroke-width="13\.5" d="M5 30 Q.* L201 32"/);
  expect(svg).toMatch(/<path fill="#abcdef" d="M.* Z" transform="translate\(7 -3\)"\/>/);
  expect(svg).not.toMatch(/<rect|<foreignObject|<input/);
  expect(readSketch(svg)).toEqual(doc);
});

test("smoothing keeps small loops visible and softens one-pixel steps", () => {
  const ink = { tool: "pen" as const, color: "#123456", width: 4 };
  const samples = Array.from({ length: 33 }, (_, i) => ({
    x: Math.round(30 + 8 * Math.cos((i * Math.PI) / 16)),
    y: Math.round(30 + 8 * Math.sin((i * Math.PI) / 16)),
  }));
  const draft = inkStroke({ ...ink, samples, smoothing: 1 }, "preview");
  expect(draft.d).toContain("Q");
  const steps = [
    { x: 0, y: 0 },
    { x: 1, y: 0 },
    { x: 1, y: 1 },
    { x: 2, y: 1 },
  ];
  expect(inkStroke({ ...ink, samples: steps, smoothing: 0.05 }).d).toContain("Q");
});

test("quick loops snap despite a gap or overshoot and squares retain corners", () => {
  const ink = { tool: "pen" as const, snap: true, smoothing: 1, color: "#123456", width: 4 };
  const quick = [
    { x: 157, y: 102 },
    { x: 129, y: 142 },
    { x: 74, y: 138 },
    { x: 43, y: 95 },
    { x: 75, y: 53 },
    { x: 132, y: 63 },
  ];
  expect(inkStroke({ ...ink, samples: quick }).d).toContain("A");
  const overshoot = [...quick, { x: 164, y: 104 }, { x: 133, y: 148 }];
  expect(inkStroke({ ...ink, samples: overshoot }).d).toContain("A");
  const square = [
    { x: 0, y: 0 },
    { x: 50, y: 0 },
    { x: 100, y: 0 },
    { x: 100, y: 50 },
    { x: 100, y: 100 },
    { x: 50, y: 100 },
    { x: 0, y: 100 },
    { x: 0, y: 50 },
    { x: 0, y: 0 },
  ];
  expect(inkStroke({ ...ink, samples: square }).d).toMatch(/^M[^LQ]+(?: L[^LQ]+){3} Z$/);
});

test("tilted boxes retain their rotation while tilted ovals and spirals stay freehand", () => {
  const ink = { tool: "pen" as const, snap: true, smoothing: 1, color: "#123456", width: 4 };
  for (const shape of ["box", "oval", "spiral"]) {
    const samples = Array.from({ length: 81 }, (_, i) => {
      const angle = (i * Math.PI) / 40;
      const radius = shape === "spiral" ? 40 + i / 4 : 50;
      const scale =
        shape === "box" ? Math.max(Math.abs(Math.cos(angle)), Math.abs(Math.sin(angle))) : 1;
      const x = (radius * Math.cos(angle) * (shape === "oval" ? 1.5 : 1)) / scale;
      const y = (radius * Math.sin(angle)) / scale;
      const tilt = Math.PI / 8;
      return {
        x: Math.round(100 + x * Math.cos(tilt) - y * Math.sin(tilt)),
        y: Math.round(100 + x * Math.sin(tilt) + y * Math.cos(tilt)),
      };
    });
    const stroke = inkStroke({ ...ink, samples });
    if (shape === "box") {
      expect(stroke.d).toMatch(/^M[^LQ]+(?: L[^LQ]+){3} Z$/);
      const [x, y, x2, y2] = stroke.d.match(/-?[\d.]+/g)!.map(Number);
      expect(Math.abs(x - x2)).toBeGreaterThan(30);
      expect(Math.abs(y - y2)).toBeGreaterThan(30);
    } else expect(stroke).toEqual(inkStroke({ ...ink, samples, snap: false }));
  }
});

test("both pens snap rough lines and closed polygons only on release, independent of smoothing", () => {
  const shapes = [
    {
      points: [
        [10, 50],
        [40, 52],
        [70, 48],
        [100, 51],
        [130, 50],
      ],
      path: "M10 50 L130 50",
    },
    {
      points: [
        [10, 20],
        [40, 47],
        [70, 66],
        [100, 90],
      ],
      path: "M10 20 L100 90",
    },
    {
      points: [
        [49, 12],
        [105, 9],
        [107, 45],
        [104, 73],
        [55, 75],
        [8, 71],
        [9, 39],
        [10, 10],
        [45, 10],
      ],
      path: "M104.5 72 L9 72 L9 9.5 L104.5 9.5 Z",
    },
    {
      points: [
        [15, 88],
        [34, 52],
        [53, 12],
        [89, 51],
        [120, 90],
        [62, 91],
        [18, 87],
      ],
      path: "M120 90 L15 88 L53 12 Z",
    },
  ];
  for (const { points, path } of shapes) {
    const samples = points.map(([x, y]) => ({ x, y }));
    for (const tool of ["pen", "brush"] as const) {
      for (const smoothing of [0, 0.5, 1]) {
        const ink = { tool, samples, snap: true, smoothing, width: 5, color: "#123456" };
        const stroke = inkStroke(ink);
        expect(stroke).toEqual({ width: 5, color: ink.color, d: path });
        const draft = inkStroke(ink, "preview");
        expect(draft).toEqual(inkStroke({ ...ink, snap: false }));
        const doc = { ...drawing, layers: [{ ...layers[1], marks: [stroke] }] };
        expect(readSketch(writeSketch(doc))).toEqual(doc);
      }
    }
  }
});

test("a missed snap keeps the freehand stroke, including closed scribbles and backtracking", () => {
  for (const points of [
    [
      [0, 0],
      [1, 1],
      [1, 0],
      [0, 0],
    ],
    [
      [0, 0],
      [80, 1],
      [20, 1],
      [100, 0],
    ],
    [
      [0, 0],
      [50, 20],
      [100, 0],
    ],
    [
      [0, 0],
      [100, 0],
      [100, 80],
      [0, 80],
    ],
    [
      [0, 0],
      [100, 90],
      [0, 90],
      [100, 0],
      [0, 0],
    ],
    [
      [0, 0],
      [90, 0],
      [90, 90],
      [0, 90],
      [0, 0],
      [90, 0],
      [90, 90],
      [0, 90],
      [0, 0],
    ],
  ]) {
    const samples = points.map(([x, y]) => ({ x, y }));
    for (const tool of ["pen", "brush"] as const) {
      const ink = { tool, samples, smoothing: 1, color: "#123456", width: 4 };
      expect(inkStroke({ ...ink, snap: true })).toEqual(inkStroke(ink, "preview"));
    }
  }
});

test("only a single near-circular loop snaps to a circle and smoothing is independent", () => {
  const samples = Array.from({ length: 62 }, (_, i) => {
    const angle = (i * Math.PI) / 32;
    const radius = 50 + 3 * Math.sin(3 * angle);
    return {
      x: Math.round(100 + radius * Math.cos(angle)),
      y: Math.round(100 + radius * Math.sin(angle)),
    };
  });
  const ink = {
    tool: "pen" as const,
    samples,
    snap: true,
    smoothing: 1,
    color: "#123456",
    width: 7,
  };
  const circle = inkStroke(ink);
  expect(circle.d).toMatch(/ A([\d.]+) \1 .* A\1 \1 .* Z$/);
  expect(circle).toMatchObject({ color: ink.color, width: ink.width });
  expect(inkStroke(ink, "preview").d).not.toContain("A");
  const brush = inkStroke({ ...ink, tool: "brush", samples: samples.toReversed() });
  expect(brush).toEqual(circle);
  const doc = { ...drawing, layers: [{ ...layers[1], marks: [circle] }] };
  expect(readSketch(writeSketch(doc))).toEqual(doc);
  expect(inkStroke({ ...ink, smoothing: 0 }).d).toBe(circle.d);
  expect(inkStroke({ ...ink, snap: false }).d).toContain("Q");
  expect(inkStroke({ ...ink, samples: samples.slice(0, 49) }).d).not.toContain("A");
  expect(
    inkStroke({ ...ink, samples: samples.map((p) => ({ ...p, x: p.x * 1.5 })) }).d,
  ).not.toContain("A");
  expect(inkStroke({ ...ink, samples: [...samples, ...samples] }).d).not.toContain("A");
});
