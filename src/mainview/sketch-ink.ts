import { getStroke, type Vec2 } from "perfect-freehand";
import type { Point, Stroke } from "../shared/sketch-format";
import { snapEdges } from "./sketch-snap";

export const pens = ["pen", "brush", "highlighter"] as const;
export type Sample = Point & { pressure?: number };
export type Ink = {
  tool: (typeof pens)[number];
  line?: string;
  samples: Sample[];
  width: number;
  color: string;
  smoothing: number;
  snap?: boolean;
};

const round = (n: number) => Math.round(n * 10) / 10;
const xy = ({ x, y }: Point) => `${round(x)} ${round(y)}`;
const midpoint = (a: Point, b: Point) => `${round((a.x + b.x) / 2)} ${round((a.y + b.y) / 2)}`;

function corner(a: Point, b: Point, c: Point) {
  const x = b.x - a.x,
    y = b.y - a.y;
  const dx = c.x - b.x,
    dy = c.y - b.y;
  if (x * x + y * y <= 2 && dx * dx + dy * dy <= 2) return false;
  return x * dx + y * dy < 0.3 * Math.hypot(x, y) * Math.hypot(dx, dy);
}

function smooth({ samples, width, smoothing }: Ink) {
  const { rx, ry } = loopBounds(samples);
  const spacing = Math.min(14, 6 + width / 2, Math.max(rx, ry) / 4) * 2 * smoothing;
  const weight = smoothing / (1 + 2 * smoothing);
  const points = [samples[0]];
  for (let i = 1; i < samples.length - 1; i++) {
    const last = points[points.length - 1];
    const p = samples[i];
    if (Math.hypot(p.x - last.x, p.y - last.y) >= spacing) points.push(p);
  }
  points.push(samples[samples.length - 1]);
  return points.map((b, i) => {
    const a = points[i - 1],
      c = points[i + 1];
    if (!a || !c || corner(a, b, c)) return b;
    return {
      x: b.x + weight * (a.x + c.x - 2 * b.x),
      y: b.y + weight * (a.y + c.y - 2 * b.y),
      pressure: b.pressure,
    };
  });
}

function centerline(points: Sample[], smoothing: boolean) {
  let d = `M${xy(points[0])}`;
  if (points.length === 1) return `${d} L${xy(points[0])}`;
  for (let i = 1; i < points.length; i++) {
    const b = points[i],
      c = points[i + 1];
    if (!smoothing || !c || corner(points[i - 1], b, c)) d += ` L${xy(b)}`;
    else d += ` Q${xy(b)} ${midpoint(b, c)}`;
  }
  return d;
}

function brushPressure(point: Sample, i: number, samples: Sample[]) {
  if (point.pressure !== undefined) return point;
  const a = samples[Math.max(0, i - 2)];
  const b = samples[Math.min(samples.length - 1, i + 2)];
  const down = (b.y - a.y) / Math.max(1, Math.hypot(b.x - a.x, b.y - a.y));
  return { ...point, pressure: 0.45 + 0.42 * down };
}

function outline(vertices: Vec2[]) {
  const points = vertices.map(([x, y]) => ({ x, y }));
  let d = `M${midpoint(points[points.length - 1], points[0])}`;
  for (let i = 0; i < points.length; i++) {
    d += ` Q${xy(points[i])} ${midpoint(points[i], points[(i + 1) % points.length])}`;
  }
  return d + " Z";
}

export function ellipsePath(start: Point, end: Point) {
  const cy = (start.y + end.y) / 2;
  const arc = `A${Math.abs(end.x - start.x) / 2} ${Math.abs(end.y - start.y) / 2} 0 1 0`;
  return `M${start.x} ${cy} ${arc} ${end.x} ${cy} ${arc} ${start.x} ${cy} Z`;
}

function loopBounds(samples: Sample[]) {
  let left = samples[0].x,
    right = left,
    top = samples[0].y,
    bottom = top;
  for (const { x, y } of samples) {
    left = Math.min(left, x);
    right = Math.max(right, x);
    top = Math.min(top, y);
    bottom = Math.max(bottom, y);
  }
  return {
    cx: (left + right) / 2,
    cy: (top + bottom) / 2,
    rx: (right - left) / 2,
    ry: (bottom - top) / 2,
  };
}

function span(samples: Sample[], angle: number) {
  const dx = Math.cos(angle),
    dy = Math.sin(angle);
  let min = Infinity,
    max = -Infinity;
  for (const { x, y } of samples) {
    const projection = x * dx + y * dy;
    min = Math.min(min, projection);
    max = Math.max(max, projection);
  }
  return max - min;
}

