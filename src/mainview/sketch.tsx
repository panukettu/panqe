import { useEffectEvent, useLayoutEffect, useRef, useState, type PointerEvent } from "react";
import {
  labelFont,
  labelSize,
  transform,
  viewBox,
  type Label,
  type Layer,
  type Mark,
  type Point,
  type Stroke,
  type Size,
  type SketchDocument,
} from "../shared/sketch-format";
import { clipboardImage, readClipboardImage } from "./clipboard";
import {
  addArrow,
  arrowPath,
  detach,
  linkAt,
  linkedArrow,
  reconnect,
  type Link,
} from "./sketch-connect";
import { ellipsePath, inkStroke, type Ink, type Sample } from "./sketch-ink";
import { Layers } from "./sketch-layers";
import { Drawing, Shape } from "./sketch-marks";
import {
  colors,
  highlighterColors,
  History,
  Toolbar,
  type Brush,
  type Controls,
} from "./sketch-tools";

type Props = Controls & {
  doc: SketchDocument;
  onError: (error: unknown) => void;
  onChange: (doc: SketchDocument, action: string) => void;
};

type ShapeDrag = {
  color: string;
  width: number;
  tool: Exclude<Brush["tool"], Ink["tool"] | "move" | "eraser" | "text">;
};
type InkDrag = Ink & { frame?: number };
type Drag = { id: number; start: Point; reach: Point } & (InkDrag | ShapeDrag);
type Move = {
  id: number;
  start: Point;
  index: number;
  min: Point;
  reach: Point;
  group: SVGGElement;
};
type Editing = { label: Label; index?: number };
type CanvasEvent = PointerEvent<SVGSVGElement>;

function point(
  sample: globalThis.PointerEvent,
  inverse: DOMMatrix,
  { width, height }: Size,
): Point {
  const pos = new DOMPoint(sample.clientX, sample.clientY).matrixTransform(inverse);
  return {
    x: Math.round(Math.max(0, Math.min(width, pos.x))),
    y: Math.round(Math.max(0, Math.min(height, pos.y))),
  };
}

function path({ start, tool, width }: Drag, { x, y }: Point) {
  const from = `M${start.x} ${start.y}`;
  if (tool === "box") return `${from} H${x} V${y} H${start.x} Z`;
  const cx = (start.x + x) / 2;
  const cy = (start.y + y) / 2;
  if (tool === "ellipse") return ellipsePath(start, { x, y });
  if (tool === "triangle") return `M${cx} ${start.y} L${x} ${y} H${start.x} Z`;
  if (tool === "diamond") return `M${cx} ${start.y} L${x} ${cy} L${cx} ${y} L${start.x} ${cy} Z`;
  const end = `L${x} ${y}`;
  if (tool === "line") return `${from} ${end}`;
  return arrowPath(start, { x, y }, width);
}

type LabelProps = { width: number; at: Label; onFinish: (text: string) => void };

function LabelInput({ width, at, onFinish }: LabelProps) {
  return (
    <foreignObject x={at.x} y={at.y - labelSize} width={width - at.x} height="40">
      <input
        autoFocus
        aria-label="sketch label"
        defaultValue={at.text}
        onFocus={(e) => e.currentTarget.select()}
        style={{ color: at.color, fontSize: labelSize, fontFamily: labelFont }}
        onBlur={(e) => onFinish(e.currentTarget.value)}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing) return;
          if (e.key === "Escape") e.currentTarget.value = "";
          if (e.key === "Enter" || e.key === "Escape") e.currentTarget.blur();
        }}
      />
    </foreignObject>
  );
}

export function finishSketchInput() {
  document.querySelector<HTMLInputElement>(".sketch input:focus")?.blur();
}

type CanvasProps = {
  layers: Layer[];
  fill?: string;
  size: Size;
  active: Layer;
  brush: Brush;
  grid: boolean;
  update: (marks: Mark[], action: string, reach?: Point) => void;
};

