import { markdownLanguage } from "@codemirror/lang-markdown";
import { BLOCK_RENDERERS, lookupPath } from "../shared/dynamic-markdown";
import type { BlockExpression, ViewNode } from "../shared/types";

/**
 * A block's value as a small element tree. Only the tags, attributes and
 * classes written here ever reach the DOM (values become text nodes), so
 * results can't inject markup into a window that can run code.
 */

type SyntaxNode = ReturnType<typeof markdownLanguage.parser.parse>["topNode"];

const MAX_TEXT = 100_000;
const MAX_ROWS = 500;
const MAX_COLUMNS = 50;
const MAX_POINTS = 200;

const el = (
  tag: string,
  className: string | undefined,
  children: ViewNode[],
  attrs?: Record<string, string>,
): ViewNode => ({ tag, ...(className && { className }), ...(attrs && { attrs }), children });

const clip = (text: string) =>
  text.length > MAX_TEXT ? `${text.slice(0, MAX_TEXT)}\n… (${text.length} characters)` : text;

const plain = (value: unknown): string =>
  typeof value === "string" ? value : value === null ? "null" : JSON.stringify(value);

const pretty = (value: unknown) =>
  typeof value === "string" ? value : JSON.stringify(value, null, 2);

const problem = (message: string) => el("span", "md-value-error", [message], { title: message });

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const codeBlock = (code: string, lang?: string) =>
  el("pre", "md-value-code", [clip(code)], lang ? { "data-lang": lang } : undefined);

/** Rows of an array (of objects, arrays or plain values), or an object's entries. */
const table = (value: unknown): ViewNode => {
  if (typeof value !== "object" || value === null) return problem("table needs an array or object");
  const rows: unknown[] = Array.isArray(value)
    ? value
    : Object.entries(value).map(([key, item]) => ({ key, value: item }));
  if (!rows.length) return el("span", "md-value-empty", ["(empty)"]);
  const shown = rows.slice(0, MAX_ROWS);
  const records = shown.every(isRecord);
  const lists = shown.every(Array.isArray);
  const columns = records
    ? [...new Set(shown.flatMap((row) => Object.keys(row as object)))]
    : lists
      ? Array.from({ length: Math.max(...shown.map((row) => (row as unknown[]).length)) }, (_, i) =>
          String(i),
        )
      : ["value"];
  const kept = columns.slice(0, MAX_COLUMNS);
  const cell = (row: unknown, column: string) => {
    const item = records || lists ? lookupPath(row, [column]) : row;
    const text = item === undefined || item === null ? "" : clip(plain(item));
    return el("td", typeof item === "number" ? "md-value-number" : undefined, [text]);
  };
  const head = el("thead", undefined, [
    el(
      "tr",
      undefined,
      kept.map((column) => el("th", undefined, [column])),
    ),
  ]);
  const body = el(
    "tbody",
    undefined,
    shown.map((row) =>
      el(
        "tr",
        undefined,
        kept.map((column) => cell(row, column)),
      ),
    ),
  );
  const dropped = [
    ...(rows.length > shown.length ? [`${rows.length - shown.length} more rows`] : []),
    ...(columns.length > kept.length ? [`${columns.length - kept.length} more columns`] : []),
  ];
  return el("div", "md-value-table", [
    el("table", undefined, lists ? [body] : [head, body]),
    ...(dropped.length ? [el("div", "md-value-empty", [`… ${dropped.join(", ")}`])] : []),
  ]);
};

type Point = { label: string; value: number };

/** Numbers, `{ label: number }`, or records: `label`/`value`, else the first text and number field. */
const chartPoints = (value: unknown): Point[] | undefined => {
  const entries = Array.isArray(value)
    ? value.map((item, i): [string, unknown] => [String(i + 1), item])
    : isRecord(value)
      ? Object.entries(value)
      : [];
  const points: Point[] = [];
  for (const [key, item] of entries) {
    if (typeof item === "number") points.push({ label: key, value: item });
    else if (isRecord(item)) {
      const fields = Object.entries(item);
      const amount =
        typeof item["value"] === "number"
          ? item["value"]
          : fields.find(([, field]) => typeof field === "number")?.[1];
      const label = item["label"] ?? fields.find(([, field]) => typeof field === "string")?.[1];
      if (typeof amount !== "number") return undefined;
      points.push({ label: label === undefined ? key : plain(label), value: amount });
    } else return undefined;
  }
  return points.length ? points : undefined;
};

/** Round tick values covering `min`..`max`, zero included. */
const chartTicks = (min: number, max: number) => {
  const rough = (max - min || 1) / 4;
  const power = 10 ** Math.floor(Math.log10(rough));
  const step = [1, 2, 5, 10].map((n) => n * power).find((n) => n >= rough) ?? rough;
  const ticks: number[] = [];
  for (let i = Math.floor(min / step); i <= Math.ceil(max / step) || ticks.length < 2; i++) {
    ticks.push(Number((i * step).toPrecision(12)));
  }
  return ticks;
};

