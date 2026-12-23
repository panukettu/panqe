import { memo, useRef, useState, type PointerEvent } from "react";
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
} from "../shared/sketch-format";
import { LayerBar } from "./sketch-layers";

const tools = ["pen", "box", "arrow", "text", "move", "eraser"] as const;
type Tool = (typeof tools)[number];
const colors = {
  ink: "#202737",
  white: "#ffffff",
  blue: "#2563cf",
  red: "#d53c45",
  green: "#088567",
  purple: "#8644bf",
};
type Props = {
  layers: Layer[];
  onChange: (layers: Layer[]) => void;
  onHistory: (action: "undo" | "redo") => void;
  onExit: () => void;
};

type Drag = { id: number; start: Point; stroke: Stroke; tool: "pen" | "box" | "arrow" };
type Move = { id: number; start: Point; index: number };
type Preview = { stroke: Stroke } | { marks: Mark[] };
type Editing = { label: Label; index?: number };
type CanvasEvent = PointerEvent<SVGSVGElement>;

function point(e: CanvasEvent, sample = e.nativeEvent): Point {
  const pos = new DOMPoint(sample.clientX, sample.clientY).matrixTransform(
    e.currentTarget.getScreenCTM()!.inverse(),
  );
  return {
    x: Math.round(Math.max(0, Math.min(1200, pos.x))),
    y: Math.round(Math.max(0, Math.min(800, pos.y))),
  };
}

function path({ start, tool, stroke }: Drag, { x, y }: Point) {
  const from = `M${start.x} ${start.y}`;
  if (tool === "box") return `${from} H${x} V${y} H${start.x} Z`;
  const end = `L${x} ${y}`;
  if (tool === "pen") return `${stroke.d} ${end}`;
  const angle = Math.atan2(y - start.y, x - start.x);
  const size = Math.min(16 + stroke.width, Math.hypot(y - start.y, x - start.x) / 2);
  const wings = [-0.5, 0.5].map(
    (offset) =>
      `${Math.round(x - size * Math.cos(angle + offset))} ${Math.round(y - size * Math.sin(angle + offset))}`,
  );
  return `${from} ${end} M${wings[0]} ${end} L${wings[1]}`;
}

function Shape({ mark }: { mark: Mark }) {
  if ("d" in mark)
    return <path fill="none" stroke={mark.color} strokeWidth={mark.width} d={mark.d} />;
  return (
    <text fill={mark.color} x={mark.x} y={mark.y}>
      {mark.text}
    </text>
  );
}

const Drawing = memo(function Drawing({ marks }: Pick<Layer, "marks">) {
  return marks.map((mark, i) => (
    <g key={i} data-mark={i} transform={"d" in mark ? transform(mark) : undefined}>
      <Shape mark={mark} />
      {"d" in mark && <path fill="none" d={mark.d} stroke="transparent" strokeWidth="16" />}
    </g>
  ));
});

type Brush = { tool: Tool; color: string; width: number };
type BrushProps = { brush: Brush; select: (brush: Brush) => void };

function Ink({ brush, select }: BrushProps) {
  return (
    <div className="sketch-ink">
      <input
        type="color"
        aria-label="foreground color"
        title="foreground color"
        value={brush.color}
        onChange={(e) => select({ ...brush, color: e.currentTarget.value })}
      />
      {Object.entries(colors).map(([name, value]) => (
        <button
          key={name}
          aria-label={name}
          title={name}
          aria-pressed={brush.color === value}
          onClick={() => select({ ...brush, color: value })}
        >
          <i style={{ background: value }} />
        </button>
      ))}
    </div>
  );
}

type ToolbarProps = Pick<Props, "onHistory" | "onExit"> &
  BrushProps & { clear: () => void; disabled: boolean };

