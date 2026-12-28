import type { Point } from "../shared/sketch-format";

const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);

function farthest(points: Point[], from: Point) {
  let index = 0;
  let max = 0;
  for (const [i, p] of points.entries()) {
    const d = distance(p, from);
    if (d > max) {
      index = i;
      max = d;
    }
  }
  return index;
}

// Measure deviation in drawing order so doubling back along an edge counts as an error too.
function edgeError(
  points: Point[],
  start: number,
  end: number,
  a = points[start],
  b = points[end],
) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const length = dx * dx + dy * dy;
  let progress = 0;
  let error = 0;
  let index = start;
  for (let i = start; i <= end; i++) {
    const x = points[i].x - a.x;
    const y = points[i].y - a.y;
    const t = length ? (x * dx + y * dy) / length : 0;
    progress = Math.max(progress, Math.min(1, t));
    const d = Math.hypot(x - progress * dx, y - progress * dy);
    if (d > error) {
      index = i;
      error = d;
    }
  }
  return { error, index };
}

// Fit perpendicular axes to both pairs of opposite sides, preserving deliberate rotation.
function rectangle([a, b, c, d]: Point[]) {
  const cx = (a.x + b.x + c.x + d.x) / 4;
  const cy = (a.y + b.y + c.y + d.y) / 4;
  const ux = (b.x + c.x - a.x - d.x) / 4;
  const uy = (b.y + c.y - a.y - d.y) / 4;
  const vx = (c.x + d.x - a.x - b.x) / 4;
  const vy = (c.y + d.y - a.y - b.y) / 4;
  let angle = Math.atan2(uy, ux);
  if (Math.hypot(vx, vy) > Math.hypot(ux, uy)) angle = Math.atan2(-vx, vy);
  const axis = Math.round(angle / (Math.PI / 2)) * (Math.PI / 2);
  if (Math.abs(angle - axis) < 0.1) angle = axis;
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const w = ux * cos + uy * sin;
  const h = vy * cos - vx * sin;
  const at = (x: number, y: number) => ({
    x: cx + x * cos - y * sin,
    y: cy + x * sin + y * cos,
  });
  return [at(-w, -h), at(w, -h), at(w, h), at(-w, h)];
}

export function snapEdges(samples: Point[]) {
  const first = samples[0];
  const last = samples.at(-1)!;
  const gap = distance(first, last);
  if (gap >= 10 && edgeError(samples, 0, samples.length - 1).error <= Math.max(1.5, gap * 0.045))
    return [first, last];
  if (samples.length < 4) return;

  // Start at an extreme corner, even if the user started halfway along a side.
  const start = farthest(samples, first);
  const points = samples.slice(start).concat(samples.slice(0, start + 1));
  const opposite = farthest(points, points[0]);
  const diameter = distance(points[0], points[opposite]);
  if (diameter < 12 || gap > diameter * 0.22) return;
  const tolerance = diameter * 0.065;
  const cuts = [0, opposite, samples.length];
  // Split at the worst-fitting point until we have a triangle or a quadrilateral.
  while (cuts.length < 5) {
    let worst = { error: 0, index: 0 };
    for (let i = 1; i < cuts.length; i++) {
      const edge = edgeError(points, cuts[i - 1], cuts[i]);
      if (edge.error > worst.error) worst = edge;
    }
    if (worst.error <= tolerance) break;
    cuts.push(worst.index);
    cuts.sort((a, b) => a - b);
  }
  if (cuts.length < 4) return;
  const corners = cuts.slice(0, -1).map((i) => points[i]);
  const shape = corners.length === 4 ? rectangle(corners) : corners;
  for (const [i, a] of shape.entries()) {
    const b = shape[(i + 1) % shape.length];
    if (distance(a, b) < diameter * 0.12) return;
    if (edgeError(points, cuts[i], cuts[i + 1], a, b).error > tolerance) return;
  }
  return shape;
}
