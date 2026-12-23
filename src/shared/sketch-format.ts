export const sketchSuffix = ".sketch.svg";
export const isSketch = (path?: string) => !!path?.endsWith(sketchSuffix);

export type Point = { x: number; y: number };
export type Stroke = { color: string; width: number; d: string; offset?: Point };
export type Label = Point & { color: string; text: string };
export type Mark = Stroke | Label;
export type Layer = {
  id: number;
  name: string;
  hidden: boolean;
  locked: boolean;
  marks: Mark[];
  background?: string;
};

export const newLayer = (id: number): Layer => ({
  id,
  name: `Layer ${id}`,
  hidden: false,
  locked: false,
  marks: [],
});

export const labelSize = 32;
export const viewBox = "0 0 1200 800";
export const labelFont = "Erisevka Term, Erisevka, monospace";
const backgroundLayer = (): Layer => ({
  ...newLayer(0),
  name: "Background",
  background: "#ffffff",
});
const blank = () => [backgroundLayer(), newLayer(1)];

const root = (font: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${viewBox}" width="1200" height="800" stroke-linecap="round" stroke-linejoin="round" font-family="${font}" font-size="${labelSize}"`;
const header = `${root(labelFont)} data-panqe="2">`;
const paper = (color: string) => `<rect width="100%" height="100%" fill="${color}"/>`;

const escapeText = (text: string) =>
  text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
const unescapeText = (text: string) =>
  text.replaceAll("&lt;", "<").replaceAll("&gt;", ">").replaceAll("&amp;", "&");

export const transform = (mark: Stroke) =>
  mark.offset ? `translate(${mark.offset.x} ${mark.offset.y})` : undefined;

function writeMark(mark: Mark) {
  if ("d" in mark) {
    const offset = mark.offset ? ` transform="${transform(mark)}"` : "";
    return `<path fill="none" stroke="${mark.color}" stroke-width="${mark.width}" d="${mark.d}"${offset}/>`;
  }
  return `<text fill="${mark.color}" x="${mark.x}" y="${mark.y}">${escapeText(mark.text)}</text>`;
}

function writeLayer(layer: Layer) {
  const name = escapeText(layer.name).replaceAll('"', "&quot;");
  const visibility = layer.hidden ? ' display="none"' : "";
  const lock = layer.locked ? ' data-locked="true"' : "";
  return [
    `<g id="layer-${layer.id}" aria-label="${name}"${visibility}${lock}>`,
    ...(layer.background ? [paper(layer.background)] : []),
    ...layer.marks.map(writeMark),
    "</g>",
  ];
}

export const writeSketch = (layers: readonly Layer[]) =>
  [header, ...layers.flatMap(writeLayer), "</svg>", ""].join("\n");

export const initialContent = (path: string) => (isSketch(path) ? writeSketch(blank()) : "");

function readMark(line: string): Mark | undefined {
  const path =
    /^<path fill="none" stroke="(#[\da-f]{6})" stroke-width="(\d+)" d="([MLHVZ\d .-]+)"(?: transform="translate\((-?\d+) (-?\d+)\)")?\/>$/.exec(
      line,
    );
  if (path) {
    const stroke: Stroke = { color: path[1], width: Number(path[2]), d: path[3] };
    if (path[4]) stroke.offset = { x: Number(path[4]), y: Number(path[5]) };
    return stroke;
  }
  const label = /^<text fill="(#[\da-f]{6})" x="(\d+)" y="(\d+)">([^<>]*)<\/text>$/.exec(line);
  if (!label) return;
  return {
    color: label[1],
    x: Number(label[2]),
    y: Number(label[3]),
    text: unescapeText(label[4]),
  };
}

function readLayer(line: string): Layer | undefined {
  const group =
    /^<g id="layer-(\d+)" aria-label="([^"<>]+)"( display="none")?( data-locked="true")?>$/.exec(
      line,
    );
  if (!group || !Number.isSafeInteger(Number(group[1]))) return;
  const name = unescapeText(group[2].replaceAll("&quot;", '"'));
  return { id: Number(group[1]), name, hidden: !!group[3], locked: !!group[4], marks: [] };
}

function readLayers(lines: string[], flat: boolean) {
  let current = flat ? newLayer(1) : undefined;
  const layers: Layer[] = [];
  const ids = new Set<number>();
  for (const line of lines) {
    if (!current) {
      current = readLayer(line);
      if (!current || ids.has(current.id)) return;
      ids.add(current.id);
    } else if (line.startsWith("<rect ") && !flat) {
      const match = /^<rect width="100%" height="100%" fill="(#[a-f0-9]{6})"\/>$/.exec(line);
      if (!match || layers.length || current.background || current.marks.length) return;
      current.background = match[1];
    } else if (line === "</g>" && !flat) {
      layers.push(current);
      current = undefined;
    } else {
      const mark = readMark(line);
      if (!mark || (flat && writeMark(mark) !== line)) return;
      current.marks.push(mark);
    }
  }
  if (flat && current) return [current];
  if (!current && layers.length) return layers;
}

// Accept formatting changes between elements without rewriting unknown SVG.
export function readSketch(source: string): Layer[] | undefined {
  if (!source) return blank();
  const lines = source
    .trim()
    .split(/\r?\n/)
    .map((line) => line.trim().replace(/\s+\/>$/, "/>"))
    .filter(Boolean);
  if (lines.at(-1) !== "</svg>") return;
  if (lines[0] === header) {
    const layers = readLayers(lines.slice(1, -1), false);
    if (layers?.[0].background && writeSketch(layers).trimEnd() === lines.join("\n")) return layers;
    return;
  }
  const oldRoot = root("sans-serif");
  const flat = lines[0] === oldRoot + ">";
  if (!flat && lines[0] !== oldRoot + ' data-panqe="1">') return;
  if (lines[1] !== paper("white")) return;
  const body = lines.slice(2, -1);
  const layers = readLayers(body, flat);
  if (!layers || layers.some((layer) => layer.background || layer.id === 0)) return;
  if (!flat && layers.flatMap(writeLayer).join("\n") !== body.join("\n")) return;
  return [backgroundLayer(), ...layers];
}
