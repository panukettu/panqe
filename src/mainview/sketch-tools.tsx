import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { Keybindings } from "../shared/keybindings";
import { matchesShortcut, parseStroke } from "../shared/shortcut";
import type { SketchHistory } from "./editor";
import { IconButton } from "./sketch-icons";
import { pens } from "./sketch-ink";
import { SketchPanel } from "./sketch-panel";

const shapes = ["box", "ellipse", "triangle", "diamond", "line"] as const;
const tools = [...pens, ...shapes, "arrow", "text", "move", "eraser"] as const;
type Tool = (typeof tools)[number];
export type Brush = {
  tool: Tool;
  color: string;
  width: number;
  smoothing: boolean;
  smoothingLevel: number;
  snap: boolean;
};
type BrushProps = { brush: Brush; select: (brush: Brush) => void };
export type Controls = {
  keybindings: Keybindings;
  grid: boolean;
  toggleGrid: () => void;
  history: SketchHistory;
  onHistory: (action: "undo" | "redo") => boolean;
  onExit: () => void;
};
type HistoryProps = Pick<Controls, "history" | "onHistory" | "keybindings">;
type ToolbarProps = Omit<Controls, "history" | "onHistory"> &
  BrushProps & { clear: () => void; disabled: boolean };

export const colors = {
  ink: "#202737",
  white: "#ffffff",
  blue: "#2563cf",
  red: "#d53c45",
  green: "#088567",
  purple: "#8644bf",
};

export const highlighterColors = {
  yellow: "#ffea00",
  orange: "#ff8c00",
  pink: "#ff4ca3",
  green: "#56ee55",
  blue: "#32caff",
  purple: "#b779ff",
};

function Ink({ brush, select }: BrushProps) {
  const palette = brush.tool === "highlighter" ? highlighterColors : colors;
  return (
    <div className="sketch-ink">
      <input
        type="color"
        aria-label="foreground color"
        title="foreground color"
        value={brush.color}
        onChange={(e) => select({ ...brush, color: e.currentTarget.value })}
      />
      {Object.entries(palette).map(([name, value]) => (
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

function useToolKeys({ brush, select, keybindings, toggleGrid }: ToolbarProps) {
  useLayoutEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || event.repeat) return;
      if (
        event.target instanceof Element &&
        event.target.closest(
          "input:not([type=color],[type=range]), textarea, select, [contenteditable=true], .palette, [role=dialog]",
        )
      )
        return;
      for (const tool of [...tools, "grid", "smoothing"] as const) {
        const binding = keybindings[`sketch.${tool}`];
        if (!binding || !matchesShortcut(parseStroke(binding, true), event)) continue;
        event.preventDefault();
        if (tool === "grid") toggleGrid();
        else if (tool === "smoothing") select({ ...brush, smoothing: !brush.smoothing });
        else select({ ...brush, tool });
        return;
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [brush, select, keybindings, toggleGrid]);
}

function useToolMenu(tool: Tool) {
  const [open, setOpen] = useState(false);
  const wrapper = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const dismiss = (e: PointerEvent) => {
      if (!wrapper.current?.contains(e.target as Node)) setOpen(false);
    };
    const escape = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("pointerdown", dismiss);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", dismiss);
      document.removeEventListener("keydown", escape);
    };
  }, [open]);
  useEffect(() => setOpen(false), [tool]);
  return { open, setOpen, wrapper };
}

function ShapePicker({ brush, select, keybindings }: ToolbarProps) {
  const { open, setOpen, wrapper } = useToolMenu(brush.tool);
  const current = shapes.find((shape) => shape === brush.tool);
  return (
    <div className="shape-picker" ref={wrapper}>
      <IconButton
        icon={current ?? "box"}
        label="shapes"
        title={current ? `shapes · ${current}` : "shapes"}
        aria-expanded={open}
        aria-pressed={!!current}
        onClick={() => setOpen(!open)}
      />
      {open && (
        <div role="group" aria-label="choose shape" className="shape-options">
          {shapes.map((shape) => (
            <IconButton
              key={shape}
              icon={shape}
              shortcut={keybindings[`sketch.${shape}`]}
              aria-pressed={shape === current}
              onClick={() => {
                select({ ...brush, tool: shape });
                setOpen(false);
              }}
            />
          ))}
        </div>
      )}
    </div>
  );
}

function Tools(props: ToolbarProps) {
  const { brush, select, keybindings } = props;
  return (
    <div>
      {([...pens, "shapes", "arrow", "text", "move", "eraser"] as const).map((tool) =>
        tool === "shapes" ? (
          <ShapePicker key={tool} {...props} />
        ) : (
          <IconButton
            key={tool}
            icon={tool}
            label={tool === "brush" ? "artistic pen" : tool}
            shortcut={keybindings[`sketch.${tool}`]}
            aria-pressed={tool === brush.tool}
            onClick={() => select({ ...brush, tool })}
          />
        ),
      )}
    </div>
  );
}

function Utilities(props: ToolbarProps) {
  const { keybindings } = props;
  return (
    <div>
      <IconButton
        icon="grid"
        shortcut={keybindings["sketch.grid"]}
        aria-pressed={props.grid}
        onClick={props.toggleGrid}
      />
      <IconButton
        icon="clear"
        title="clear active layer"
        disabled={props.disabled}
        onClick={props.clear}
      />
      <IconButton icon="done" shortcut={keybindings["view.toggleSketch"]} onClick={props.onExit} />
    </div>
  );
}

const strokeWidths = [
  ...Array.from({ length: 91 }, (_, i) => (10 + i) / 10),
  ...Array.from({ length: 20 }, (_, i) => 10.5 + i / 2),
  ...Array.from({ length: 20 }, (_, i) => 21 + i),
];

function widthPosition(width: number) {
  if (width <= 4) return ((width - 1) * 25) / 3;
  if (width <= 10) return 25 + ((width - 4) * 25) / 6;
  return 50 + ((width - 10) * 50) / 30;
}

function widthAt(percent: number) {
  return strokeWidths.reduce((closest, width) =>
    Math.abs(widthPosition(width) - percent) <= Math.abs(widthPosition(closest) - percent)
      ? width
      : closest,
  );
}

function StrokeWidth({ brush, select }: BrushProps) {
  const { width } = brush;
  return (
    <>
      <input
        type="range"
        min="0"
        max="100"
        step="any"
        aria-label="stroke width"
        aria-valuetext={String(width)}
        title={`stroke width · ${width}`}
        value={widthPosition(width)}
        onChange={(e) => select({ ...brush, width: widthAt(e.currentTarget.valueAsNumber) })}
        onKeyDown={(e) => {
          const up = e.key === "ArrowRight" || e.key === "ArrowUp";
          if (!up && e.key !== "ArrowLeft" && e.key !== "ArrowDown") return;
          e.preventDefault();
          const next = strokeWidths.indexOf(width) + (up ? 1 : -1);
          select({ ...brush, width: strokeWidths[next] ?? width });
        }}
      />
      <span className="sketch-width">{width}</span>
    </>
  );
}

function useSmoothingPress(open: () => void, toggle: () => void) {
  const timer = useRef<number | undefined>(undefined);
  const held = useRef(false);
  const cancel = () => window.clearTimeout(timer.current);
  useEffect(() => {
    window.addEventListener("blur", cancel);
    return () => {
      window.removeEventListener("blur", cancel);
      cancel();
    };
  }, []);
  return {
    onPointerDown(e: React.PointerEvent<HTMLButtonElement>) {
      if (!e.isPrimary || e.button !== 0) return;
      held.current = false;
      timer.current = window.setTimeout(() => {
        held.current = true;
        open();
      }, 450);
    },
    onPointerUp: cancel,
    onPointerCancel: cancel,
    onPointerLeave: cancel,
    onClick(e: React.MouseEvent<HTMLButtonElement>) {
      if (!held.current || e.detail === 0) toggle();
      held.current = false;
    },
  };
}

function Smoothing({ brush, select, keybindings }: ToolbarProps) {
  const { open, setOpen, wrapper } = useToolMenu(brush.tool);
  const press = useSmoothingPress(
    () => setOpen(true),
    () => {
      setOpen(false);
      select({ ...brush, smoothing: !brush.smoothing });
    },
  );
  return (
    <div className="smoothing-picker" ref={wrapper} data-snap={brush.snap || undefined}>
      <IconButton
        icon="smoothing"
        title={`smooth freehand strokes · hold for level and shape snapping${brush.snap ? " (snap on)" : ""}`}
        shortcut={keybindings["sketch.smoothing"]}
        aria-pressed={brush.smoothing}
        aria-expanded={open}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown") {
            e.preventDefault();
            setOpen(true);
          }
        }}
        {...press}
      />
      {open && <SmoothingLevel brush={brush} select={select} />}
    </div>
  );
}

