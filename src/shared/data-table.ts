/** View rows always point into the original source. Editing one cell leaves every other byte intact. */
export type Cell = { from: number; to: number; value: string; quoted?: boolean };
export type DataTable = {
  columns: string[];
  rows: (Cell | undefined)[][];
  json: boolean;
};

// Count unquoted separators in the header only, so decimal commas in data rows don't count.
function csvDelimiter(source: string) {
  const counts = new Map<string, number>();
  let quoted = false;
  for (const char of source) {
    if (char === '"') quoted = !quoted; // doubled quotes toggle twice
    if (quoted) continue;
    if (char === "\r" || char === "\n") break;
    if (char === "," || char === ";" || char === "\t")
      counts.set(char, (counts.get(char) ?? 0) + 1);
  }
  return [...counts].sort((a, b) => b[1] - a[1])[0]?.[0] ?? ",";
}

const parseCsv = (source: string): DataTable => {
  const delimiter = csvDelimiter(source);
  const atEnd = (char: string) => char === delimiter || char === "\r" || char === "\n";
  const records: Cell[][] = [];
  let i = source.startsWith("\uFEFF") ? 1 : 0;
  while (i < source.length) {
    const row: Cell[] = [];
    while (true) {
      const from = i;
      const quoted = source[i] === '"';
      if (quoted) {
        i++;
        while (true) {
          const quote = source.indexOf('"', i);
          if (quote < 0) throw new Error("Unclosed CSV quote");
          i = quote + 1;
          if (source[i] !== '"') break;
          i++;
        }
        if (i < source.length && !atEnd(source[i]!))
          throw new Error("Unexpected text after CSV quote");
      } else {
        while (i < source.length && !atEnd(source[i]!)) {
          if (source[i] === '"') throw new Error("Unexpected quote in CSV cell");
          i++;
        }
      }
      const value = quoted
        ? source.slice(from + 1, i - 1).replaceAll('""', '"')
        : source.slice(from, i);
      row.push({ from, to: i, value, quoted });
      if (source[i] !== delimiter) break;
      i++;
    }
    records.push(row);
    if (source[i] === "\r") i++;
    if (source[i] === "\n") i++;
  }
  const header = records.shift();
  if (!header) throw new Error("Add a CSV header row first");
  const width = records.reduce((n, row) => Math.max(n, row.length), header.length);
  const columns = Array.from({ length: width }, (_, j) => header[j]?.value || String(j + 1));
  return { columns, rows: records, json: false };
};

// Validate first, then scan complete values to retain whitespace, escapes and large numbers.
const parseJson = (source: string): DataTable => {
  if (!Array.isArray(JSON.parse(source))) throw new Error("The JSON root must be an array");
  const tokens = /"(?:[^"\\]|\\.)*"|[[\]{}:,]|[^\s[\]{}:,"]+/gy;
  let i = 0;
  const skip = () => {
    while (i < source.length && /\s/.test(source[i]!)) i++;
  };
  const token = () => {
    skip();
    tokens.lastIndex = i;
    const match = tokens.exec(source);
    if (!match) throw new Error("Expected JSON value");
    i = tokens.lastIndex;
    return match[0];
  };
  const cell = (): Cell => {
    skip();
    const from = i;
    let depth = 0;
    do {
      const t = token();
      if (t === "{" || t === "[") depth++;
      if (t === "}" || t === "]") depth--;
    } while (depth);
    return { from, to: i, value: source.slice(from, i) };
  };
  const headers = new Map<string, number>();
  const rows: Cell[][] = [];
  const kind = () => (source[i] === "{" ? "object" : source[i] === "[" ? "array" : "scalar");
  token();
  skip();
  const mode = kind();
  while (source[i] !== "]") {
    if (kind() !== mode)
      throw new Error("Use rows of the same kind (objects, arrays or scalar values)");
    const row: Cell[] = [];
    if (mode === "scalar") {
      headers.set("value", 0);
      row.push(cell());
    } else {
      token();
      skip();
      while (source[i] !== "}" && source[i] !== "]") {
        const name = mode === "object" ? String(JSON.parse(token())) : String(row.length + 1);
        if (mode === "object") token();
        if (!headers.has(name)) headers.set(name, headers.size);
        const column = headers.get(name)!;
        if (row[column]) throw new Error("Duplicate JSON key: " + name);
        row[column] = cell();
        skip();
        if (source[i] !== ",") break;
        token();
      }
      token();
    }
    rows.push(row);
    skip();
    if (source[i] !== ",") break;
    token();
    skip();
  }
  return { columns: [...headers.keys()], rows, json: true };
};

export function parseTable(source: string, json: boolean): DataTable {
  return json ? parseJson(source) : parseCsv(source);
}

export function editCell(source: string, cell: Cell, input: string, json: boolean) {
  if (cell.value === input) return source;
  if (json) JSON.parse(input);
  const value =
    !json && (cell.quoted || /["\r\n]/.test(input) || input.includes(csvDelimiter(source)))
      ? '"' + input.replaceAll('"', '""') + '"'
      : input;
  return source.slice(0, cell.from) + value + source.slice(cell.to);
}

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });
export type Sort = { column: number; descending: boolean };
export function visibleRows(table: DataTable, search: string, sort?: Sort) {
  const match = search.trim().toLowerCase();
  const rows = table.rows
    .map((_, i) => i)
    .filter((i) => !match || table.rows[i]!.some((c) => c?.value.toLowerCase().includes(match)));
  if (sort) {
    const value = (i: number) => table.rows[i]![sort.column]?.value ?? "";
    rows.sort((a, b) => {
      const x = value(a),
        y = value(b);
      const n = x.trim() && y.trim() ? Number(x) - Number(y) : NaN;
      return (
        (Number.isFinite(n) && n !== 0 ? n : collator.compare(x, y)) * (sort.descending ? -1 : 1)
      );
    });
  }
  return rows;
}