const chart = (value: unknown, type = "bar"): ViewNode => {
  if (type !== "bar" && type !== "line") return problem(`unknown chart "${type}": use bar or line`);
  const all = chartPoints(value);
  if (!all) return problem("chart needs numbers, { label: number }, or { label, value } rows");
  const points = all.slice(0, MAX_POINTS);
  const values = points.map((point) => point.value);
  const ticks = chartTicks(Math.min(0, ...values), Math.max(0, ...values));
  const [low, high] = [ticks[0]!, ticks.at(-1)!];
  const [width, height, left, right, top, bottom] = [640, 240, 64, 12, 12, 28];
  const y = (n: number) => top + ((high - n) / (high - low)) * (height - top - bottom);
  const slot = (width - left - right) / points.length;
  const x = (i: number) => left + slot * (i + 0.5);
  const at = (n: number) => n.toFixed(1);
  const number = new Intl.NumberFormat("en", { maximumFractionDigits: 4 });
  const compact = new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 2 });
  const short = (label: string) => (label.length > 12 ? `${label.slice(0, 11)}…` : label);
  const labelEvery = Math.ceil(points.length / 7);

  const grid = ticks.flatMap((tick) => [
    el("line", tick === 0 ? "md-chart-axis" : "md-chart-grid", [], {
      x1: String(left),
      x2: String(width - right),
      y1: at(y(tick)),
      y2: at(y(tick)),
    }),
    el("text", "md-chart-label", [compact.format(tick)], {
      x: String(left - 8),
      y: at(y(tick) + 4),
      "text-anchor": "end",
    }),
  ]);
  const labels = points.flatMap(({ label }, i) =>
    i % labelEvery
      ? []
      : [
          el("text", "md-chart-label", [short(label)], {
            x: at(x(i)),
            y: String(height - 8),
            "text-anchor": "middle",
          }),
        ],
  );
  const bar = ({ value: n }: Point, i: number) => {
    const w = Math.max(1, Math.min(36, slot - 2));
    const [base, end] = [y(0), y(n)];
    // Rounded at the data end only, so bars stay anchored to the baseline.
    const r = Math.min(4, w / 2, Math.abs(end - base)) * Math.sign(end - base);
    const [x0, x1, rx] = [x(i) - w / 2, x(i) + w / 2, Math.abs(r)];
    return el("path", "md-chart-bar", [], {
      d: `M${at(x0)} ${at(base)}V${at(end - r)}Q${at(x0)} ${at(end)} ${at(x0 + rx)} ${at(end)}H${at(x1 - rx)}Q${at(x1)} ${at(end)} ${at(x1)} ${at(end - r)}V${at(base)}Z`,
    });
  };
  const marks =
    type === "bar"
      ? points.map(bar)
      : [
          el("polyline", "md-chart-line", [], {
            points: points.map((point, i) => `${at(x(i))},${at(y(point.value))}`).join(" "),
          }),
          ...(points.length <= 40
            ? points.map((point, i) =>
                el("circle", "md-chart-dot", [], { cx: at(x(i)), cy: at(y(point.value)), r: "4" }),
              )
            : []),
        ];
  // The whole column answers a hover, not only a thin mark.
  const hits = points.map((point, i) =>
    el(
      "rect",
      "md-chart-hit",
      [el("title", undefined, [`${point.label}: ${number.format(point.value)}`])],
      {
        x: at(left + slot * i),
        y: String(top),
        width: at(slot),
        height: String(height - top - bottom),
      },
    ),
  );
  return el("div", "md-value-chart", [
    el("svg", undefined, [...grid, ...marks, ...labels, ...hits], {
      viewBox: `0 0 ${width} ${height}`,
      role: "img",
      "aria-label": `${type} chart of ${points.length} values from ${number.format(Math.min(...values))} to ${number.format(Math.max(...values))}`,
    }),
    ...(all.length > points.length
      ? [el("div", "md-value-empty", [`… first ${points.length} of ${all.length} values`])]
      : []),
  ]);
};

/** http(s) and inline images only: no `javascript:`, no local files. */
const imageNode = (src: string, alt: string): ViewNode =>
  /^(https?:\/\/|data:image\/)/i.test(src)
    ? el("img", "md-image", [], { src, alt })
    : problem("image needs an http(s) or data:image/ URL");

const image = (value: unknown): ViewNode => {
  const src = isRecord(value) ? (value["src"] ?? value["url"]) : value;
  const alt = isRecord(value) && typeof value["alt"] === "string" ? value["alt"] : "";
  return typeof src === "string" ? imageNode(src, alt) : problem("image needs a URL");
};

