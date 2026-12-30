import { useRef, useState, type Dispatch, type Ref, type SetStateAction } from "react";
import { fileName } from "../shared/cloud";
import {
  emptyHttp,
  resolveHttpUrl,
  validEnvironment,
  type HttpRequest,
  type HttpResponse,
} from "../shared/http";
import {
  httpItem,
  readHttpFile,
  selectedHttp,
  writeHttpFile,
  type HttpFile,
  type HttpItem,
} from "../shared/http-file";
import { exportCurl, importCurl } from "../shared/http-curl";
import { httpHistory } from "./http-history";
import { copyText } from "./clipboard";
import { errorMessage, rpc } from "./rpc";

export type HttpEntry = {
  path: string;
  workspace: string;
  environment: string;
  method: string;
  target: string;
  requestId: string;
  responseId: number;
  time: number;
  response: HttpResponse;
};

type Props = {
  source: string;
  change: (source: string) => void;
  path: string;
  workspace: string;
  shortcut?: string;
  sendRef: Ref<HTMLButtonElement>;
  history: HttpEntry[];
  setHistory: Dispatch<SetStateAction<HttpEntry[]>>;
};

const fields = {
  params: "One per line, e.g. page=2",
  headers: "Header: value per line\nContent-Type: application/json",
  body: 'Request body, e.g. {"name":"foobar"}',
  assertions: "One check per line\nstatus = 200\nbody.id = 42\nheaders.content-type contains json",
};
const methods = ["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"];
const tabs = ["body", "params", "headers", "auth", "assertions", "cURL", "source"] as const;
type SendState = { pending: true; message?: never } | { pending: false; message: string };
type Tab = (typeof tabs)[number];
const hasBody = (method: string) => ["POST", "PUT", "PATCH"].includes(method);
// Multiple requests can finish in the same millisecond.
let nextResponseId = 0;
const timestamp = (entry: HttpEntry) => new Date(entry.time).toLocaleTimeString();

function Responses({ entries, clear }: { entries: HttpEntry[]; clear: () => void }) {
  const [selected, setSelected] = useState<{ latest: number; index: number }>();
  const [preferredTab, setTab] = useState("body");
  const latest = entries[0];
  const entry =
    (selected && selected.latest === latest?.responseId && entries[selected.index]) || latest;
  if (!entry) return <div className="http-empty">The response will appear here.</div>;
  const { status, statusText, headers, body, elapsedMs, bytes, assertions } = entry.response;
  const tab = preferredTab === "checks" && !assertions.length ? "body" : preferredTab;
  const passed = assertions.filter((check) => check.passed).length;
  return (
    <section className="http-response" aria-label="Response">
      <div className="http-row">
        <strong role="status" className={status >= 400 ? "http-error" : "http-success"}>
          {status} {statusText}
        </strong>
        <span>
          {elapsedMs} ms · {bytes.toLocaleString()} B
        </span>
        <div className="http-row http-response-tabs">
          {["body", "headers", ...(assertions.length ? ["checks"] : [])].map((name) => (
            <button
              key={name}
              aria-label={"Response " + name}
              aria-pressed={tab === name}
              className={name === "checks" && passed < assertions.length ? "http-error" : ""}
              onClick={() => setTab(name)}
            >
              {name}
              {name === "checks" && assertions.length ? ` · ${passed}/${assertions.length}` : ""}
            </button>
          ))}
        </div>
        {entries.length > 1 && (
          <select
            aria-label="Response history"
            value={entries.indexOf(entry)}
            onChange={(event) => {
              setSelected({ latest: entries[0]!.responseId, index: Number(event.target.value) });
            }}
          >
            {entries.map((item, index) => (
              <option key={index} value={index}>
                {timestamp(item)} · {item.response.status} {item.method} {item.target}
              </option>
            ))}
          </select>
        )}
        <button className="http-clear" onClick={clear}>
          Clear history
        </button>
      </div>
      {tab === "checks" ? (
        <div className="http-checks">
          {assertions.map(({ rule, passed }, index) => (
            <div key={index} className={passed ? "http-success" : "http-error"}>
              {passed ? "Pass" : "Fail"} · {rule}
            </div>
          ))}
        </div>
      ) : (
        <pre>
          {tab === "headers"
            ? Object.entries(headers)
                .flatMap(([name, value]) => value.split("\n").map((line) => name + ": " + line))
                .join("\n")
            : typeof body === "string"
              ? body || "(empty body)"
              : JSON.stringify(body, null, 2)}
        </pre>
      )}
    </section>
  );
}

