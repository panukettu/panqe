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

export function inkStroke(ink: Ink): Stroke {
  const { tool, width, color, smoothing, samples } = ink;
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
