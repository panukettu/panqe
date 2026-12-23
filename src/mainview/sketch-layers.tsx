import { useLayoutEffect, useRef, useState } from "react";
import { newLayer, type Layer } from "../shared/sketch-format";

type Props = {
  layers: Layer[];
  active: Layer;
  select: (id: number) => void;
  onChange: (layers: Layer[]) => void;
};

type NameProps = {
  layer: Layer;
  selected: boolean;
  onSelect: () => void;
  onRename: () => void;
};

function LayerName({ layer, selected, onSelect, onRename }: NameProps) {
  const button = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    if (selected) button.current?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [selected, layer]);
  return (
    <button
      ref={button}
      className="layer-name"
      title={layer.name}
      aria-pressed={selected}
      onClick={onSelect}
      onDoubleClick={onRename}
    >
      {layer.background && <i style={{ backgroundColor: layer.background }} />}
      <span>{layer.name}</span>
      {layer.hidden && <small>hidden</small>}
      {layer.locked && <small>locked</small>}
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

function Background({ layers, active, onChange }: Props) {
  if (!active.background) return null;
  return (
    <>
      <input
        type="color"
        aria-label="background color"
        title="background color"
        value={active.background.slice(0, 7)}
        disabled={active.locked}
        onChange={(e) =>
          onChange(
            layers.with(0, { ...active, background: e.currentTarget.value, followTheme: false }),
          )
        }
      />
      <button
        disabled={active.locked}
        aria-pressed={!!active.followTheme}
        title="use editor background"
        onClick={() => onChange(layers.with(0, { ...active, followTheme: true }))}
      >
        theme
      </button>
    </>
  );
}

function Order({ layers, active, onChange }: Props) {
  const i = layers.indexOf(active);
  const move = (to: number) => {
    const next = layers.toSpliced(i, 1);
    next.splice(to, 0, active);
    onChange(next);
  };
  return (
    <>
      <button
        aria-label="raise layer"
        title="raise layer"
        disabled={i === layers.length - 1}
        onClick={() => move(i + 1)}
      >
        ↑
      </button>
      <button
        aria-label="lower layer"
        title="lower layer"
        disabled={i <= 1}
        onClick={() => move(i - 1)}
      >
        ↓
      </button>
    </>
  );
}

function LayerActions(props: Props & { rename: () => void }) {
  const { layers, active, onChange, rename } = props;
  const i = layers.indexOf(active);
  return (
    <div className="layer-actions">
      {i === 0 ? <Background {...props} /> : <Order {...props} />}
      <button onClick={() => onChange(layers.with(i, { ...active, hidden: !active.hidden }))}>
        {active.hidden ? "show" : "hide"}
      </button>
      <button onClick={() => onChange(layers.with(i, { ...active, locked: !active.locked }))}>
        {active.locked ? "unlock" : "lock"}
      </button>
      <button onClick={rename}>rename</button>
      <button
        disabled={i === 0 || active.locked}
        aria-label="delete layer"
        onClick={() => onChange(layers.toSpliced(i, 1))}
      >
        delete
      </button>
    </div>
  );
}

export function LayerBar(props: Props) {
  const { layers, active, onChange, select } = props;
  const [renaming, setRenaming] = useState<number>();
  const add = () => {
    const layer = newLayer(Math.max(...layers.map((l) => l.id)) + 1);
    onChange([...layers, layer]);
    select(layer.id);
  };
  return (
    <div className="sketch-layers" role="group" aria-label="layers">
      <button aria-label="add layer" title="add layer" onClick={add}>
        + layer
      </button>
      <div className="layer-list">
        {layers.toReversed().map((layer) =>
          renaming === layer.id ? (
            <Rename
              key={layer.id}
              layer={layer}
              finish={(name) => {
                setRenaming(undefined);
                if (name && name !== layer.name)
                  onChange(layers.with(layers.indexOf(layer), { ...layer, name }));
              }}
            />
          ) : (
            <LayerName
              key={layer.id}
              layer={layer}
              selected={layer === active}
              onSelect={() => select(layer.id)}
              onRename={() => setRenaming(layer.id)}
            />
          ),
        )}
      </div>
      <LayerActions {...props} rename={() => setRenaming(active.id)} />
    </div>
  );
}