function variableRows(text: string) {
  return text
    ? text.split("\n").map((line) => {
        const split = line.indexOf("=");
        return split < 0
          ? ([line, ""] as const)
          : ([line.slice(0, split), line.slice(split + 1)] as const);
      })
    : [];
}

function Variables({ file, update }: { file: HttpFile; update: (next: HttpFile) => void }) {
  const { environment, environments } = file;
  const [name, setName] = useState("");
  // Only keep unfinished rows while they still match the saved text.
  // Undo or workspace sync can replace the source while the drawer stays open.
  const stored = environments[environment]!;
  const [draft, setDraft] = useState<{ value: string; rows: ReturnType<typeof variableRows> }>();
  const rows =
    draft?.value === stored ? draft.rows : variableRows(stored).filter(([key, val]) => key || val);
  function save(next: typeof rows) {
    const value = next
      .filter(([key]) => key.trim())
      .map(([key, val]) => key.trim() + "=" + val)
      .join("\n");
    setDraft({ value, rows: next.filter(([key, val]) => key || val) });
    update({ ...file, environments: { ...environments, [environment]: value } });
  }
  return (
    <section className="http-variables" aria-label="Shared variables">
      {[...rows, ["", ""] as const].map(([key, value], i) => (
        <div className="http-row" key={i}>
          <input
            aria-label={`Variable name ${i + 1}`}
            placeholder="Name, e.g. user"
            value={key}
            onChange={(event) => {
              const next = rows.slice();
              next[i] = [event.target.value.replaceAll("=", ""), value];
              save(next);
            }}
          />
          <input
            aria-label={`Variable value ${i + 1}`}
            placeholder="Value, e.g. foobar"
            value={value}
            onChange={(event) => {
              const next = rows.slice();
              next[i] = [key, event.target.value];
              save(next);
            }}
          />
          <button
            aria-label={`Remove variable ${i + 1}`}
            disabled={i === rows.length}
            onClick={() => save(rows.filter((_, index) => index !== i))}
          >
            ×
          </button>
        </div>
      ))}
      {rows.some(([key, val]) => !key.trim() && val) && (
        <span role="alert" className="http-error">
          Add a name to save this value.
        </span>
      )}
      <span>
        Choose Insert variable next to the path or body. Variables can sync. Keep secrets in Auth.
      </span>
      <details>
        <summary>Environments</summary>
        <div className="http-row">
          <input
            aria-label="New environment"
            placeholder="New environment"
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
          <button
            disabled={!validEnvironment(name.trim()) || Object.hasOwn(environments, name.trim())}
            onClick={() => {
              update({
                ...file,
                environment: name.trim(),
                environments: { ...environments, [name.trim()]: "" },
              });
              setName("");
            }}
          >
            Add environment
          </button>
          {Object.keys(environments).length > 1 && (
            <button
              onClick={() => {
                const next = { ...environments };
                delete next[environment];
                update({ ...file, environments: next, environment: Object.keys(next)[0]! });
              }}
            >
              Remove {environment}
            </button>
          )}
        </div>
      </details>
    </section>
  );
}