const MARKDOWN_TAGS: Record<string, string> = {
  Paragraph: "p",
  Blockquote: "blockquote",
  BulletList: "ul",
  OrderedList: "ol",
  ListItem: "li",
  StrongEmphasis: "strong",
  Emphasis: "em",
  Strikethrough: "del",
  InlineCode: "code",
  Table: "table",
  TableHeader: "tr",
  TableRow: "tr",
};

/** Markdown from a block, through the editor's own parser. Raw HTML stays visible as text. */
const markdown = (source: string): ViewNode => {
  const text = clip(source);
  const slice = (node: { from: number; to: number }) => text.slice(node.from, node.to);
  /** A node's children, with the text between them; syntax marks are dropped. */
  const inside = (node: SyntaxNode, from = node.from, to = node.to): ViewNode[] => {
    const out: ViewNode[] = [];
    let at = from;
    for (let child = node.firstChild; child; child = child.nextSibling) {
      if (child.from < from || child.to > to) continue;
      if (child.from > at) out.push(text.slice(at, child.from));
      out.push(...convert(child));
      at = child.to;
    }
    if (at < to) out.push(text.slice(at, to));
    return out;
  };
  const convert = (node: SyntaxNode): ViewNode[] => {
    const heading = /^(?:ATX|Setext)Heading([1-6])$/.exec(node.name);
    if (heading) return [el(`h${heading[1]}`, undefined, inside(node))];
    const tag = MARKDOWN_TAGS[node.name];
    if (tag) return [el(tag, undefined, inside(node))];
    switch (node.name) {
      case "TableCell":
        return [el(node.parent?.name === "TableHeader" ? "th" : "td", undefined, inside(node))];
      case "Task":
        return inside(node);
      case "TaskMarker":
        return [/x/i.test(slice(node)) ? "☑" : "☐"];
      case "HardBreak":
        return [el("br", undefined, [])];
      case "HorizontalRule":
        return [el("hr", undefined, [])];
      case "Escape":
        return [slice(node).slice(1)];
      case "CodeBlock":
      case "FencedCode":
        return [codeBlock(node.getChildren("CodeText").map(slice).join(""))];
      case "URL":
      case "Autolink": {
        const url = slice(node).replace(/^<|>$/g, "");
        return /^https?:\/\//i.test(url)
          ? [el("a", "md-link", [url], { "data-md-url": url })]
          : [slice(node)];
      }
      case "Link":
      case "Image": {
        const [open, close] = node.getChildren("LinkMark");
        const target = node.getChild("URL");
        if (!open || !close || !target) return [slice(node)];
        const url = slice(target).replace(/^<|>$/g, "");
        if (node.name === "Image") return [imageNode(url, text.slice(open.to, close.from))];
        const label = inside(node, open.to, close.from);
        return /^https?:\/\//i.test(url)
          ? [el("a", "md-link", label, { "data-md-url": url, title: url })]
          : label;
      }
      default:
        return /(Mark|Delimiter)$/.test(node.name) ? [] : [slice(node)];
    }
  };
  return el("div", "md-value-markdown", inside(markdownLanguage.parser.parse(text).topNode));
};

/** What `{{expression}}` shows for its block's `result`. */
export const renderBlockValue = (
  { name, path, renderer, arg }: BlockExpression,
  result: unknown,
): ViewNode => {
  const value = lookupPath(result, path);
  if (value === undefined) return problem(`${[name, ...path].join(".")} isn't in the result`);
  switch (renderer) {
    case "plain":
      return el("span", "md-value-plain", [clip(plain(value))]);
    case "json":
      return codeBlock(JSON.stringify(value, null, 2), "json");
    case "code":
      return codeBlock(pretty(value), arg);
    case "table":
      return table(value);
    case "chart":
      return chart(value, arg);
    case "image":
      return image(value);
    case "markdown":
      return typeof value === "string" ? markdown(value) : problem("markdown needs a string");
    default:
      return problem(`unknown renderer "${renderer}": use ${BLOCK_RENDERERS.join(", ")}`);
  }
};

const SVG = "http://www.w3.org/2000/svg";

export const toDOM = (node: ViewNode, openLink: (url: string) => void, svg = false): Node => {
  if (typeof node === "string") return document.createTextNode(node);
  const inSvg = svg || node.tag === "svg";
  const dom = inSvg ? document.createElementNS(SVG, node.tag) : document.createElement(node.tag);
  if (node.className) dom.setAttribute("class", node.className);
  for (const [name, value] of Object.entries(node.attrs ?? {})) dom.setAttribute(name, value);
  const url = node.attrs?.["data-md-url"];
  if (url) {
    dom.setAttribute("role", "link");
    dom.setAttribute("tabindex", "0");
    dom.addEventListener("click", () => openLink(url));
    dom.addEventListener("keydown", (e) => {
      if ((e as KeyboardEvent).key === "Enter") openLink(url);
    });
  }
  dom.append(...node.children.map((child) => toDOM(child, openLink, inSvg)));
  return dom;
};