function validDrag(drag: Drag, end: Point) {
  if ("samples" in drag) return true;
  const { start, tool } = drag;
  const dx = Math.abs(start.x - end.x);
  const dy = Math.abs(start.y - end.y);
  return tool === "arrow" || tool === "line" ? Math.hypot(dx, dy) >= 3 : Math.min(dx, dy) >= 3;
}

function clampMove(delta: number, min: number, max: number) {
  return Math.max(Math.min(0, Math.ceil(min)), Math.min(Math.max(0, Math.floor(max)), delta));
}

function moveDelta({ start, min, reach }: Move, end: Point, size: Size) {
  return {
    x: clampMove(end.x - start.x, -min.x, size.width - reach.x),
    y: clampMove(end.y - start.y, -min.y, size.height - reach.y),
  };
}

function moveMark(mark: Mark, { x, y }: Point): Mark {
  if (!("d" in mark)) return { ...mark, x: mark.x + x, y: mark.y + y };
  return { ...mark, offset: { x: (mark.offset?.x ?? 0) + x, y: (mark.offset?.y ?? 0) + y } };
}

function move(
  current: Move,
  end: Point,
  props: CanvasProps,
  finish: boolean,
  follow: (marks: Mark[]) => void,
) {
  const { active, size, update } = props;
  const { index, group, reach } = current;
  const mark = active.marks[index];
  const delta = moveDelta(current, end, size);
  if (!finish) {
    group.dataset["moving"] = "true";
    group.style.translate = `${delta.x}px ${delta.y}px`;
    // The group's translation moves the shape itself; only its arrows need new paths.
    if ("d" in mark && mark.id !== undefined)
      follow(reconnect(active.marks.with(index, moveMark(mark, delta))).with(index, mark));
    return;
  }
  if (!delta.x && !delta.y) return;
  update(active.marks.with(index, detach(moveMark(mark, delta))), "move", {
    x: reach.x + delta.x,
    y: reach.y + delta.y,
  });
}

function inkSample(pos: Point, event: globalThis.PointerEvent): Sample {
  return event.pointerType === "pen" ? { ...pos, pressure: event.pressure } : pos;
}

function appendSample(drag: Drag & InkDrag, sample: globalThis.PointerEvent, pos: Point) {
  const previous = drag.samples[drag.samples.length - 1];
  if (previous.x === pos.x && previous.y === pos.y) return;
  if (drag.tool !== "brush" && !drag.smoothing) {
    drag.line ??= `M${previous.x} ${previous.y}`;
    drag.line += ` L${pos.x} ${pos.y}`;
  }
  drag.samples.push(inkSample(pos, sample));
  drag.reach = { x: Math.max(drag.reach.x, pos.x), y: Math.max(drag.reach.y, pos.y) };
}

function release(current: Drag | Move | null) {
  if (!current) return;
  if ("index" in current) {
    current.group.style.removeProperty("translate");
    delete current.group.dataset["moving"];
  } else if ("samples" in current && current.frame !== undefined)
    cancelAnimationFrame(current.frame);
}

function markIndex(target: EventTarget) {
  return Number((target as Element).closest("[data-mark]")?.getAttribute("data-mark"));
}

function startMove(
  e: CanvasEvent,
  start: Point,
  index: number,
  inverse: DOMMatrix,
  mark: Mark,
): Move {
  const group = (e.target as Element).closest<SVGGElement>("[data-mark]")!;
  const box = group.getBoundingClientRect();
  const min = new DOMPoint(box.left, box.top).matrixTransform(inverse);
  const reach = new DOMPoint(box.right, box.bottom).matrixTransform(inverse);
  if ("d" in mark) {
    const pad = (mark.width ?? 0) / 2;
    min.x -= pad;
    min.y -= pad;
    reach.x += pad;
    reach.y += pad;
  } else if ("text" in mark) {
    min.x = Math.min(min.x, mark.x);
    min.y = Math.min(min.y, mark.y - labelSize);
    reach.x = Math.max(reach.x, mark.x + 70);
  }
  group.setPointerCapture(e.pointerId);
  return { id: e.pointerId, start, index, min, reach, group };
}

