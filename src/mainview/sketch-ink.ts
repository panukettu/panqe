import { getStroke, type Vec2 } from "perfect-freehand";
import type { Point, Stroke } from "../shared/sketch-format";

export type Sample = Point & { pressure?: number };
export type Ink = {
  tool: "pen" | "brush";
  samples: Sample[];
  width: number;
  color: string;
  smoothing: number;
};

const round = (n: number) => Math.round(n * 10) / 10;
const xy = ({ x, y }: Point) => `${round(x)} ${round(y)}`;
const midpoint = (a: Point, b: Point) => `${round((a.x + b.x) / 2)} ${round((a.y + b.y) / 2)}`;

function corner(a: Point, b: Point, c: Point) {
  const x = b.x - a.x,
    y = b.y - a.y;
  const dx = c.x - b.x,
    dy = c.y - b.y;
  return x * dx + y * dy < 0.3 * Math.hypot(x, y) * Math.hypot(dx, dy);
}

function smooth({ samples, width, smoothing }: Ink) {
  const spacing = Math.min(14, 6 + width / 2) * 2 * smoothing;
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

function circlePath(samples: Sample[]) {
  if (samples.length < 8) return;
  const { cx, cy, rx, ry } = loopBounds(samples);
  const radius = (rx + ry) / 2;
  if (radius < 4 || Math.abs(rx - ry) > radius * 0.22) return;

  let turn = 0;
  let travel = 0;
  let squaredError = 0;
  let prevX = samples[0].x - cx,
    prevY = samples[0].y - cy;
  for (const point of samples) {
    const x = point.x - cx,
      y = point.y - cy;
    const deviation = Math.hypot(x, y) / radius - 1;
    if (Math.abs(deviation) > 0.24) return;
    const angle = Math.atan2(prevX * y - prevY * x, prevX * x + prevY * y);
    if (Math.abs(angle) > Math.PI / 3) return;
    turn += angle;
    travel += Math.abs(angle);
    squaredError += deviation * deviation;
    prevX = x;
    prevY = y;
  }
  // Allow a 30° gap or overshoot, but reject retraced loops.
  const revolution = 2 * Math.PI;
  if (Math.abs(Math.abs(turn) - revolution) > revolution / 12) return;
  if (travel > 1.3 * revolution || Math.sqrt(squaredError / samples.length) > 0.1) return;
  const r = Math.min(rx, ry);
  return ellipsePath({ x: cx - r, y: cy - r }, { x: cx + r, y: cy + r });
}

export function inkStroke(ink: Ink, phase: "preview" | "finish" = "finish"): Stroke {
  const { tool, width, color, smoothing, samples } = ink;
  if (smoothing === 1 && phase === "finish") {
    const d = circlePath(samples);
    if (d) return { color, width, d };
  }
  const points = smoothing && samples.length > 2 ? smooth(ink) : samples;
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