function roundLoop(samples: Sample[], { cx, cy, rx, ry }: ReturnType<typeof loopBounds>) {
  const first = samples[0],
    last = samples.at(-1)!;
  const gap = Math.hypot(first.x - cx, first.y - cy) - Math.hypot(last.x - cx, last.y - cy);
  if (Math.abs(gap) > (rx + ry) * 0.16) return false;
  let far = first,
    max = 0;
  for (const point of samples) {
    const distance = (point.x - cx) ** 2 + (point.y - cy) ** 2;
    if (distance < max) continue;
    max = distance;
    far = point;
  }
  // Measure along the longest radius and diagonals to catch rotated ovals and boxes.
  const axis = Math.atan2(far.y - cy, far.x - cx);
  const widths = [0, 1, 2, 3].map((i) => span(samples, axis + (i * Math.PI) / 4));
  return Math.max(...widths) <= Math.min(...widths) * 1.37;
}

function circlePath(samples: Sample[]) {
  if (samples.length < 6) return;
  const bounds = loopBounds(samples);
  const { cx, cy, rx, ry } = bounds;
  const radius = (rx + ry) / 2;
  if (radius < 4 || Math.abs(rx - ry) > radius * 0.34) return;

  let turn = 0;
  let travel = 0;
  let squaredError = 0;
  let prevX = samples[0].x - cx,
    prevY = samples[0].y - cy;
  let previousError = 0;
  for (const point of samples) {
    const x = point.x - cx,
      y = point.y - cy;
    const deviation = Math.hypot(x, y) / radius - 1;
    if (Math.abs(deviation) > 0.35) return;
    const angle = Math.atan2(prevX * y - prevY * x, prevX * x + prevY * y);
    if (Math.abs(angle) >= Math.PI / 2) return;
    turn += angle;
    travel += Math.abs(angle);
    // Weight by angle so lingering over one part of the loop doesn't skew the fit.
    const error = deviation * deviation;
    squaredError += (Math.abs(angle) * (previousError + error)) / 2;
    previousError = error;
    prevX = x;
    prevY = y;
  }
  const turns = Math.abs(turn) / (2 * Math.PI);
  if (turns < 0.82 || turns > 1.25) return;
  if (travel > 1.4 * 2 * Math.PI || Math.sqrt(squaredError / travel) > 0.15) return;
  if (!roundLoop(samples, bounds)) return;
  const r = Math.min(rx, ry);
  return ellipsePath({ x: cx - r, y: cy - r }, { x: cx + r, y: cy + r });
}

// Sweep a vertical rectangular nib along each segment. Keep every polygon clockwise
// in one SVG fill so turns and backtracking never leave holes or darken the ink.
function highlight(points: Point[], width: number) {
  const box = ({ x, y }: Point) => ({
    left: round(x - width / 6),
    right: round(x + width / 6),
    top: round(y - width / 2),
    bottom: round(y + width / 2),
  });
  let previous = box(points[0]);
  let d = "";
  // A tap stamps the nib in place.
  for (let i = points.length === 1 ? 0 : 1; i < points.length; i++) {
    const next = box(points[i]);
    const [a, b] = previous.left <= next.left ? [previous, next] : [next, previous];
    previous = next;
    if (a.left === b.left || a.top === b.top) {
      d += `M${a.left} ${Math.min(a.top, b.top)} H${b.right} V${Math.max(a.bottom, b.bottom)} H${a.left} Z`;
    } else if (a.top < b.top) {
      d += `M${a.left} ${a.top} H${a.right} L${b.right} ${b.top} V${b.bottom} H${b.left} L${a.left} ${a.bottom} Z`;
    } else {
      d += `M${a.left} ${a.top} L${b.left} ${b.top} H${b.right} V${b.bottom} L${a.right} ${a.bottom} H${a.left} Z`;
    }
  }
  return d;
}

export function inkStroke(ink: Ink, phase: "preview" | "finish" = "finish"): Stroke {
  const { tool, width, smoothing, samples } = ink;
  const color = tool === "highlighter" ? ink.color + "66" : ink.color;
  if (ink.snap && phase === "finish") {
    const edges = snapEdges(samples);
    if (tool === "highlighter" && edges?.length === 2) return { color, d: highlight(edges, width) };
    const d = edges
      ? centerline(edges, false) + (edges.length > 2 ? " Z" : "")
      : circlePath(samples);
    if (d) return { color, width, d };
  }
  if (tool === "pen" && ink.line) return { color, width, d: ink.line };
  const points = smoothing && samples.length > 2 ? smooth(ink) : samples;
  if (tool === "highlighter") return { color, d: highlight(points, width) };
  if (tool === "pen" || points.length === 1)
    return { color, width, d: centerline(points, smoothing > 0) };
  const vertices = getStroke(points.map(brushPressure), {
    size: width,
    thinning: 0.65,
    smoothing: 0.35,
    streamline: smoothing * 0.7,
    simulatePressure: false,
    end: { taper: points.length > 4 ? width * 1.6 : 0 },
    last: true,
  });
  return { color, d: outline(vertices) };
}