function usePointer({ active, brush }: CanvasProps) {
  const [editing, edit] = useState<Editing>();
  const drag = useRef<Drag | Move | null>(null);
  const [preview, setPreview] = useState<Stroke>();
  const [following, follow] = useState<Mark[]>();
  const [link, setLink] = useState<Link>({});
  const target = (next: Link) =>
    setLink((old) => (old.from === next.from && old.to === next.to ? old : next));
  const reset = () => {
    release(drag.current);
    drag.current = null;
    setPreview(undefined);
    follow(undefined);
    target({});
  };
  useLayoutEffect(() => {
    window.addEventListener("blur", reset);
    return () => {
      window.removeEventListener("blur", reset);
      if (drag.current) reset();
    };
  }, [active.marks, active.hidden, active.locked]);
  const cancel = (e: CanvasEvent) => {
    if (drag.current?.id === e.pointerId) reset();
  };
  const doubleClick = (e: React.MouseEvent) => {
    if (active.locked || active.hidden || brush.tool !== "move") return;
    const index = markIndex(e.target);
    const mark = active.marks[index];
    if (mark && "text" in mark) edit({ label: mark, index });
  };
  return {
    editing,
    edit,
    drag,
    preview,
    setPreview,
    cancel,
    doubleClick,
    following,
    follow,
    link,
    target,
  };
}

function pointerDown(
  { active, brush, update, size }: CanvasProps,
  { editing, edit, drag }: ReturnType<typeof usePointer>,
) {
  return (e: CanvasEvent) => {
    if (!e.isPrimary || e.button !== 0 || drag.current || editing || active.locked || active.hidden)
      return;
    const index = markIndex(e.target);
    const mark = active.marks[index];
    const inverse = e.currentTarget.getScreenCTM()?.inverse();
    if (!inverse) return;
    const start = point(e.nativeEvent, inverse, size);
    const { tool, color, width } = brush;
    if (tool === "eraser") {
      if (mark) update(active.marks.toSpliced(index, 1), "erase");
      return;
    }
    if (tool === "text") {
      e.preventDefault();
      if (mark && "text" in mark) return edit({ label: mark, index });
      const label = {
        x: Math.min(start.x, size.width - 70),
        y: Math.max(labelSize, start.y),
        color,
        text: "",
      };
      return edit({ label });
    }
    if (tool === "move") {
      if (mark) drag.current = startMove(e, start, index, inverse, mark);
      return;
    }
    e.currentTarget.setPointerCapture(e.pointerId);
    const stroke = { id: e.pointerId, start, reach: start, color, width };
    if (tool === "pen" || tool === "brush" || tool === "highlighter") {
      const samples = [inkSample(start, e.nativeEvent)];
      const smoothing = brush.smoothing ? brush.smoothingLevel / 100 : 0;
      drag.current = { ...stroke, tool, samples, smoothing, snap: brush.snap };
    } else {
      drag.current = { ...stroke, tool };
    }
  };
}

function drawStroke(
  current: Drag,
  end: Point,
  props: CanvasProps,
  finish: boolean,
  preview: (stroke?: Stroke) => void,
  link: Link,
) {
  const { active, update } = props;
  if (!validDrag(current, end)) return preview();
  let stroke: Stroke;
  if ("samples" in current) {
    if (!finish) {
      current.frame ??= requestAnimationFrame(() => {
        current.frame = undefined;
        preview(inkStroke(current, "preview"));
      });
      return;
    }
    stroke = inkStroke(current, "finish");
  } else {
    current.reach = { x: Math.max(current.start.x, end.x), y: Math.max(current.start.y, end.y) };
    stroke = { color: current.color, width: current.width, d: path(current, end) };
    if (current.tool === "arrow") stroke = linkedArrow(current.start, end, stroke, link);
  }
  if (finish && (link.from || link.to))
    return update(addArrow(active.marks, stroke, link), "connect", current.reach);
  if (finish) update([...active.marks, stroke], current.tool, current.reach);
  else preview(stroke);
}

