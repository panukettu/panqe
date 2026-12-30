export const isHttp = (path?: string) => !!path?.toLowerCase().endsWith(".http");

export type HttpRequest = {
  method: string;
  url: string;
  baseUrl: string;
  params: string;
  headers: string;
  body: string;
  environment: string;
  environments: Record<string, string>;
  auth: "none" | "bearer" | "basic" | "api-key";
  assertions: string;
  comments: string[];
};

export type HttpResponse = {
  status: number;
  statusText: string;
  headers: Record<string, string>;
  body: unknown;
  elapsedMs: number;
  bytes: number;
  assertions: { rule: string; passed: boolean }[];
};

/** Never serialized into the request file. */
export type HttpContext = {
  requestId?: string;
  credential?: string;
  previous?: Pick<HttpResponse, "status" | "headers" | "body">;
};

export const emptyHttp = (): HttpRequest => ({
  method: "GET",
  url: "",
  baseUrl: "",
  params: "",
  headers: "",
  body: "",
  environment: "default",
  environments: { default: "" },
  auth: "none",
  assertions: "",
  comments: [],
});

export const validEnvironment = (name: string) => /^[\w.-]+$/.test(name);

/** One request, including any inherited file settings. */
export function readHttp(
  source: string,
  part: "single" | "settings" | "item" = "single",
): HttpRequest {
  const request = emptyHttp();
  if (!source.trim()) return request;
  const lines = source.replace(/\r\n?/g, "\n").split("\n");
  const variables = new Map<string, string[]>();
  const params: string[] = [];
  const assertions: string[] = [];
  let active: string | undefined;
  let index = 0;
  for (; index < lines.length; index++) {
    const line = lines[index]!;
    if (!line.trim()) continue;
    if (!line.startsWith("#")) break;
    const [, directive, value = ""] = /^# @(\S+)(?: (.*))?$/.exec(line) ?? [];
    if (directive) {
      const shared = ["base", "env", "var", "use"].includes(directive);
      if (part === "settings" && !shared)
        throw new Error("Put request settings below a ### request line.");
      if (part === "item" && shared)
        throw new Error("Put shared settings above the first ### request.");
    }
    switch (directive) {
      case "base":
        request.baseUrl = value;
        break;
      case "env":
        if (!validEnvironment(value) || variables.has(value))
          throw new Error("Invalid or duplicate environment name.");
        active = value;
        variables.set(value, []);
        break;
      case "var":
        if (!active) throw new Error("Add # @env before # @var.");
        variables.get(active)!.push(value);
        break;
      case "use":
        request.environment = value;
        break;
      case "auth":
        if (value !== "bearer" && value !== "basic" && value !== "api-key" && value !== "none")
          throw new Error("Unknown authentication mode.");
        request.auth = value;
        break;
      case "param":
        params.push(value);
        break;
      case "assert":
        assertions.push(value);
        break;
      case undefined:
        request.comments.push(line);
        break;
      default:
        throw new Error("Unsupported HTTP directive.");
    }
  }
  if (variables.size) {
    request.environments = Object.fromEntries(
      [...variables].map(([key, values]) => [key, values.join("\n")]),
    );
    if (!Object.hasOwn(request.environments, request.environment))
      throw new Error("Select an existing environment with # @use.");
  } else if (request.environment !== "default") throw new Error("Unknown environment.");
  if (part === "settings") return request;
  request.params = params.join("\n");
  request.assertions = assertions.join("\n");
  const match = /^([a-zA-Z]+) (.*)$/.exec(lines[index] ?? "");
  if (!match)
    throw new Error(
      "Expected METHOD URL, then headers and an optional blank line before the body.",
    );
  request.method = match[1]!.toUpperCase();
  request.url = match[2]!.replace(/\s+HTTP\/\d+(?:\.\d+)?\s*$/i, "");
  const separator = lines.indexOf("", index + 1);
  request.headers = lines
    .slice(index + 1, separator === -1 ? undefined : separator)
    .map((line) => (line === " " ? "" : line))
    .join("\n");
  if (separator !== -1) request.body = lines.slice(separator + 1).join("\n");
  return request;
}

export function writeHttp(request: HttpRequest, part: "single" | "settings" = "single"): string {
  const lines = [...request.comments];
  function directive(key: string, value: string) {
    if (value) for (const line of value.split("\n")) lines.push(`# @${key} ${line}`);
  }
  directive("base", request.baseUrl);
  const environments = Object.entries(request.environments);
  if (
    environments.length > 1 ||
    request.environment !== "default" ||
    request.environments["default"]
  ) {
    directive("use", request.environment);
    for (const [name, vars] of environments) {
      directive("env", name);
      directive("var", vars);
    }
  }
  if (part === "settings") return lines.length ? lines.join("\n") + "\n" : "";
  if (request.auth !== "none") directive("auth", request.auth);
  directive("param", request.params);
  directive("assert", request.assertions);
  lines.push(`${request.method} ${request.url}`);
  // A single space keeps empty lines in a header draft distinct from the body separator.
  if (request.headers) lines.push(...request.headers.split("\n").map((line) => line || " "));
  if (request.body) lines.push("", request.body);
  return lines.join("\n");
}