function SmoothingLevel({ brush, select }: BrushProps) {
  const percent = `${brush.smoothingLevel}%`;
  return (
    <div className="smoothing-level">
      <label>
        <input
          autoFocus
          type="range"
          min="1"
          max="100"
          aria-label="smoothing level"
          aria-valuetext={percent}
          value={brush.smoothingLevel}
          onChange={(e) =>
            select({ ...brush, smoothing: true, smoothingLevel: e.currentTarget.valueAsNumber })
          }
        />
        <span>{percent}</span>
      </label>
      <label title="Snap circles, rectangles, triangles and straight lines when you lift the pen">
        <input
          type="checkbox"
          checked={brush.snap}
          onChange={(e) => select({ ...brush, snap: e.currentTarget.checked })}
        />
        Snap to shapes
      </label>
    </div>
  );
}

export function Toolbar(props: ToolbarProps) {
  useToolKeys(props);
  const { brush, select } = props;
  return (
    <div className="sketch-tools" role="group" aria-label="drawing tools">
      <Tools {...props} />
      <Ink brush={brush} select={select} />
      <div>
        <StrokeWidth brush={brush} select={select} />
        <Smoothing {...props} />
      </div>
      <Utilities {...props} />
    </div>
  );
}

function HistoryActions({ history, keybindings, onHistory }: HistoryProps) {
  return (
    <>
      <IconButton
        icon="undo"
        shortcut={keybindings["edit.undo"]}
        disabled={!history.position}
        onClick={() => onHistory("undo")}
      />
      <IconButton
        icon="redo"
        shortcut={keybindings["edit.redo"]}
        disabled={history.position === history.actions.length}
        onClick={() => onHistory("redo")}
      />
    </>
  );
}

export function History(props: HistoryProps) {
  const {
    history: { actions, position },
    onHistory,
  } = props;
  const jump = (index: number) => {
    const action = index < position ? "undo" : "redo";
    for (let i = 0; i < Math.abs(index - position); i++) if (!onHistory(action)) break;
  };
  return (
    <SketchPanel
      name="history"
      count={`${position} / ${actions.length}`}
      position={position}
      actions={<HistoryActions {...props} />}
    >
      {["start", ...actions].map((label, i) => (
        <button
          key={i}
          aria-current={i === position}
          data-future={i > position || undefined}
          onClick={() => jump(i)}
          title={label}
        >
          <span>{i}</span>
          <span>{label}</span>
        </button>
      ))}
    </SketchPanel>
  );
}