function useDrawing(props: CanvasProps) {
  const pointer = usePointer(props);
  const begin = pointerDown(props, pointer);
  const { editing, edit, drag, preview, setPreview, cancel, doubleClick } = pointer;
  const { following, follow, link, target } = pointer;
  const { active, brush, size } = props;
  const hover = (e: CanvasEvent) => {
    if (brush.tool !== "arrow" || active.locked || active.hidden) return;
    const inverse = e.currentTarget.getScreenCTM()?.inverse();
    if (!inverse) return;
    target(e.altKey ? {} : linkAt(active.marks, point(e.nativeEvent, inverse, size)));
  };
  const leave = () => {
    if (!drag.current) target({});
  };
  const endCapture = (e: CanvasEvent) => {
    const current = drag.current;
    if (!current || current.id !== e.pointerId) return;
    // Capture can end before pointerup. Keep the ink already drawn, without
    // adding a spurious last segment to the capture event's coordinates.
    if ("samples" in current && current.samples.length > 1)
      drawStroke(current, current.samples.at(-1)!, props, true, setPreview, {});
    cancel(e);
  };
  const draw = (e: CanvasEvent) => {
    const current = drag.current;
    if (!current) return hover(e);
    if (current.id !== e.pointerId) return;
    const finish = e.type === "pointerup";
    if (!finish && !e.buttons) return endCapture(e);
    const inverse = e.currentTarget.getScreenCTM()?.inverse();
    if (!inverse) return endCapture(e);
    const end = point(e.nativeEvent, inverse, props.size);
    if ("samples" in current) {
      const count = current.samples.length;
      for (const sample of e.nativeEvent.getCoalescedEvents?.() ?? [])
        appendSample(current, sample, point(sample, inverse, props.size));
      appendSample(current, e.nativeEvent, end);
      if (!finish && count === current.samples.length) return;
    }
    if ("index" in current) move(current, end, props, finish, follow);
    else {
      const arrow = current.tool === "arrow" && !e.altKey;
      const next = arrow ? linkAt(active.marks, current.start, end) : {};
      target(next);
      drawStroke(current, end, props, finish, setPreview, next);
    }
    if (finish) cancel(e);
  };
  return {
    editing,
    edit,
    preview,
    begin,
    draw,
    cancel,
    endCapture,
    doubleClick,
    following,
    link,
    leave,
  };
}

type StackProps = Pick<CanvasProps, "active" | "layers" | "fill"> & {
  tool: Brush["tool"];
  preview?: Stroke;
  editing?: number;
  following?: Mark[];
  link: Link;
};

/** Outlines of the shapes the arrow being drawn attaches to. */
function Targets({ link, marks }: { link: Link; marks: Mark[] }) {
  return [link.from, link.to].map(
    (shape, i) =>
      shape &&
      marks.includes(shape) && (
        <path
          key={i}
          className="sketch-target"
          d={shape.d}
          transform={transform(shape)}
          strokeWidth={(shape.width ?? 0) + 6}
        />
      ),
  );
}

function Stack(props: StackProps) {
  const { layers, active, preview, editing, tool, fill, following, link } = props;
  const hitArea = tool === "move" || tool === "eraser";
  return layers.map((layer) => {
    if (layer.hidden) return null;
    const draft = layer === active ? preview : undefined;
    const background = layer === active ? (fill ?? layer.background) : layer.background;
    return (
      <g
        key={layer.id}
        aria-label={layer.name}
        pointerEvents={layer === active && (hitArea || tool === "text") ? "auto" : "none"}
      >
        {background && <rect width="100%" height="100%" fill={background} pointerEvents="none" />}
        <Drawing
          marks={(layer === active && following) || layer.marks}
          hitArea={layer === active && hitArea}
          editing={layer === active ? editing : undefined}
        />
        {layer === active && tool === "arrow" && <Targets link={link} marks={layer.marks} />}
        {draft && <Shape mark={draft} />}
      </g>
    );
  });
}