function Toolbar({ brush, select, onHistory, clear, disabled, onExit }: ToolbarProps) {
  return (
    <div className="sketch-tools" role="group" aria-label="drawing tools">
      <div>
        {tools.map((tool) => (
          <button
            key={tool}
            aria-pressed={tool === brush.tool}
            onClick={() => select({ ...brush, tool })}
          >
            {tool}
          </button>
        ))}
      </div>
      <Ink brush={brush} select={select} />
      <div>
        {[2, 4, 8].map((width) => (
          <button
            key={width}
            aria-label={`stroke width ${width}`}
            aria-pressed={brush.width === width}
            onClick={() => select({ ...brush, width })}
          >
            <i style={{ width, height: width }} />
          </button>
        ))}
      </div>
      <div>
        <button onClick={() => onHistory("undo")}>undo</button>
        <button onClick={() => onHistory("redo")}>redo</button>
        <button disabled={disabled} title="clear active layer" onClick={clear}>
          clear
        </button>
        <button onClick={onExit}>done</button>
      </div>
    </div>
  );
}

type LabelProps = { at: Label; onFinish: (text: string) => void };

function LabelInput({ at, onFinish }: LabelProps) {
  return (
    <foreignObject x={at.x} y={at.y - labelSize} width={1200 - at.x} height="40">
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

type CanvasProps = Pick<Props, "layers"> & {
  active: Layer;
  brush: Brush;
  update: (marks: Mark[]) => void;
};

function validDrag({ start, tool }: Drag, end: Point) {
  if (tool === "pen") return true;
  const dx = Math.abs(start.x - end.x);
  const dy = Math.abs(start.y - end.y);
  return tool === "box" ? Math.min(dx, dy) >= 3 : Math.hypot(dx, dy) >= 3;
}

function moveMark(mark: Mark, start: Point, end: Point): Mark {
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  if ("d" in mark) {
    const x = (mark.offset?.x ?? 0) + dx;
    const y = (mark.offset?.y ?? 0) + dy;
    return { ...mark, offset: { x, y } };
  }
  return {
    ...mark,
    x: Math.max(0, Math.min(1130, mark.x + dx)),
    y: Math.max(labelSize, Math.min(800, mark.y + dy)),
  };
}

function extend(drag: Drag, event: CanvasEvent) {
  const samples = drag.tool === "pen" ? event.nativeEvent.getCoalescedEvents?.() : undefined;
  for (const sample of samples?.length ? samples : [event.nativeEvent]) {
    drag.stroke = { ...drag.stroke, d: path(drag, point(event, sample)) };
  }
  return drag.stroke;
}

function markIndex(target: EventTarget) {
  return Number((target as Element).closest("[data-mark]")?.getAttribute("data-mark"));
}

function usePointer({ active, brush, update }: CanvasProps) {
  const [editing, edit] = useState<Editing>();
  const drag = useRef<Drag | Move | null>(null);
  const [preview, setPreview] = useState<Preview>();
  const begin = (e: CanvasEvent) => {
    if (e.button !== 0 || drag.current || editing || active.locked || active.hidden) return;
    const index = markIndex(e.target);
    const mark = active.marks[index];
    const start = point(e);
    const { tool, color, width } = brush;
    if (tool === "eraser") {
      if (mark) update(active.marks.toSpliced(index, 1));
      return;
    }
    if (tool === "text") {
      e.preventDefault();
      if (mark && !("d" in mark)) return edit({ label: mark, index });
      const label = {
        x: Math.min(start.x, 1130),
        y: Math.max(labelSize, start.y),
        color,
        text: "",
      };
      return edit({ label });
    }
    if (tool === "move" && !mark) return;
    (e.target as Element).setPointerCapture(e.pointerId);
    if (tool === "move") {
      drag.current = { id: e.pointerId, start, index };
    } else {
      const stroke = { color, width, d: `M${start.x} ${start.y}` };
      drag.current = { id: e.pointerId, start, stroke, tool };
    }
  };
  return { editing, edit, drag, preview, setPreview, begin };
}

function useDrawing(props: CanvasProps) {
  const { active, update, brush } = props;
  const { editing, edit, drag, preview, setPreview, begin } = usePointer(props);
  const cancel = (e: CanvasEvent) => {
    if (drag.current?.id !== e.pointerId) return;
    drag.current = null;
    setPreview(undefined);
  };
  const draw = (e: CanvasEvent) => {
    const current = drag.current;
    if (!current || current.id !== e.pointerId) return;
    const end = point(e);
    let next: Preview | undefined;
    if ("index" in current) {
      const mark = active.marks[current.index];
      if (mark && (current.start.x !== end.x || current.start.y !== end.y))
        next = { marks: active.marks.with(current.index, moveMark(mark, current.start, end)) };
    } else if (validDrag(current, end)) {
      next = { stroke: extend(current, e) };
    }
    if (e.type === "pointermove") return setPreview(next);
    if (next) update("marks" in next ? next.marks : [...active.marks, next.stroke]);
    cancel(e);
  };
  const doubleClick = (e: React.MouseEvent) => {
    if (active.locked || active.hidden || brush.tool !== "move") return;
    const index = markIndex(e.target);
    const mark = active.marks[index];
    if (mark && !("d" in mark)) edit({ label: mark, index });
  };
  return { editing, edit, preview, begin, draw, cancel, doubleClick };
}

type StackProps = Pick<CanvasProps, "active" | "layers"> & { preview?: Preview };

function Stack({ layers, active, preview }: StackProps) {
  return layers.map((layer) => {
    if (layer.hidden) return null;
    const draft = layer === active ? preview : undefined;
    return (
      <g key={layer.id} aria-label={layer.name} pointerEvents={layer === active ? "auto" : "none"}>
        <Drawing marks={draft && "marks" in draft ? draft.marks : layer.marks} />
        {draft && "stroke" in draft && <Shape mark={draft.stroke} />}
      </g>
    );
  });
}

function Canvas(props: CanvasProps) {
  const { active, layers, update } = props;
  const { editing, edit, preview, begin, draw, cancel, doubleClick } = useDrawing(props);
  const finish = (text: string) => {
    edit(undefined);
    if (!editing || !text.trim()) return;
    const label = { ...editing.label, text };
    const next =
      editing.index === undefined
        ? [...active.marks, label]
        : active.marks.with(editing.index, label);
    update(next);
  };
  return (
    <div className="sketch-paper" data-tool={props.brush.tool}>
      <svg
        viewBox={viewBox}
        aria-label="drawing canvas"
        aria-disabled={active.locked || active.hidden}
        strokeLinecap="round"
        strokeLinejoin="round"
        style={{ backgroundColor: layers[0].hidden ? undefined : layers[0].background }}
        data-transparent={layers[0].hidden || undefined}
        fontFamily={labelFont}
        fontSize={labelSize}
        onPointerDown={begin}
        onPointerMove={draw}
        onPointerUp={draw}
        onLostPointerCapture={cancel}
        onDoubleClick={doubleClick}
      >
        <Stack active={active} layers={layers} preview={preview} />
        {editing && <LabelInput at={editing.label} onFinish={finish} />}
      </svg>
    </div>
  );
}

export function Sketch(props: Props) {
  const { layers, onChange } = props;
  const [brush, select] = useState<Brush>({ tool: "pen", color: colors.ink, width: 4 });
  const available =
    layers.findLast((layer) => !layer.hidden && !layer.locked) ?? layers[layers.length - 1];
  const [selected, setSelected] = useState(available.id);
  const active = layers.find((layer) => layer.id === selected) ?? available;
  const disabled = active.locked || active.hidden;
  const update = (marks: Mark[]) => {
    if (!disabled) onChange(layers.with(layers.indexOf(active), { ...active, marks }));
  };
  return (
    <section className="sketch" aria-label="sketch">
      <Toolbar
        {...props}
        brush={brush}
        select={select}
        disabled={disabled || !active.marks.length}
        clear={() => update([])}
      />
      <LayerBar layers={layers} active={active} onChange={onChange} select={setSelected} />
      <Canvas key={active.id} layers={layers} active={active} brush={brush} update={update} />
    </section>
  );
}
