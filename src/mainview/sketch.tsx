import { memo, useRef, useState, type PointerEvent } from "react";
import { labelSize, viewBox, type Mark, type Point, type Stroke } from "./sketch-format";

const tools = ["pen", "box", "arrow", "text", "eraser"] as const;
type Tool = (typeof tools)[number];
const colors = {
  ink: "#202737",
  blue: "#2563cf",
  red: "#d53c45",
  green: "#088567",
  purple: "#8644bf",
};
type Props = {
  marks: Mark[];
  onChange: (marks: Mark[]) => void;
  onHistory: (action: "undo" | "redo") => void;
  onExit: () => void;
};

type Drag = { id: number; start: Point; stroke: Stroke; tool: Tool };
type CanvasEvent = PointerEvent<SVGSVGElement>;

function point(e: CanvasEvent): Point {
  const pos = new DOMPoint(e.clientX, e.clientY).matrixTransform(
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

const Drawing = memo(function Drawing({ marks }: Pick<Props, "marks">) {
  return marks.map((mark, i) => (
    <g key={i} data-mark={i}>
      <Shape mark={mark} />
      {"d" in mark && <path fill="none" d={mark.d} stroke="transparent" strokeWidth="16" />}
    </g>
  ));
});

type Brush = { tool: Tool; color: string; width: number };
type BrushProps = { brush: Brush; select: (brush: Brush) => void };

function Ink({ brush, select }: BrushProps) {
  return (
    <div>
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

type ToolbarProps = Omit<Props, "marks"> & BrushProps;

function Toolbar({ brush, select, onHistory, onChange, onExit }: ToolbarProps) {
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
        <button onClick={() => onChange([])}>clear</button>
        <button onClick={onExit}>done</button>
      </div>
    </div>
  );
}

type LabelProps = { at: Point; color: string; onFinish: (text: string) => void };

function LabelInput({ at, color, onFinish }: LabelProps) {
  return (
    <foreignObject x={at.x} y={at.y - labelSize} width={1200 - at.x} height="40">
      <input
        autoFocus
        aria-label="sketch label"
        style={{ color, fontSize: labelSize }}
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

export function finishSketchLabel() {
  document.querySelector<HTMLInputElement>(".sketch input")?.blur();
}

function useDrawing({ marks, onChange }: Props, { tool, color, width }: Brush) {
  const [label, setLabel] = useState<Point>();
  const drag = useRef<Drag | null>(null);
  const [draft, setDraft] = useState<Stroke>();
  const begin = (e: CanvasEvent) => {
    if (e.button !== 0 || drag.current || label) return;
    if (tool === "eraser") {
      const index = (e.target as Element).closest("g")?.dataset["mark"];
      if (index !== undefined) onChange(marks.filter((_, i) => i !== Number(index)));
      return;
    }
    const start = point(e);
    if (tool === "text") {
      e.preventDefault();
      setLabel({ x: Math.min(start.x, 1130), y: Math.max(labelSize, start.y) });
      return;
    }
    e.currentTarget.setPointerCapture(e.pointerId);
    const stroke = { color, width, d: `M${start.x} ${start.y}` };
    drag.current = { id: e.pointerId, start, stroke, tool };
  };
  const draw = (e: CanvasEvent) => {
    const active = drag.current;
    if (!active || active.id !== e.pointerId) return;
    active.stroke = { ...active.stroke, d: path(active, point(e)) };
    if (e.type === "pointermove") return setDraft(active.stroke);
    onChange([...marks, active.stroke]);
    drag.current = null;
    setDraft(undefined);
  };
  const cancel = (e: CanvasEvent) => {
    if (drag.current?.id !== e.pointerId) return;
    drag.current = null;
    setDraft(undefined);
  };
  return { label, setLabel, draft, begin, draw, cancel };
}

export function Sketch(props: Props) {
  const [brush, select] = useState<Brush>({ tool: "pen", color: colors.ink, width: 4 });
  const { label, setLabel, draft, begin, draw, cancel } = useDrawing(props, brush);
  return (
    <section className="sketch" aria-label="sketch">
      <Toolbar {...props} brush={brush} select={select} />
      <div className="sketch-paper">
        <svg
          viewBox={viewBox}
          aria-label="drawing canvas"
          strokeLinecap="round"
          strokeLinejoin="round"
          fontFamily="sans-serif"
          fontSize={labelSize}
          onPointerDown={begin}
          onPointerMove={draw}
          onPointerUp={draw}
          onLostPointerCapture={cancel}
        >
          <Drawing marks={props.marks} />
          {draft && <Shape mark={draft} />}
          {label && (
            <LabelInput
              at={label}
              color={brush.color}
              onFinish={(text) => {
                if (text.trim())
                  props.onChange([...props.marks, { ...label, color: brush.color, text }]);
                setLabel(undefined);
              }}
            />
          )}
        </svg>
      </div>
    </section>
  );
}