function Canvas(props: CanvasProps) {
  const { active, layers, update, fill } = props;
  const drawing = useDrawing(props);
  const { editing, edit, preview, begin, draw, cancel, doubleClick } = drawing;
  const finish = (text: string) => {
    edit(undefined);
    if (!editing || !text.trim() || text === editing.label.text) return;
    if (editing.index !== undefined && active.marks[editing.index] !== editing.label) return;
    const label = { ...editing.label, text };
    const next =
      editing.index === undefined
        ? [...active.marks, label]
        : active.marks.with(editing.index, label);
    update(next, editing.index === undefined ? "text" : "edit text", {
      x: label.x + (text.length * labelSize) / 2,
      y: label.y,
    });
  };
  return (
    <div className="sketch-paper" data-tool={props.brush.tool} data-grid={props.grid || undefined}>
      <svg
        viewBox={viewBox(props.size)}
        preserveAspectRatio="xMinYMin meet"
        aria-label="drawing canvas"
        aria-disabled={active.locked || active.hidden}
        strokeLinecap="round"
        strokeLinejoin="round"
        data-transparent={!layers.some((l) => !l.hidden && l.background) || undefined}
        fontFamily={labelFont}
        fontSize={labelSize}
        onPointerDown={begin}
        onPointerMove={draw}
        onPointerUp={draw}
        onPointerCancel={cancel}
        onPointerLeave={drawing.leave}
        onLostPointerCapture={drawing.endCapture}
        onDoubleClick={doubleClick}
      >
        <Stack
          {...{ active, layers, preview, fill }}
          following={drawing.following}
          link={drawing.link}
          tool={props.brush.tool}
          editing={editing?.index}
        />
        {editing && <LabelInput width={props.size.width} at={editing.label} onFinish={finish} />}
      </svg>
    </div>
  );
}

function useCanvasSize({ width, height }: Size) {
  const ref = useRef<HTMLElement>(null);
  const [aspect, setAspect] = useState(width / height);
  useLayoutEffect(() => {
    const observer = new ResizeObserver(([{ contentRect }]) => {
      if (contentRect.width && contentRect.height)
        setAspect(contentRect.width / contentRect.height);
    });
    observer.observe(ref.current!);
    ref.current?.focus({ preventScroll: true });
    return () => observer.disconnect();
  }, []);
  const size = {
    width: Math.max(width, Math.round(height * aspect)),
    height: Math.max(height, Math.round(width / aspect)),
  };
  return { ref, size };
}

function editorColors() {
  const style = getComputedStyle(document.documentElement);
  return {
    background: style.getPropertyValue("--bg").trim(),
    ink: style.getPropertyValue("--fg").trim().slice(0, 7),
  };
}

function themedLayers(layers: Layer[], background: string) {
  return layers.map((layer) =>
    layer.followTheme && layer.background !== background ? { ...layer, background } : layer,
  );
}

function useSketchColors(doc: SketchDocument) {
  const [theme, setTheme] = useState(editorColors);
  useLayoutEffect(() => {
    const observer = new MutationObserver(() => setTheme(editorColors()));
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ["style"] });
    return () => observer.disconnect();
  }, []);
  const layers = themedLayers(doc.layers, theme.background);
  const [brush, setBrush] = useState<Brush>();
  // Switching to or from the highlighter swaps only color and width.
  const [otherInk, setOtherInk] = useState({ color: highlighterColors.yellow, width: 24 });
  const select = (next: Brush) => {
    if ((brush?.tool === "highlighter") === (next.tool === "highlighter")) return setBrush(next);
    setOtherInk({ color: next.color, width: next.width });
    setBrush({ ...next, ...otherInk });
  };
  const fill = layers.findLast((layer) => !layer.hidden && layer.background)?.background;
  const rgb = parseInt((fill ?? "#ffffff").slice(1, 7), 16);
  const light = (rgb >> 16) * 299 + ((rgb >> 8) & 255) * 587 + (rgb & 255) * 114 > 128000;
  const ink = light ? colors.ink : theme.ink;
  return {
    layers,
    background: theme.background,
    brush: brush ?? {
      tool: "pen" as const,
      color: ink,
      width: 4,
      smoothing: false,
      smoothingLevel: 50,
      snap: false,
    },
    select,
  };
}

