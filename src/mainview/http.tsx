import { useState, type Dispatch, type Ref, type SetStateAction } from "react";
import { fileName } from "../shared/cloud";
import {
  emptyHttp,
  readHttp,
  resolveHttpUrl,
  validEnvironment,
  writeHttp,
  type HttpRequest,
  type HttpResponse,
} from "../shared/http";
import { exportCurl, importCurl } from "../shared/http-curl";
import { copyText } from "./clipboard";
import { errorMessage, rpc } from "./rpc";

export type HttpEntry = {
  path: string;
  workspace: string;
  environment: string;
  method: string;
  target: string;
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
  params: "name=value per line, added to the URL\npage={{page}}",
  headers: "Header: value per line\nContent-Type: application/json",
  body: 'Request body, e.g. {"name":"{{name}}"}',
  assertions: "One check per line\nstatus = 200\nbody.id = 42\nheaders.content-type contains json",
};
const methods = ["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"];
const tabs = [
  "params",
  "headers",
  "body",
  "auth",
  "variables",
  "assertions",
  "source",
  "cURL",
] as const;
const timestamp = (entry: HttpEntry) => new Date(entry.time).toLocaleTimeString();

function Responses({ entries, clear }: { entries: HttpEntry[]; clear: () => void }) {
  const [selected, setSelected] = useState<HttpEntry>();
  const [tab, setTab] = useState("body");
  const entry = selected && entries.includes(selected) ? selected : entries[0];
  if (!entry) return <div className="http-empty">Send a request to see the response here.</div>;
  const { status, statusText, headers, body, elapsedMs, bytes, assertions } = entry.response;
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
        <select
          aria-label="Response history"
          value={entries.indexOf(entry)}
          onChange={(event) => setSelected(entries[Number(event.target.value)])}
        >
          {entries.map((item, index) => (
            <option key={index} value={index}>
              {timestamp(item)} · {item.response.status} {item.method} {item.target}
            </option>
          ))}
        </select>
        <button onClick={clear}>Clear history</button>
      </div>
      <div className="http-row">
        {["body", "headers", "checks"].map((name) => (
          <button
            key={name}
            aria-pressed={tab === name}
            className={name === "checks" && passed < assertions.length ? "http-error" : ""}
            onClick={() => setTab(name)}
          >
            {name}
            {name === "checks" && assertions.length ? ` · ${passed}/${assertions.length}` : ""}
          </button>
        ))}
      </div>
      {tab === "checks" ? (
        <div className="http-checks">
          {!assertions.length && "No assertions for this response."}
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
  const [selectedTab, setTab] = useState<(typeof tabs)[number]>("params");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [curl, setCurl] = useState("");
  const [envName, setEnvName] = useState("");
  const [secret, setSecret] = useState<{ scope: string; value: string }>();
  const [chain, setChain] = useState<HttpEntry>();
  let request: HttpRequest;
  let parseError = "";
  try {
    request = readHttp(source);
  } catch (reason) {
    request = emptyHttp();
    parseError = errorMessage(reason);
  }
  // Keep the source textarea mounted while a partially typed directive is invalid.
  const tab = parseError ? "source" : selectedTab;
  const { method, url, environment, environments, auth } = request;
  const available = history.filter(
    (item) => item.workspace === workspace && item.environment === environment,
  );
  const entries = available.filter((item) => item.path === path);
  const previous = (chain && available.includes(chain) ? chain : entries[0])?.response;
  function destination(doc: HttpRequest) {
    try {
      const { origin } = resolveHttpUrl(doc, { previous }).url;
      return { origin, scope: JSON.stringify([doc.auth, doc.environment, origin]) };
    } catch {
      return { origin: "", scope: "" };
    }
  }
  const { origin, scope } = destination(request);
  const credential = scope && secret?.scope === scope ? secret.value : "";
  function edit(patch: Partial<HttpRequest>) {
    setError("");
    setNotice("");
    change(writeHttp({ ...request, ...patch }));
  }
  function addEnvironment() {
    const name = envName.trim();
    if (!validEnvironment(name) || Object.hasOwn(environments, name)) {
      setError("Enter a unique name using letters, numbers, dots, underscores or hyphens.");
      return;
    }
    edit({ environment: name, environments: { ...environments, [name]: "" } });
    setEnvName("");
  }
  const importing = tab === "cURL" && !!curl.trim();
  async function send() {
    if (busy || importing || parseError) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const response = await rpc.request.sendHttp({
        path,
        source,
        context: { credential, previous: /\{\{\s*previous\./.test(source) ? previous : undefined },
      });
      const target = url.split(/[?#]/, 1)[0]!.slice(0, 100);
      const entry = { path, workspace, environment, method, target, response, time: Date.now() };
      setHistory((current) => [entry, ...current].slice(0, 12));
    } catch (reason) {
      setError(errorMessage(reason));
    } finally {
      setBusy(false);
    }
  }
  function loadCurl() {
    try {
      const { request: imported, credential } = importCurl(curl);
      setSecret(credential ? { scope: destination(imported).scope, value: credential } : undefined);
      edit(imported);
      setCurl("");
      setTab(credential ? "auth" : "headers");
    } catch (reason) {
      setError(errorMessage(reason));
    }
  }
  async function copyCurl() {
    setError("");
    try {
      const ok = await copyText(exportCurl(request));
      setNotice(
        ok ? "Copied cURL with private credentials omitted." : "Could not copy to the clipboard.",
      );
    } catch (reason) {
      setError(errorMessage(reason));
    }
  }
  return (
    <section
      className="http-playground"
      aria-label="HTTP playground"
      spellCheck={false}
      autoCorrect="off"
      autoCapitalize="off"
    >
      <div className="http-row http-target">
        <select
          aria-label="Method"
          disabled={!!parseError}
          value={method}
          onChange={(event) => edit({ method: event.target.value })}
        >
          {Array.from(new Set([...methods, method])).map((name) => (
            <option key={name}>{name}</option>
          ))}
        </select>
        <input
          aria-label="URL"
          disabled={!!parseError}
          value={url}
          placeholder="https://… or {{base}}/items"
          onChange={(event) => edit({ url: event.target.value })}
        />
        <button
          className="http-send"
          ref={sendRef}
          disabled={busy || importing || !!parseError}
          onClick={send}
        >
          {busy ? "Sending…" : "Send"} {shortcut}
        </button>
      </div>
      <div className="http-row">
        <label>
          Environment{" "}
          <select
            disabled={!!parseError}
            value={environment}
            onChange={(event) => edit({ environment: event.target.value })}
          >
            {Object.keys(environments).map((name) => (
              <option key={name}>{name}</option>
            ))}
          </select>
        </label>
        <label>
          Chain from{" "}
          <select
            disabled={!!parseError}
            value={chain && available.includes(chain) ? available.indexOf(chain) : -1}
            onChange={(event) => setChain(available[Number(event.target.value)])}
          >
            <option value={-1}>Latest in this file</option>
            {available.map((item, index) => (
              <option key={index} value={index}>
                {fileName(item.path)} · {timestamp(item)}
              </option>
            ))}
          </select>
        </label>
        {origin && (url.includes("{{") || auth !== "none") && (
          <span className="http-origin" title={origin}>
            {origin}
          </span>
        )}
      </div>
      <div className="http-row http-tabs">
        {tabs.map((name) => (
          <button
            key={name}
            disabled={!!parseError}
            aria-pressed={tab === name}
            onClick={() => {
              setTab(name);
              setError("");
              setNotice("");
              if (name !== "cURL") setCurl("");
            }}
          >
            {name}
            {name === "auth" && auth !== "none" ? " · " + auth : ""}
          </button>
        ))}
      </div>
      <div className="http-request">
        {tab === "auth" ? (
          <>
            <div className="http-row">
              <select
                aria-label="Authentication"
                value={auth}
                onChange={(event) => {
                  setSecret(undefined);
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
                  onChange={(event) => setSecret({ scope, value: event.target.value })}
                />
              )}
            </div>
            <span>
              Only the auth mode is saved. The private value stays in memory for this file,
              environment and origin.
            </span>
          </>
        ) : tab === "variables" ? (
          <>
            <div className="http-row">
              <input
                aria-label="New environment"
                placeholder="New environment name"
                value={envName}
                onChange={(event) => setEnvName(event.target.value)}
              />
              <button onClick={addEnvironment}>Add</button>
              <button
                disabled={Object.keys(environments).length === 1}
                onClick={() => {
                  const next = { ...environments };
                  delete next[environment];
                  edit({ environments: next, environment: Object.keys(next)[0]! });
                }}
              >
                Remove {environment}
              </button>
            </div>
            <textarea
              aria-label="variables"
              placeholder={"name=value per line · use {{name}}\nbase=http://localhost:3000"}
              value={environments[environment]}
              onChange={(event) =>
                edit({ environments: { ...environments, [environment]: event.target.value } })
              }
            />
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
          </>
        ) : tab === "source" ? (
          <textarea
            aria-label="source"
            value={source}
            onChange={(event) => {
              setTab("source");
              setError("");
              change(event.target.value);
            }}
          />
        ) : (
          <textarea
            key={tab}
            aria-label={tab}
            placeholder={fields[tab]}
            value={request[tab]}
            onChange={(event) => edit({ [tab]: event.target.value })}
          />
        )}
        <span>
          {tab === "cURL"
            ? "Check the URL, headers and body for secrets before replacing or copying."
            : tab === "auth"
              ? "Clear the field to forget the credential."
              : "Saved fields can sync. Keep secrets in Auth. Use {{previous.body.id}} to chain responses."}
        </span>
      </div>
      {(parseError || error) && (
        <div role="alert" className="http-error">
          {parseError || error}
        </div>
      )}
      {notice && <span role="status">{notice}</span>}
      <Responses
        key={entries[0]?.time ?? 0}
        entries={entries}
        clear={() => {
          if (chain && entries.includes(chain)) setChain(undefined);
          setHistory((current) => current.filter((item) => !entries.includes(item)));
        }}
      />
    </section>
  );
}
