import { emptyHttp, readHttp, writeHttp, type HttpRequest } from "./http";

type Settings = Pick<HttpRequest, "baseUrl" | "environment" | "environments">;
export type HttpItem = Omit<HttpRequest, keyof Settings> & { id: string };
export type HttpFile = Settings & { requests: HttpItem[] };
export type HttpSummary = Pick<HttpItem, "id" | "method" | "url">;

export function httpItem(request: HttpRequest, id: string): HttpItem {
  const { baseUrl: _base, environment: _env, environments: _vars, ...item } = request;
  return { ...item, id };
}

export function selectedHttp(file: HttpFile, id?: string): HttpRequest {
  const { requests, ...shared } = file;
  const item = id === undefined ? requests[0] : requests.find((entry) => entry.id === id);
  if (!item) throw new Error("Select an existing HTTP request.");
  return { ...item, ...shared };
}

// Only a leading section marker opts into a collection. In a legacy POST body,
// even a literal "###" line must remain data.
const section = /^###(?:[ \t]+(.*))?$/gm;
export function readHttpFile(source: string): HttpFile {
  const text = source.replace(/\r\n?/g, "\n");
  const markers = [...text.matchAll(section)];
  const preamble = text.slice(0, markers[0]?.index);
  if (
    !markers.length ||
    !preamble.split("\n").every((line) => !line.trim() || line.startsWith("#"))
  ) {
    const request = readHttp(text);
    const { baseUrl, environment, environments } = request;
    return { baseUrl, environment, environments, requests: [httpItem(request, "request-1")] };
  }
  const { baseUrl, environment, environments, comments } = readHttp(preamble, "settings");
  const ids = new Set<string>();
  const requests = markers.map((marker, index) => {
    const id = marker[1]?.trim() || `request-${index + 1}`;
    if (ids.has(id)) throw new Error("Give each ### request a unique name.");
    ids.add(id);
    const next = markers[index + 1];
    const block = text.slice(
      marker.index + marker[0].length + 1,
      next ? next.index - 1 : undefined,
    );
    const request = readHttp(block.replace(/^\\(?=\\*###)/gm, ""), "item");
    if (!index) request.comments.unshift(...comments);
    return httpItem(request, id);
  });
  return { baseUrl, environment, environments, requests };
}

/** The requests to list for a file. Skips new requests without a URL. Undefined while the text is invalid. */
export function summarizeHttp(source: string): HttpSummary[] | undefined {
  try {
    return readHttpFile(source)
      .requests.filter(({ url }) => url.trim())
      .map(({ id, method, url }) => ({ id, method, url }));
  } catch {
    return undefined;
  }
}

export function writeHttpFile(file: HttpFile): string {
  const { requests, ...shared } = file;
  if (requests.length === 1 && requests[0]!.id === "request-1")
    return writeHttp(selectedHttp(file));
  const preamble = writeHttp({ ...emptyHttp(), ...shared }, "settings");
  return (
    preamble +
    requests
      .map(({ id, ...item }) => {
        const block = writeHttp({ ...emptyHttp(), ...item }).replace(/^(\\*)###/gm, "\\$1###");
        return `### ${id}\n${block}`;
      })
      .join("\n")
  );
}
