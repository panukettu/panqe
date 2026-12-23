export const sketchSuffix = ".sketch.svg";
export const isSketch = (path?: string) => !!path?.endsWith(sketchSuffix);

export type Point = { x: number; y: number };
export type Stroke = { color: string; width: number; d: string };
export type Label = Point & { color: string; text: string };
export type Mark = Stroke | Label;

export const labelSize = 32;
export const viewBox = "0 0 1200 800";
const header = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${viewBox}" width="1200" height="800" stroke-linecap="round" stroke-linejoin="round" font-family="sans-serif" font-size="${labelSize}">
<rect width="100%" height="100%" fill="white"/>`;

const writeMark = (mark: Mark) => {
  if ("d" in mark)
    return `<path fill="none" stroke="${mark.color}" stroke-width="${mark.width}" d="${mark.d}"/>`;
  const text = mark.text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
  return `<text fill="${mark.color}" x="${mark.x}" y="${mark.y}">${text}</text>`;
};

export const writeSketch = (marks: readonly Mark[]) =>
  [header, ...marks.map(writeMark), "</svg>", ""].join("\n");

const readMark = (line: string): Mark | undefined => {
  const path =
    /^<path fill="none" stroke="(#[\da-f]{6})" stroke-width="(\d+)" d="([MLHVZ\d .-]+)"\/>$/.exec(
      line,
    );
  if (path) return { color: path[1], width: Number(path[2]), d: path[3] };
  const label = /^<text fill="(#[\da-f]{6})" x="(\d+)" y="(\d+)">([^<>]*)<\/text>$/.exec(line);
  if (!label) return;
  const text = label[4].replaceAll("&lt;", "<").replaceAll("&gt;", ">").replaceAll("&amp;", "&");
  return { color: label[1], x: Number(label[2]), y: Number(label[3]), text };
};

// Only switch away from source if every element can be saved losslessly.
export function readSketch(source: string): Mark[] | undefined {
  if (!source) return [];
  if (!source.startsWith(header)) return;
  const marks: Mark[] = [];
  for (const line of source.trimEnd().slice(header.length).split("\n").slice(1, -1)) {
    const mark = readMark(line);
    if (!mark) return;
    marks.push(mark);
  }
  if (writeSketch(marks).trimEnd() === source.trimEnd()) return marks;
}
