import { emptyHttp, parseHttpUrl, prepareHttp, type HttpRequest } from "./http";

/** Tokenize a small, literal subset of shell syntax. Never run the pasted command. */
function tokenize(source: string) {
  const tokens: string[] = [];
  let word = "";
  let quote = "";
  let started = false;
  const finish = () => {
    if (started) tokens.push(word);
    word = "";
    started = false;
  };
  for (let i = 0; i < source.length; i++) {
    const char = source[i]!;
    if (char === "\\" && quote !== "'") {
      const next = source[++i];
      if (!next) throw new Error("Unfinished cURL escape.");
      if (next === "\n") continue;
      if (quote && !['"', "$", "`", "\\"].includes(next)) word += "\\";
      word += next;
    } else if (quote !== "'" && (char === "$" || char === "`")) {
      throw new Error("Shell expansion is unsupported. Single-quote literal arguments.");
    } else if (quote) {
      if (char === quote) quote = "";
      else word += char;
    } else if (char === "'" || char === '"') quote = char;
    else if (/\s/.test(char)) {
      finish();
      continue;
    } else if (/[;&|<>]/.test(char))
      throw new Error("Quote the URL and paste a single cURL command.");
    else word += char;
    started = true;
  }
  if (quote) throw new Error("Unclosed cURL quote.");
  finish();
  return tokens;
}

const sensitive = /^(authorization|proxy-authorization|cookie|x-api-key|x-auth-token)$/i;

export function importCurl(source: string) {
  const tokens = tokenize(source.replace(/\r\n?/g, "\n"));
  if (tokens[0] !== "curl") throw new Error("Paste a command beginning with curl.");
  const request = emptyHttp();
  const headers: string[] = [];
  const data: string[] = [];
  let credential: string | undefined;
  let method: string | undefined;
  let json = false;
  let suppressContentType = false;
  function authenticate(auth: HttpRequest["auth"], value: string) {
    if (credential !== undefined || !value || /[\r\n]/.test(value))
      throw new Error("Expected one credential.");
    request.auth = auth;
    credential = value;
  }
  for (let i = 1; i < tokens.length; i++) {
    const token = tokens[i]!;
    const flag = /^-[XHud].+/.test(token) ? token.slice(0, 2) : token;
    const argument = () => {
      const value = token.slice(flag.length) || tokens[++i];
      if (value === undefined) throw new Error("Missing cURL argument.");
      return value;
    };
    if (flag === "-X" || flag === "--request") method = argument().toUpperCase();
    else if (flag === "-I" || flag === "--head") method = "HEAD";
    else if (flag === "-u" || flag === "--user") authenticate("basic", argument());
    else if (flag === "-H" || flag === "--header") {
      const header = argument();
      const parts = /^([^:\s]+):\s*(.*)$/.exec(header);
      if (!parts || /[\r\n]/.test(header)) throw new Error("Expected a single Header: value.");
      const name = parts[1]!;
      const value = parts[2]!;
      if (/^content-type$/i.test(name) && !value) suppressContentType = true;
      else if (/^authorization$/i.test(name) && /^bearer /i.test(value))
        authenticate("bearer", value.slice(7));
      else if (/^authorization$/i.test(name) && /^basic /i.test(value)) {
        const bytes = Uint8Array.from(atob(value.slice(6)), (c) => c.charCodeAt(0));
        authenticate("basic", new TextDecoder("utf-8", { fatal: true }).decode(bytes));
      } else if (/^x-api-key$/i.test(name)) authenticate("api-key", value);
      else if (sensitive.test(name))
        throw new Error("Remove unsupported private headers before importing.");
      else headers.push(header);
    } else if (["-d", "--data", "--data-raw", "--data-binary", "--json"].includes(flag)) {
      const value = argument();
      if (flag !== "--data-raw" && value.startsWith("@"))
        throw new Error("File uploads are unsupported.");
      if (flag === "--json") json = true;
      data.push(value);
    } else if (["-s", "--silent", "--compressed", "--globoff", "-g"].includes(flag)) continue;
    else {
      if (flag.startsWith("-") && flag !== "--url") throw new Error("Unsupported cURL option.");
      if (request.url) throw new Error("Import one URL at a time.");
      request.url = flag === "--url" ? argument() : token;
    }
  }
  parseHttpUrl(request.url);
  if (method !== undefined && !/^[A-Z]+$/.test(method)) throw new Error("Invalid HTTP method.");
  request.method = method ?? (data.length ? "POST" : "GET");
  if (data.length && !suppressContentType && !headers.some((line) => /^content-type:/i.test(line)))
    headers.push(
      "Content-Type: " + (json ? "application/json" : "application/x-www-form-urlencoded"),
    );
  if (json && !headers.some((line) => /^accept:/i.test(line)))
    headers.push("Accept: application/json");
  request.headers = headers.join("\n");
  request.body = data.join(json ? "" : "&");
  return { request, credential };
}

const quote = (value: string) => "'" + value.replaceAll("'", "'\\''") + "'";

/** No session credentials or prior response data are available to export. */
export function exportCurl(request: HttpRequest): string {
  const { method, url, headers, body } = prepareHttp({ ...request, auth: "none", assertions: "" });
  const args = [
    "curl",
    "--globoff",
    ...(method === "HEAD" ? ["--head"] : ["-X", method]),
    quote(url.href),
  ];
  for (const [name, value] of headers) {
    args.push("-H", quote(`${name}: ${sensitive.test(name) ? "<redacted>" : value}`));
  }
  if (request.auth === "bearer") args.push("-H", "'Authorization: Bearer <token>'");
  if (request.auth === "basic") args.push("-u", "'<username>:<password>'");
  if (request.auth === "api-key") args.push("-H", "'X-API-Key: <key>'");
  if (body) {
    // Bun sends no implicit Content-Type for a string. Suppress curl's form default.
    if (!headers.has("content-type")) args.push("-H", "'Content-Type:'");
    args.push("--data-raw", quote(body));
  }
  return args.join(" ");
}