export function HttpPlayground({
  source,
  change,
  path,
  workspace,
  shortcut,
  sendRef,
  history,
  setHistory,
}: Props) {
  const [selected, setSelected] = useState("");
  const [panel, setPanel] = useState<Tab | null | undefined>();
  const [showVariables, setShowVariables] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [sends, setSends] = useState(new Map<string, SendState>());
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [curl, setCurl] = useState("");
  const [secrets, setSecrets] = useState(new Map<string, { scope: string; value: string }>());
  const [chains, setChains] = useState(new Map<string, number>());
  const targetInput = useRef<HTMLInputElement>(null);
  const focused = useRef(new WeakSet<HTMLElement>());
  const fieldInput = useRef<HTMLTextAreaElement>(null);
  let file: HttpFile;
  let parseError = "";
  try {
    file = readHttpFile(source);
  } catch (reason) {
    file = readHttpFile("");
    parseError = errorMessage(reason);
  }
  const { requests, baseUrl, environment, environments } = file;
  const item = requests.find((r) => r.id === selected) ?? requests[0]!;
  const { id, method, url, auth } = item;
  const request = selectedHttp(file, id);
  const sendKey = environment + ":" + id;
  const sending = sends.get(sendKey);
  const belongsToRequest = (key: string) => key.slice(key.indexOf(":") + 1) === id;
  function setSendState(state?: SendState) {
    setSends((current) => {
      const next = new Map(current);
      if (state) next.set(sendKey, state);
      else next.delete(sendKey);
      return next;
    });
  }
  const defaultTab = hasBody(method) || item.body ? "body" : null;
  const tab = parseError ? "source" : panel === undefined ? defaultTab : panel;
  const variables = variableRows(environments[environment]!)
    .map(([key]) => key.trim())
    .filter(Boolean);
  const available = history.filter(
    (entry) => entry.workspace === workspace && entry.environment === environment,
  );
  const inFile = available.filter((entry) => entry.path === path);
  const entries = inFile.filter((entry) => entry.requestId === id);
  const chain = available.find((entry) => entry.responseId === chains.get(sendKey));
  const previous = (chain ?? entries[0])?.response;
  function destination(doc: HttpRequest) {
    try {
      const resolved = resolveHttpUrl(doc, { previous }).url;
      return {
        href: resolved.href,
        scope: JSON.stringify([workspace, doc.auth, doc.environment, resolved.origin]),
      };
    } catch {
      return { href: "", scope: "" };
    }
  }
  const { href, scope } = destination(request);
  const secret = secrets.get(id);
  const credential = scope && secret?.scope === scope ? secret.value : "";
  function remember(value: string, key = scope) {
    const next = new Map(secrets);
    if (value) next.set(id, { scope: key, value });
    else next.delete(id);
    setSecrets(next);
  }
  function reset() {
    setError("");
    setNotice("");
    setRemoving(false);
  }
  function update(next: HttpFile) {
    reset();
    if (sending?.message) setSendState();
    change(writeHttpFile(next));
  }
  function edit(patch: Partial<HttpItem>) {
    update({ ...file, requests: requests.map((r) => (r === item ? { ...r, ...patch } : r)) });
  }
  function select(key: string) {
    reset();
    setCurl("");
    setSelected(key);
    setPanel(undefined);
  }
  function add() {
    let n = 1;
    while (requests.some((r) => r.id === "request-" + n)) n++;
    const next = httpItem(emptyHttp(), "request-" + n);
    update({ ...file, requests: [...requests, next] });
    select(next.id);
    requestAnimationFrame(() => {
      targetInput.current?.focus();
      targetInput.current
        ?.closest(".http-playground")
        ?.querySelector('.http-list [aria-pressed="true"]')
        ?.scrollIntoView({ block: "nearest", inline: "nearest" });
    });
  }
  function remove() {
    const rest = requests.filter((r) => r !== item);
    remember("");
    setChains((current) => new Map([...current].filter(([key]) => !belongsToRequest(key))));
    setSends((current) => new Map([...current].filter(([key]) => !belongsToRequest(key))));
    setHistory((current) =>
      current.filter(
        (entry) => entry.workspace !== workspace || entry.path !== path || entry.requestId !== id,
      ),
    );
    update({ ...file, requests: rest });
    select(rest[Math.min(requests.indexOf(item), rest.length - 1)]!.id);
  }
  const usesPrevious = [baseUrl, url, item.body, item.params, item.headers, item.assertions].some(
    (text) => /\{\{\s*previous\./.test(text),
  );
  const importing = tab === "cURL" && !!curl.trim();
  async function send() {
    if (sending?.pending || importing || parseError) return;
    setSendState({ pending: true });
    reset();
    try {
      const response = await rpc.request.sendHttp({
        path,
        source,
        context: {
          requestId: id,
          credential,
          previous: usesPrevious ? previous : undefined,
        },
      });
      const target = url.split(/[?#]/, 1)[0]!.slice(0, 100);
      const entry = {
        path,
        workspace,
        requestId: id,
        environment,
        method,
        target,
        response,
        responseId: ++nextResponseId,
        time: Date.now(),
      };
      setHistory((current) => httpHistory([entry, ...current]));
      setSendState();
    } catch (reason) {
      setSendState({ pending: false, message: errorMessage(reason) });
    }
  }
  function loadCurl() {
    try {
      const { request: imported, credential } = importCurl(curl);
      const replacement = httpItem(imported, id);
      remember(credential ?? "", destination({ ...request, ...replacement }).scope);
      edit(replacement);
      setCurl("");
      setPanel(credential ? "auth" : undefined);
    } catch (reason) {
      setError(errorMessage(reason));
    }
  }
  async function copyCurl() {
    reset();
    try {
      const ok = await copyText(exportCurl(request));
      setNotice(
        ok ? "Copied cURL with private credentials omitted." : "Could not copy to the clipboard.",
      );
    } catch (reason) {
      setError(errorMessage(reason));
    }
  }
  function insert(field: keyof typeof fields | "url") {
    if (!variables.length && !available.length) return null;
    return (
      <select
        aria-label={`Insert variable in ${field}`}
        value=""
        onChange={(event) => {
          const input = (field === "url" ? targetInput : fieldInput).current;
          if (!input || !event.target.value) return;
          const token = "{{" + event.target.value + "}}";
          const visited = focused.current.has(input);
          const start = visited ? (input.selectionStart ?? input.value.length) : input.value.length;
          const end = visited ? (input.selectionEnd ?? start) : start;
          if (event.target.value.startsWith("previous.") && !previous && inFile[0]) {
            setChains((current) => new Map(current).set(sendKey, inFile[0]!.responseId));
          }
          edit({ [field]: input.value.slice(0, start) + token + input.value.slice(end) });
          requestAnimationFrame(() => {
            input.focus();
            input.setSelectionRange(start + token.length, start + token.length);
          });
        }}
      >
        <option value="">{variables.length ? "Insert variable" : "Insert result"}</option>
        {variables.map((key, i) => (
          <option key={i} value={key}>
            {key}
          </option>
        ))}
        {!!available.length && (
          <optgroup label="Previous response">
            <option value="previous.body.id">Body ID</option>
            <option value="previous.status">Status</option>
            <option value="previous.body">Body</option>
          </optgroup>
        )}
      </select>
    );
  }
  return (
    <section
      className="http-playground"
      aria-label="HTTP playground"
      spellCheck={false}
      autoCorrect="off"
      autoCapitalize="off"
    >
      <div className="http-row http-shared" role="group" aria-label="Shared settings">
        <label>
          Base URL
          <input
            aria-label="Base URL"
            value={baseUrl}
            placeholder="https://api.example.com"
            disabled={!!parseError}
            onChange={(e) => update({ ...file, baseUrl: e.target.value })}
          />
        </label>
        {(Object.keys(environments).length > 1 || environment !== "default") && (
          <select
            aria-label="Environment"
            value={environment}
            onChange={(e) => update({ ...file, environment: e.target.value })}
          >
            {Object.keys(environments).map((name) => (
              <option key={name}>{name}</option>
            ))}
          </select>
        )}
        <button
          disabled={!!parseError}
          aria-expanded={showVariables}
          onClick={() => {
            reset();
            setShowVariables(!showVariables);
          }}
        >
          Variables{variables.length ? " · " + variables.length : ""}
        </button>
      </div>
      {showVariables && !parseError && <Variables key={environment} file={file} update={update} />}
      <div className="http-row http-switcher">
        <div className="http-list" role="group" aria-label="Requests">
          {requests.map((r) => {
            const state = sends.get(environment + ":" + r.id);
            const status = inFile.find((entry) => entry.requestId === r.id)?.response.status;
            return (
              <div key={r.id} className="http-item">
                <button
                  className="http-select"
                  aria-pressed={id === r.id}
                  disabled={!!parseError}
                  title={r.id + " · " + r.method + " " + r.url}
                  aria-label={r.method + " " + (r.url || "New request") + " (" + r.id + ")"}
                  onClick={() => {
                    if (r !== item) select(r.id);
                  }}
                >
                  <strong>{r.method}</strong>
                  <span>{r.url || "New request"}</span>
                  {state?.pending ? (
                    <small>…</small>
                  ) : state?.message ? (
                    <small className="http-error">!</small>
                  ) : (
                    status && (
                      <small className={status >= 400 ? "http-error" : "http-success"}>
                        {status}
                      </small>
                    )
                  )}
                </button>
                {r === item && requests.length > 1 && (
                  <button
                    className="http-remove"
                    aria-label="Remove request"
                    title="Remove request"
                    disabled={[...sends].some(
                      ([key, state]) => belongsToRequest(key) && state.pending,
                    )}
                    onClick={() => setRemoving(!removing)}
                  >
                    ×
                  </button>
                )}
              </div>
            );
          })}
        </div>
        <button onClick={add} disabled={!!parseError}>
          + Request
        </button>
      </div>
      {removing && !parseError && requests.length > 1 && (
        <div className="http-row">
          Remove this request?<button onClick={remove}>Remove</button>
          <button onClick={() => setRemoving(false)}>Cancel</button>
        </div>
      )}
      <div className="http-row http-target">
        <select
          aria-label="Method"
          disabled={!!parseError}
          value={method}
          onChange={(event) => {
            edit({ method: event.target.value });
            if (panel === null) setPanel(undefined);
          }}
        >
          {Array.from(new Set([...methods, method])).map((name) => (
            <option key={name}>{name}</option>
          ))}
        </select>
        <input
          key={id}
          ref={targetInput}
          onFocus={(event) => focused.current.add(event.currentTarget)}
          aria-label="URL"
          disabled={!!parseError}
          value={url}
          placeholder={baseUrl ? "/users?name=foobar" : "Full URL or /path"}
          onChange={(event) => edit({ url: event.target.value })}
        />
        {insert("url")}
        <button
          className="http-send"
          ref={sendRef}
          disabled={sending?.pending || importing || !!parseError}
          onClick={send}
        >
          {sending?.pending ? "Sending…" : "Send"} {shortcut}
        </button>
      </div>
      {href && (baseUrl || url.includes("{{") || item.params || auth !== "none") && (
        <div className="http-origin" title={href}>
          {href}
        </div>
      )}
      <div className="http-row http-tabs">
        {tabs.map((name) => (
          <button
            key={name}
            disabled={!!parseError}
            aria-pressed={tab === name}
            onClick={() => {
              reset();
              setPanel(tab === name ? null : name);
              if (name !== "cURL") setCurl("");
              if (name === "source") setShowVariables(false);
            }}
          >
            {name}
            {name === "auth" && auth !== "none" ? " · " + auth : ""}
            {name in fields && item[name as keyof typeof fields].trim() && (
              <span aria-label="configured" className="http-dot" />
            )}
          </button>
        ))}
      </div>
      {tab && (
        <div className="http-request">
          {tab === "auth" ? (
            <>
              <div className="http-row">
                <select
                  aria-label="Authentication"
                  value={auth}
                  onChange={(event) => {
                    remember("");
                    edit({ auth: event.target.value as HttpRequest["auth"] });
                  }}
                >
                  <option value="none">No auth</option>
                  <option value="bearer">Bearer token</option>
                  <option value="basic">Basic</option>
                  <option value="api-key">X-API-Key</option>
                </select>
                {auth !== "none" && (
                  <input
                    type="password"
                    autoComplete="off"
                    disabled={!scope}
                    aria-label="Private credential"
                    value={credential}
                    placeholder={
                      !scope
                        ? "Resolve the URL first"
                        : auth === "basic"
                          ? "username:password"
                          : "Private value"
                    }
                    onChange={(event) => remember(event.target.value)}
                  />
                )}
              </div>
              <span>Credentials stay in memory for this request, environment and origin.</span>
            </>
          ) : tab === "cURL" ? (
            <>
              <textarea
                aria-label="cURL command"
                placeholder="Paste one cURL command to replace this request"
                value={curl}
                onChange={(event) => setCurl(event.target.value)}
              />
              <div className="http-row">
                <button disabled={!importing} onClick={loadCurl}>
                  Replace from cURL
                </button>
                <button onClick={copyCurl}>Copy as cURL</button>
              </div>
              <span>Check for secrets before replacing or copying. Saved fields can sync.</span>
            </>
          ) : tab === "source" ? (
            <textarea
              aria-label="source"
              value={source}
              onChange={(event) => {
                setPanel("source");
                setShowVariables(false);
                reset();
                change(event.target.value);
              }}
            />
          ) : (
            <>
              {(variables.length > 0 || available.length > 0 || tab === "body") && (
                <div className="http-row">
                  {tab === "body" && (
                    <select
                      aria-label="Content type"
                      value={
                        /^content-type:\s*application\/json\b/im.test(item.headers)
                          ? "json"
                          : /^content-type:/im.test(item.headers)
                            ? "custom"
                            : "text"
                      }
                      onChange={(event) => {
                        const headers = item.headers
                          .split("\n")
                          .filter((line) => !/^content-type:/i.test(line));
                        if (event.target.value === "json")
                          headers.unshift("Content-Type: application/json");
                        edit({ headers: headers.join("\n").trimEnd() });
                      }}
                    >
                      <option value="text">Raw body</option>
                      <option value="json">JSON</option>
                      <option value="custom" disabled>
                        Custom type
                      </option>
                    </select>
                  )}
                  {insert(tab)}
                </div>
              )}
              <textarea
                key={sendKey + ":" + tab}
                ref={fieldInput}
                onFocus={(event) => focused.current.add(event.currentTarget)}
                aria-label={tab}
                placeholder={fields[tab]}
                value={item[tab]}
                onChange={(event) => edit({ [tab]: event.target.value })}
              />
            </>
          )}
        </div>
      )}
      {!!available.length && usesPrevious && (
        <label className="http-chain">
          Chain from
          <select
            aria-label="Chain from"
            value={chain ? available.indexOf(chain) : -1}
            onChange={(event) => {
              const next = new Map(chains);
              const entry = available[Number(event.target.value)];
              if (entry) next.set(sendKey, entry.responseId);
              else next.delete(sendKey);
              setChains(next);
            }}
          >
            <option value={-1}>Latest for this request</option>
            {available.map((entry, i) => (
              <option key={i} value={i}>
                {fileName(entry.path)} · {entry.method} {entry.target} · {timestamp(entry)}
              </option>
            ))}
          </select>
        </label>
      )}
      {(parseError || error || sending?.message) && (
        <div role="alert" className="http-error">
          {parseError || error || sending?.message}
        </div>
      )}
      {notice && <span role="status">{notice}</span>}
      <Responses
        key={sendKey}
        entries={entries}
        clear={() => setHistory((current) => current.filter((entry) => !entries.includes(entry)))}
      />
    </section>
  );
}
