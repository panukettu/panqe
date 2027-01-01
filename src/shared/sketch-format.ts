import { validImage } from "./pasted-image";

export const sketchSuffix = ".sketch.svg";
export const isSketch = (path?: string) => !!path?.endsWith(sketchSuffix);

export type Point = { x: number; y: number };
export type Stroke = {
  color: string;
  width?: number;
  d: string;
  offset?: Point;
  /** Set on shapes that arrows attach to; unique within a layer. */
  id?: number;
  /** Ids of the shapes an attached arrow starts and ends at. */
  from?: number;
  to?: number;
};
export type Label = Point & { color: string; text: string };
export type SketchImage = Point & Size & { href: string };
export type Mark = Stroke | Label | SketchImage;
export type Layer = {
  id: number;
  name: string;
  hidden: boolean;
  locked: boolean;
  marks: Mark[];
  background?: string;
  followTheme?: boolean;
};

export const newLayer = (id: number): Layer => ({
  id,
  name: `Layer ${id}`,
  hidden: false,
  locked: false,
  marks: [],
});

export const labelSize = 32;
export type Size = { width: number; height: number };
export type SketchDocument = Size & { layers: Layer[] };
const originalSize = { width: 1200, height: 800 };
export const viewBox = ({ width, height }: Size) => `0 0 ${width} ${height}`;
export const labelFont = "Erisevka Term, Erisevka, monospace";
const backgroundLayer = (): Layer => ({
  ...newLayer(0),
  name: "Background",
  background: "#ffffff",
});
const blank = (): SketchDocument => ({
  ...originalSize,
  layers: [{ ...backgroundLayer(), background: "#14101c", followTheme: true }, newLayer(1)],
});

const root = (font: string, size: Size) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${viewBox(size)}" width="${size.width}" height="${size.height}" stroke-linecap="round" stroke-linejoin="round" font-family="${font}" font-size="${labelSize}"`;
const header = (size: Size) => `${root(labelFont, size)} data-panqe="2">`;
function paper(color: string, followTheme?: boolean) {
  const theme = followTheme === undefined ? "" : ` data-theme="${followTheme}"`;
  return `<rect width="100%" height="100%" fill="${color}"${theme}/>`;
}

const escapeText = (text: string) =>
  text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
const unescapeText = (text: string) =>
  text.replaceAll("&lt;", "<").replaceAll("&gt;", ">").replaceAll("&amp;", "&");

export const transform = (mark: Stroke) =>
  mark.offset ? `translate(${mark.offset.x} ${mark.offset.y})` : undefined;

function writeLinks(stroke: Stroke) {
  return (["id", "from", "to"] as const)
    .map((key) => (stroke[key] === undefined ? "" : ` data-${key}="${stroke[key]}"`))
    .join("");
}

function writeMark(mark: Mark) {
  if ("d" in mark) {
    const offset = (mark.offset ? ` transform="${transform(mark)}"` : "") + writeLinks(mark);
    if (mark.width === undefined) return `<path fill="${mark.color}" d="${mark.d}"${offset}/>`;
    return `<path fill="none" stroke="${mark.color}" stroke-width="${mark.width}" d="${mark.d}"${offset}/>`;
  }
  if ("href" in mark)
    return `<image x="${mark.x}" y="${mark.y}" width="${mark.width}" height="${mark.height}" href="${mark.href}"/>`;
  return `<text fill="${mark.color}" x="${mark.x}" y="${mark.y}">${escapeText(mark.text)}</text>`;
}

function writeLayer(layer: Layer) {
  const name = escapeText(layer.name).replaceAll('"', "&quot;");
  const visibility = layer.hidden ? ' display="none"' : "";
  const lock = layer.locked ? ' data-locked="true"' : "";
  return [
    `<g id="layer-${layer.id}" aria-label="${name}"${visibility}${lock}>`,
    ...(layer.background ? [paper(layer.background, layer.followTheme)] : []),
    ...layer.marks.map(writeMark),
    "</g>",
  ];
}

export const writeSketch = (doc: SketchDocument) =>
  [header(doc), ...doc.layers.flatMap(writeLayer), "</svg>", ""].join("\n");

export const initialContent = (path: string) => (isSketch(path) ? writeSketch(blank()) : "");

function readMark(line: string): Mark | undefined {
  const path =
    /^<path fill="(?:(#[\da-f]{6}(?:[\da-f]{2})?)|none" stroke="(#[\da-f]{6}(?:[\da-f]{2})?)" stroke-width="(\d+(?:\.\d)?))" d="([MLHVZAQ\d .-]+)"(?: transform="translate\((-?\d+) (-?\d+)\)")?(?: data-id="(\d+)")?(?: data-from="(\d+)")?(?: data-to="(\d+)")?\/>$/.exec(
      line,
    );
  if (path) {
    const stroke: Stroke = { color: path[1] ?? path[2], d: path[4] };
    if (path[3]) stroke.width = Number(path[3]);
    if (path[5]) stroke.offset = { x: Number(path[5]), y: Number(path[6]) };
    if (path[7]) stroke.id = Number(path[7]);
    if (path[8]) stroke.from = Number(path[8]);
    if (path[9]) stroke.to = Number(path[9]);
    return stroke;
  }
  const image =
    /^<image x="(\d+)" y="(\d+)" width="([1-9]\d*)" height="([1-9]\d*)" href="([^"]+)"\/>$/.exec(
      line,
    );
  if (image && validImage(image[5]))
    return {
      x: Number(image[1]),
      y: Number(image[2]),
      width: Number(image[3]),
      height: Number(image[4]),
      href: image[5],
    };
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
      const match =
        /^<rect width="100%" height="100%" fill="(#[a-f0-9]{6}(?:[a-f0-9]{2})?)"(?: data-theme="(true|false)")?\/>$/.exec(
          line,
        );
      if (!match || current.background || current.marks.length) return;
      current.background = match[1];
      if (match[2]) current.followTheme = match[2] === "true";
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

const originalBlank = writeSketch({
  ...originalSize,
  layers: [backgroundLayer(), newLayer(1)],
}).trimEnd();

// Accept formatting changes between elements without rewriting unknown SVG.
export function readSketch(source: string): SketchDocument | undefined {
  if (!source) return blank();
  const lines = source
    .trim()
    .split(/\r?\n/)
    .map((line) => line.trim().replace(/\s+\/>$/, "/>"))
    .filter(Boolean);
  if (lines.at(-1) !== "</svg>") return;
  const dimensions = / viewBox="0 0 ([1-9]\d*) ([1-9]\d*)"/.exec(lines[0]);
  if (!dimensions) return;
  const size = { width: Number(dimensions[1]), height: Number(dimensions[2]) };
  if (lines[0] === header(size)) {
    const layers = readLayers(lines.slice(1, -1), false);
    if (!layers) return;
    const doc = { ...size, layers };
    const normalized = lines.join("\n");
    if (normalized === originalBlank) return blank();
    if (writeSketch(doc).trimEnd() === normalized) return doc;
    return;
  }
  const oldRoot = root("sans-serif", originalSize);
  const flat = lines[0] === oldRoot + ">";
  if (!flat && lines[0] !== oldRoot + ' data-panqe="1">') return;
  if (lines[1] !== paper("white")) return;
  const body = lines.slice(2, -1);
  const layers = readLayers(body, flat);
  if (!layers || layers.some((layer) => layer.background || layer.id === 0)) return;
  if (!flat && layers.flatMap(writeLayer).join("\n") !== body.join("\n")) return;
  return { ...originalSize, layers: [backgroundLayer(), ...layers] };
}