function pairs(text: string, delimiter: string, label: string) {
  return text
    .split("\n")
    .filter((line) => line.trim())
    .map((line) => {
      const split = line.indexOf(delimiter);
      const name = line.slice(0, split).trim();
      if (split < 1 || !name) throw new Error(`Expected ${label} in the request.`);
      return [name, line.slice(split + 1).trim()] as const;
    });
}

function lookup(previous: HttpContext["previous"], path: string): unknown {
  if (!previous) return undefined;
  if (path === "status") return previous.status;
  if (path.startsWith("headers.")) {
    const name = path.slice(8).toLowerCase();
    return Object.hasOwn(previous.headers, name) ? previous.headers[name] : undefined;
  }
  if (path === "body") return previous.body;
  if (!path.startsWith("body.")) return undefined;
  let value = previous.body;
  for (const part of path.slice(5).split(".")) {
    if (!value || typeof value !== "object" || !Object.hasOwn(value, part)) return undefined;
    value = (value as Record<string, unknown>)[part];
  }
  return value;
}

const asText = (value: unknown) => (typeof value === "string" ? value : JSON.stringify(value));

export function parseHttpUrl(text: string) {
  try {
    const url = new URL(text);
    if (
      ["http:", "https:"].includes(url.protocol) &&
      !url.username &&
      !url.password &&
      !/[\r\n]/.test(text)
    )
      return url;
  } catch {
    // URL constructor errors can contain the resolved URL.
  }
  throw new Error("Enter an HTTP(S) URL without embedded credentials.");
}

export function resolveHttpUrl(request: HttpRequest, context: HttpContext = {}) {
  const vars = new Map(pairs(request.environments[request.environment]!, "=", "variable=value"));
  const expand = (text: string) =>
    text.replace(/\{\{([^{}\r\n]*)\}\}/g, (_, key: string) => {
      const name = key.trim();
      const value = name.startsWith("previous.")
        ? lookup(context.previous, name.slice(9))
        : vars.get(name);
      if (value === undefined) throw new Error(`No value for {{${name}}}.`);
      return asText(value);
    });
  const target = expand(request.url).trim();
  if (!target) throw new Error("Enter a path or a full URL.");
  let url: URL;
  if (/^[a-z][a-z0-9+.-]*:/i.test(target)) {
    url = parseHttpUrl(target);
  } else {
    if (!request.baseUrl.trim()) throw new Error("Set a base URL above or enter a full URL.");
    const base = parseHttpUrl(expand(request.baseUrl).trim());
    if (/[?#]/.test(base.href))
      throw new Error("Put query parameters in the request path, not the base URL.");
    // Append to the base path even for a leading slash. A path cannot change the host.
    url = parseHttpUrl(base.href.replace(/\/+$/, "") + "/" + target.replace(/^\/+/, ""));
  }
  for (const [name, value] of pairs(request.params, "=", "parameter=value"))
    url.searchParams.append(expand(name), expand(value));
  return { url, expand };
}

export function prepareHttp(request: HttpRequest, context: HttpContext = {}) {
  const { url, expand } = resolveHttpUrl(request, context);
  const headers = new Headers();
  for (const [name, value] of pairs(request.headers, ":", "Header: value")) {
    if (/^(host|content-length|transfer-encoding)$/i.test(name))
      throw new Error("Host, Content-Length and Transfer-Encoding are managed automatically.");
    const expanded = expand(value);
    if (/[\r\n]/.test(expanded)) throw new Error("Unexpected newline in header.");
    headers.append(name, expanded);
  }
  const { auth, method } = request;
  if (auth !== "none") {
    const credential = context.credential;
    if (!credential || /[\r\n]/.test(credential))
      throw new Error("Enter a private credential in Auth.");
    const name = auth === "api-key" ? "X-API-Key" : "Authorization";
    if (headers.has(name)) throw new Error(`Remove ${name} from Headers before using Auth.`);
    if (auth === "basic" && !credential.includes(":"))
      throw new Error("Enter username:password in Auth.");
    const value =
      auth === "basic"
        ? "Basic " +
          btoa(
            Array.from(new TextEncoder().encode(credential), (byte) =>
              String.fromCharCode(byte),
            ).join(""),
          )
        : auth === "bearer"
          ? "Bearer " + credential
          : credential;
    headers.set(name, value);
  }
  let body = expand(request.body);
  if (method === "GET" || method === "HEAD") {
    if (body.trim()) throw new Error(`${method} cannot send a body.`);
    body = "";
  }
  const assertions = request.assertions
    .split("\n")
    .filter((line) => line.trim())
    .map((rule) => {
      const match = /^(status|headers\.\S+|body(?:\.\S+)?)\s+(=|contains)\s+(.*)$/.exec(
        rule.trim(),
      );
      if (!match)
        throw new Error("Expected an assertion like status = 200 or body.id contains abc.");
      const expected = expand(match[3]!);
      return (response: HttpResponse) => {
        const actual = lookup(response, match[1]!);
        const passed =
          actual !== undefined &&
          (match[2] === "=" ? asText(actual) === expected : asText(actual).includes(expected));
        return { rule, passed };
      };
    });
  return { method, url, headers, body, assertions };
}