function useActiveLayer(layers: Layer[]) {
  const available =
    layers.findLast((layer) => !layer.hidden && !layer.locked) ?? layers[layers.length - 1];
  const [selected, setSelected] = useState(available.id);
  const active = layers.find((layer) => layer.id === selected) ?? available;
  const disabled = active.locked || active.hidden;
  return { active, disabled, setSelected };
}

function useSketchPaste(
  { active, size, update }: Pick<CanvasProps, "active" | "size" | "update">,
  onError: Props["onError"],
) {
  // Decode asynchronously, then append to the latest marks on the same layer.
  const insert = useEffectEvent((image: Awaited<ReturnType<typeof readClipboardImage>>) => {
    const scale = Math.min(1, (size.width * 0.8) / image.width, (size.height * 0.8) / image.height);
    const width = Math.max(1, Math.round(image.width * scale));
    const height = Math.max(1, Math.round(image.height * scale));
    const x = Math.floor((size.width - width) / 2);
    const y = Math.floor((size.height - height) / 2);
    const mark = { x, y, width, height, href: image.url };
    update([...active.marks, mark], "paste image", { x: x + width, y: y + height });
  });
  const fail = useEffectEvent(onError);
  useLayoutEffect(() => {
    if (active.hidden || active.locked) return;
    const controller = new AbortController();
    const { signal } = controller;
    const onCanvas = ({ target, defaultPrevented }: Event) =>
      !defaultPrevented &&
      target instanceof Element &&
      (target === document.body || target.closest(".sketch")) &&
      !target.closest("input, textarea, select, [contenteditable=true]");
    // WKWebView disables the native Paste command on non-editable elements otherwise.
    window.addEventListener(
      "beforepaste",
      (event) => {
        if (onCanvas(event)) event.preventDefault();
      },
      { signal },
    );
    const paste = async (event: ClipboardEvent) => {
      if (!onCanvas(event)) return;
      const file = clipboardImage(event.clipboardData);
      if (!file) return;
      event.preventDefault();
      try {
        const image = await readClipboardImage(file);
        if (!signal.aborted) insert(image);
      } catch (error) {
        if (!signal.aborted) fail(error);
      }
    };
    window.addEventListener("paste", paste, { signal });
    return () => controller.abort();
  }, [active.id, active.hidden, active.locked]);
}

export function Sketch(props: Props) {
  const { doc, onChange } = props;
  const { ref, size } = useCanvasSize(doc);
  const { layers, background, brush, select } = useSketchColors(doc);
  const { active, disabled, setSelected } = useActiveLayer(layers);
  const [fill, previewFill] = useState<string>();
  useLayoutEffect(() => previewFill(undefined), [doc, active.id]);
  const canvas = { size, layers, active, fill };
  const update = (marks: Mark[], action: string, reach?: Point) => {
    if (disabled) return;
    const margin = Math.max(8, brush.width);
    onChange(
      {
        width: reach && reach.x + margin > doc.width ? size.width : doc.width,
        height: reach && reach.y + margin > doc.height ? size.height : doc.height,
        layers: layers.with(layers.indexOf(active), { ...active, marks: reconnect(marks) }),
      },
      action,
    );
  };
  useSketchPaste({ active, size, update }, props.onError);
  return (
    <section ref={ref} tabIndex={-1} className="sketch" aria-label="sketch">
      <div className="sketch-overlays">
        <aside className="sketch-panels">
          <Layers
            {...canvas}
            previewFill={previewFill}
            theme={background}
            onChange={(next, action) => onChange({ ...doc, layers: next }, action)}
            select={setSelected}
          />
          <History {...props} />
        </aside>
        <Toolbar
          {...props}
          brush={brush}
          select={select}
          disabled={disabled || !active.marks.length}
          clear={() => update([], "clear")}
        />
      </div>
      <Canvas key={active.id} {...canvas} brush={brush} update={update} grid={props.grid} />
    </section>
  );
}
