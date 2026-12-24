import { useState } from "react";
import { newLayer, type Layer, type Size } from "../shared/sketch-format";
import { Icon, IconButton } from "./sketch-icons";
import { Thumbnail } from "./sketch-marks";
import { SketchPanel } from "./sketch-panel";

type Props = {
  size: Size;
  theme: string;
  layers: Layer[];
  active: Layer;
  previewFill: (color?: string) => void;
  fill?: string;
  select: (id: number) => void;
  onChange: (layers: Layer[], action: string) => void;
};

type NameProps = {
  size: Size;
  layer: Layer;
  selected: boolean;
  onSelect: () => void;
  onRename: () => void;
};

function LayerName({ size, layer, selected, onSelect, onRename }: NameProps) {
  return (
    <button
      className="layer-name"
      title={[layer.name, layer.hidden && "hidden", layer.locked && "locked"]
        .filter(Boolean)
        .join(" · ")}
      aria-label={layer.name}
      aria-pressed={selected}
      onClick={onSelect}
      onDoubleClick={onRename}
    >
      <Thumbnail layer={layer} size={size} />
      <span>{layer.name}</span>
      {layer.hidden && <Icon name="show" />}
      {layer.locked && <Icon name="unlock" />}
    </button>
  );
}

function Rename({ layer, finish }: { layer: Layer; finish: (name: string) => void }) {
  return (
    <input
      className="task-quick-input"
      aria-label="layer name"
      autoFocus
      defaultValue={layer.name}
      onFocus={(e) => e.currentTarget.select()}
      onBlur={(e) => finish(e.currentTarget.value.trim())}
      onKeyDown={(e) => {
        if (e.nativeEvent.isComposing) return;
        if (e.key === "Escape") e.currentTarget.value = "";
        if (e.key === "Escape" || e.key === "Enter") e.currentTarget.blur();
      }}
    />
  );
}

function Fill({ layers, active, onChange, theme, fill, previewFill }: Props) {
  const change = (background?: string, followTheme?: boolean) => {
    previewFill();
    const next = { ...active, background, followTheme };
    onChange(layers.with(layers.indexOf(active), next), background ? "layer fill" : "remove fill");
  };
  return (
    <>
      <input
        key={active.id}
        type="color"
        aria-label="background color"
        title="layer fill"
        value={fill ?? (active.background ?? theme).slice(0, 7)}
        disabled={active.locked}
        onInput={(e) => previewFill(e.currentTarget.value)}
        ref={(input) => {
          // React's onChange fires on every input while dragging the color picker.
          if (input) input.onchange = () => change(input.value, false);
        }}
        onBlur={() => {
          if (fill) change(fill, false);
        }}
      />
      <IconButton
        icon="theme"
        title="use editor background"
        disabled={active.locked}
        aria-pressed={!!active.followTheme}
        onClick={() => change(theme, true)}
      />
      <IconButton
        icon="transparent"
        title="remove layer fill"
        disabled={active.locked}
        aria-pressed={!active.background}
        onClick={() => change()}
      />
    </>
  );
}

function Order({ layers, active, onChange }: Props) {
  const i = layers.indexOf(active);
  const move = (to: number) => {
    const next = layers.toSpliced(i, 1);
    next.splice(to, 0, active);
    onChange(next, to > i ? "raise layer" : "lower layer");
  };
  return (
    <>
      <IconButton
        icon="raise"
        label="raise layer"
        disabled={i === layers.length - 1}
        onClick={() => move(i + 1)}
      />
      <IconButton icon="lower" label="lower layer" disabled={i === 0} onClick={() => move(i - 1)} />
    </>
  );
}

function LayerActions(props: Props & { rename: () => void }) {
  const { layers, active, onChange, rename } = props;
  const i = layers.indexOf(active);
  return (
    <div className="layer-actions">
      <Fill {...props} />
      <IconButton
        icon={active.hidden ? "show" : "hide"}
        onClick={() =>
          onChange(
            layers.with(i, { ...active, hidden: !active.hidden }),
            active.hidden ? "show layer" : "hide layer",
          )
        }
      />
      <IconButton
        icon={active.locked ? "unlock" : "lock"}
        onClick={() =>
          onChange(
            layers.with(i, { ...active, locked: !active.locked }),
            active.locked ? "unlock layer" : "lock layer",
          )
        }
      />
      <Order {...props} />
      <IconButton icon="rename" onClick={rename} />
      <IconButton
        icon="delete"
        label="delete layer"
        disabled={layers.length === 1 || active.locked}
        onClick={() => onChange(layers.toSpliced(i, 1), "delete layer")}
      />
    </div>
  );
}

export function Layers(props: Props) {
  const { layers, active, onChange, select } = props;
  const [renaming, setRenaming] = useState<number>();
  const add = () => {
    const layer = newLayer(Math.max(...layers.map((l) => l.id)) + 1);
    onChange([...layers, layer], "add layer");
    select(layer.id);
  };
  return (
    <SketchPanel
      name="layers"
      count={layers.length}
      position={layers.length - 1 - layers.indexOf(active)}
      actions={<IconButton icon="add" label="add layer" onClick={add} />}
      footer={<LayerActions {...props} rename={() => setRenaming(active.id)} />}
    >
      {layers.toReversed().map((layer) =>
        renaming === layer.id ? (
          <Rename
            key={layer.id}
            layer={layer}
            finish={(name) => {
              setRenaming(undefined);
              if (name && name !== layer.name)
                onChange(layers.with(layers.indexOf(layer), { ...layer, name }), "rename layer");
            }}
          />
        ) : (
          <LayerName
            size={props.size}
            key={layer.id}
            layer={layer}
            selected={layer === active}
            onSelect={() => select(layer.id)}
            onRename={() => setRenaming(layer.id)}
          />
        ),
      )}
    </SketchPanel>
  );
}
