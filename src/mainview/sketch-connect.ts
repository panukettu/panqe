import type { Mark, Point, Stroke } from "../shared/sketch-format";

/** How far outside a shape's outline an arrow end still attaches, in canvas units. */
const reach = 14;

type Outline =
  | { center: Point; radius: Point }
  | {
      center: Point;
      /** Convex corners in drawing order. */
      corners: Point[];
    };
export type Link = { from?: Stroke; to?: Stroke };

const isStroke = (mark: Mark): mark is Stroke => "d" in mark;
const sub = (a: Point, b: Point) => ({ x: a.x - b.x, y: a.y - b.y });
const along = (a: Point, b: Point, t: number) => ({
  x: a.x + (b.x - a.x) * t,
  y: a.y + (b.y - a.y) * t,
});
const cross = (a: Point, b: Point) => a.x * b.y - a.y * b.x;
const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);

export function arrowPath(start: Point, end: Point, width: number) {
  const { x, y } = end;
  const angle = Math.atan2(y - start.y, x - start.x);
  const size = Math.min(16 + width, distance(start, end) / 2);
  const wings = [-0.5, 0.5].map(
    (offset) =>
      `${Math.round(x - size * Math.cos(angle + offset))} ${Math.round(y - size * Math.sin(angle + offset))}`,
  );
  return `M${start.x} ${start.y} L${x} ${y} M${wings[0]} L${x} ${y} L${wings[1]}`;
}

/** The outline of a closed box, ellipse, triangle or diamond. Ink and open lines have none. */
function outline({ d, width, offset = { x: 0, y: 0 } }: Stroke): Outline | undefined {
  if (width === undefined || d.length > 200 || !d.endsWith("Z")) return;
  const at = (x: number, y: number) => ({ x: x + offset.x, y: y + offset.y });
  const corners: Point[] = [];
  let radius: Point | undefined;
  let x = 0;
  let y = 0;
  for (const [, command, args] of d.matchAll(/([MLHVAQZ])([^MLHVAQZ]*)/g)) {
    const n = args.trim().split(/\s+/).map(Number);
    if (command === "Z") break;
    if (command === "Q" || (command === "M" && corners.length)) return;
    if (command === "A") {
      radius = { x: n[0], y: n[1] };
      [x, y] = n.slice(-2);
    } else if (command === "H") x = n[0];
    else if (command === "V") y = n[0];
    else [x, y] = n;
    corners.push(at(x, y));
  }
  if (corners.length < 3 || corners.some((p) => !Number.isFinite(p.x + p.y))) return;
  if (radius) {
    if (!(radius.x > 0 && radius.y > 0)) return;
    return { center: along(corners[0], corners[1], 0.5), radius };
  }
  const xs = corners.map((p) => p.x);
  const ys = corners.map((p) => p.y);
  const center = {
    x: (Math.min(...xs) + Math.max(...xs)) / 2,
    y: (Math.min(...ys) + Math.max(...ys)) / 2,
  };
  return { center, corners };
}

const edges = (corners: Point[]) =>
  corners.map((a, i) => [a, corners[(i + 1) % corners.length]] as const);

function inEllipse(p: Point, { center, radius }: { center: Point; radius: Point }, grow = 0) {
  return (
    Math.hypot((p.x - center.x) / (radius.x + grow), (p.y - center.y) / (radius.y + grow)) <= 1
  );
}

function contains(shape: Outline, p: Point) {
  if ("radius" in shape) return inEllipse(p, shape);
  const sides = edges(shape.corners).map(([a, b]) => cross(sub(b, a), sub(p, a)));
  return sides.every((side) => side >= 0) || sides.every((side) => side <= 0);
}

function near(shape: Outline, p: Point) {
  if ("radius" in shape) return inEllipse(p, shape, reach);
  return edges(shape.corners).some(([a, b]) => {
    const side = sub(b, a);
    const length = side.x ** 2 + side.y ** 2;
    const t = length ? ((p.x - a.x) * side.x + (p.y - a.y) * side.y) / length : 0;
    return distance(p, along(a, b, Math.max(0, Math.min(1, t)))) <= reach;
  });
}

function area(shape: Outline) {
  if ("radius" in shape) return Math.PI * shape.radius.x * shape.radius.y;
  return Math.abs(edges(shape.corners).reduce((sum, [a, b]) => sum + cross(a, b), 0)) / 2;
}

/** The shape an arrow end at `p` attaches to: the smallest around it, else the smallest nearby. */
function shapeAt(marks: readonly Mark[], p: Point, other?: Point): Stroke | undefined {
  let best: { mark: Stroke; inside: boolean; size: number } | undefined;
  for (const mark of marks) {
    const shape = isStroke(mark) && outline(mark);
    // An arrow drawn within a large shape belongs to what's inside, not to that shape.
    if (!shape || (other && contains(shape, other))) continue;
    const inside = contains(shape, p);
    if (!inside && !near(shape, p)) continue;
    const size = area(shape);
    if (best && (best.inside === inside ? best.size < size : best.inside)) continue;
    best = { mark, inside, size };
  }
  return best?.mark;
}

export function linkAt(marks: readonly Mark[], start: Point, end?: Point): Link {
  const from = shapeAt(marks, start, end);
  const to = end && shapeAt(marks, end, start);
  return from === to ? {} : { from, to };
}

