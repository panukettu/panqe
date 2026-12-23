import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { Keybindings } from "../shared/keybindings";
import { matchesShortcut, parseStroke } from "../shared/shortcut";
import type { SketchHistory } from "./editor";
import { Icon, IconButton } from "./sketch-icons";

const shapes = ["box", "ellipse", "triangle", "diamond", "line"] as const;
const tools = ["pen", "brush", ...shapes, "arrow", "text", "move", "eraser"] as const;
type Tool = (typeof tools)[number];
export type Brush = { tool: Tool; color: string; width: number; smoothing: boolean };
type BrushProps = { brush: Brush; select: (brush: Brush) => void };
export type Controls = {
  keybindings: Keybindings;
  grid: boolean;
  toggleGrid: () => void;
  history: SketchHistory;
  onHistory: (action: "undo" | "redo") => boolean;
  onExit: () => void;
};
type ToolbarProps = Controls & BrushProps & { clear: () => void; disabled: boolean };

export const colors = {
  ink: "#202737",
  white: "#ffffff",
  blue: "#2563cf",
  red: "#d53c45",
  green: "#088567",
  purple: "#8644bf",
};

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

function useShapeMenu(tool: Tool) {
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
  const { open, setOpen, wrapper } = useShapeMenu(brush.tool);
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
      {(["pen", "brush", "shapes", "arrow", "text", "move", "eraser"] as const).map((tool) =>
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
  const { history, keybindings, onHistory } = props;
  return (
    <div>
      <IconButton
        icon="grid"
        shortcut={keybindings["sketch.grid"]}
        aria-pressed={props.grid}
        onClick={props.toggleGrid}
      />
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

export function Toolbar(props: ToolbarProps) {
  useToolKeys(props);
  const { brush, select } = props;
  return (
    <div className="sketch-tools" role="group" aria-label="drawing tools">
      <Tools {...props} />
      <Ink brush={brush} select={select} />
      <div>
        <input
          type="range"
          min="1"
          max="40"
          step="1"
          aria-label="stroke width"
          title={`stroke width · ${brush.width}`}
          value={brush.width}
          onChange={(e) => select({ ...brush, width: e.currentTarget.valueAsNumber })}
        />
        <span className="sketch-width">{brush.width}</span>
        <IconButton
          icon="smoothing"
          title="smooth freehand strokes"
          shortcut={props.keybindings["sketch.smoothing"]}
          aria-pressed={brush.smoothing}
          onClick={() => select({ ...brush, smoothing: !brush.smoothing })}
        />
      </div>
      <Utilities {...props} />
    </div>
  );
}

function useHistorySelection(position: number, expanded: boolean) {
  const current = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    const row = current.current;
    if (!row?.parentElement) return;
    const observer = new ResizeObserver(() => row.scrollIntoView({ block: "nearest" }));
    observer.observe(row.parentElement);
    return () => observer.disconnect();
  }, [position, expanded]);
  return current;
}

type HistoryProps = Pick<Controls, "history" | "onHistory">;
export function History({ history: { actions, position }, onHistory }: HistoryProps) {
  const [expanded, setExpanded] = useState(true);
  const current = useHistorySelection(position, expanded);
  const jump = (index: number) => {
    const action = index < position ? "undo" : "redo";
    for (let i = 0; i < Math.abs(index - position); i++) if (!onHistory(action)) break;
  };
  return (
    <aside className="sketch-history" aria-label="undo history">
      <button
        aria-label="history"
        title="undo history"
        aria-expanded={expanded}
        onClick={() => setExpanded(!expanded)}
      >
        {expanded && <span>{`${position} / ${actions.length}`}</span>}
        <Icon name="history" />
      </button>
      {expanded && (
        <div>
          {["start", ...actions].map((label, i) => (
            <button
              key={i}
              ref={i === position ? current : undefined}
              aria-current={i === position}
              data-future={i > position || undefined}
              onClick={() => jump(i)}
              title={label}
            >
              <span>{i}</span>
              {label}
            </button>
          ))}
        </div>
      )}
    </aside>
  );
}
