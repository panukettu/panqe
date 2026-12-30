import { prepareHttp, type HttpContext, type HttpResponse } from "../shared/http";
import { readHttpFile, selectedHttp } from "../shared/http-file";

const MAX_BYTES = 1024 * 1024;

/** The scripting entry point has no access to the playground's private state. */
export async function executeHttp(source: string): Promise<HttpResponse> {
  return sendHttp(source, {});
}

export async function sendHttp(source: string, context: HttpContext): Promise<HttpResponse> {
  const { method, url, headers, body, assertions } = prepareHttp(
    selectedHttp(readHttpFile(source), context.requestId),
    context,
  );
  // Stay below the webview RPC deadline. Do not silently send to another destination.
  const signal = AbortSignal.timeout(8000);
  const started = performance.now();
  let response: Response;
  let text = "";
  let bytes = 0;
  try {
    response = await fetch(url, {
      method,
      headers,
      body: body || undefined,
      redirect: "manual",
      signal,
    });
    if (response.body) {
      const decoder = new TextDecoder();
      for await (const chunk of response.body) {
        bytes += chunk.byteLength;
        if (bytes > MAX_BYTES) break;
        text += decoder.decode(chunk, { stream: true });
      }
      text += decoder.decode();
    }
  } catch {
    // Fetch errors can include the resolved URL.
    throw new Error(
      signal.aborted
        ? "Request timed out after 8 seconds."
        : "HTTP request failed. Check the URL and connection.",
    );
  }
  if (bytes > MAX_BYTES) throw new Error("Response exceeds the 1 MiB playground limit.");
  const responseHeaders = Object.fromEntries(response.headers);
  const cookies = response.headers.getSetCookie();
  if (cookies.length) responseHeaders["set-cookie"] = cookies.join("\n");
  const result: HttpResponse = {
    status: response.status,
    statusText: response.statusText,
    headers: responseHeaders,
    body: text,
    elapsedMs: Math.round(performance.now() - started),
    bytes,
    assertions: [],
  };
  if (
    response.headers.get("content-type")?.toLowerCase().includes("json") ||
    /^\s*[[{]/.test(text)
  ) {
    try {
      // Bun supplies the original token even when the parsed number has already rounded.
      result.body = JSON.parse(text, (_key, value, context?: { source?: string }) => {
        const source = context?.source;
        return typeof value === "number" &&
          !Number.isSafeInteger(value) &&
          source &&
          /^-?\d+$/.test(source)
          ? source
          : value;
      });
    } catch {
      /* Keep malformed JSON readable. */
    }
  }
  result.assertions = assertions.map((check) => check(result));
  return result;
}