/** Distance from a shape's center to its outline, toward `target`. */
function exit(shape: Outline, target: Point) {
  const { center } = shape;
  const length = distance(center, target);
  if (!length) return 0;
  const ray = sub(target, center);
  if ("radius" in shape) return length / Math.hypot(ray.x / shape.radius.x, ray.y / shape.radius.y);
  const hits = edges(shape.corners).flatMap(([a, b]) => {
    const side = sub(b, a);
    const slope = cross(ray, side);
    if (!slope) return [];
    const t = cross(sub(a, center), side) / slope;
    const along = cross(sub(a, center), ray) / slope;
    return t > 0 && along >= -1e-9 && along <= 1 + 1e-9 ? [t * length] : [];
  });
  return hits.length ? Math.min(...hits) : 0;
}

function route(start: Point, end: Point, arrow: Stroke, { from, to }: Link): Stroke {
  const width = arrow.width ?? 0;
  const source = from && outline(from);
  const target = to && outline(to);
  const a = source?.center ?? start;
  const b = target?.center ?? end;
  const length = distance(a, b);
  const first = source ? exit(source, b) : 0;
  const last = target ? exit(target, a) : 0;
  const span = length - first - last;
  const gap = (shape?: Stroke) => (shape ? ((shape.width ?? 0) + width) / 2 + 2 : 0);
  const startGap = gap(from);
  const endGap = gap(to);
  // Reserve two thirds of short spans for the arrow, sharing the rest between attached ends.
  const scale = Math.min(1, span / (3 * (startGap + endGap)));
  // Touching or overlapping shapes join at their centers.
  const inset = (edge: number, padding: number) => (span > 0 ? edge + padding * scale : 0);
  const at = (t: number) => {
    const p = length ? along(a, b, t / length) : a;
    return { x: Math.round(p.x), y: Math.round(p.y) };
  };
  const { offset: _, ...rest } = arrow;
  return {
    ...rest,
    d: arrowPath(at(inset(first, startGap)), at(length - inset(last, endGap)), width),
  };
}

/** An arrow from `start` to `end`, drawn between the outlines of the shapes it links. */
export const linkedArrow = (start: Point, end: Point, arrow: Stroke, link: Link): Stroke =>
  link.from || link.to ? route(start, end, arrow, link) : arrow;

/** Append an arrow attached to the shapes in `link`, giving them ids to refer to. */
export function addArrow(marks: readonly Mark[], arrow: Stroke, { from, to }: Link): Mark[] {
  let next = Math.max(
    0,
    ...marks.flatMap((m) => (isStroke(m) ? [m.id ?? 0, m.from ?? 0, m.to ?? 0] : [])),
  );
  const ids = new Map<Mark, number>();
  for (const shape of [from, to]) if (shape) ids.set(shape, shape.id ?? ++next);
  const linked = marks.map((mark) => {
    const id = ids.get(mark);
    return id === undefined || !isStroke(mark) || mark.id === id ? mark : { ...mark, id };
  });
  const connector = { ...arrow };
  if (from) connector.from = ids.get(from);
  if (to) connector.to = ids.get(to);
  return [...linked, connector];
}

/** Detach a connector so it can be moved on its own. */
export function detach(mark: Mark): Mark {
  if (!isStroke(mark)) return mark;
  const { from: _from, to: _to, ...rest } = mark;
  return rest;
}

/**
 * Redraw attached arrows after shapes moved. An end whose shape is gone stays where it was,
 * and ids nothing refers to are dropped. Unchanged marks keep their identity.
 */
export function reconnect(marks: Mark[]): Mark[] {
  const shapes = new Map<number, Stroke>();
  const used = new Set<number>();
  for (const mark of marks) {
    if (!isStroke(mark)) continue;
    if (mark.id !== undefined && !shapes.has(mark.id) && outline(mark)) shapes.set(mark.id, mark);
    for (const id of [mark.from, mark.to]) if (id !== undefined) used.add(id);
  }
  if (!used.size && !marks.some((mark) => isStroke(mark) && mark.id !== undefined)) return marks;
  return marks.map((mark) => {
    if (!isStroke(mark)) return mark;
    if (mark.id !== undefined && !used.has(mark.id)) {
      const { id: _, ...rest } = mark;
      return rest;
    }
    if (mark.from === undefined && mark.to === undefined) return mark;
    const from = mark.from === undefined ? undefined : shapes.get(mark.from);
    const to = mark.to === undefined ? undefined : shapes.get(mark.to);
    const line = /^M(\S+) (\S+) L(\S+) (\S+) M/.exec(mark.d)?.slice(1).map(Number);
    const plain = detach(mark) as Stroke;
    if (!line || line.some((n) => !Number.isFinite(n)) || (!from && !to)) return plain;
    const { x, y } = mark.offset ?? { x: 0, y: 0 };
    const next = route(
      { x: line[0] + x, y: line[1] + y },
      { x: line[2] + x, y: line[3] + y },
      plain,
      { from, to },
    );
    if (from && to && next.d === mark.d && !mark.offset) return mark;
    if (from) next.from = mark.from;
    if (to) next.to = mark.to;
    return next;
  });
}
