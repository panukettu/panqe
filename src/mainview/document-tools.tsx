import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { editCell, parseTable, visibleRows, type Cell, type Sort } from "../shared/data-table";
import { fillPrompt, findPlaceholders } from "../shared/templates";
import { copyText } from "./clipboard";

export function PromptForm({
  source,
  close,
}: {
  source: string;
  close: (copied?: boolean) => void;
}) {
  const fields = useMemo(() => [...new Set(findPlaceholders(source).map((p) => p.name))], [source]);
  const [values, setValues] = useState(new Map<string, string>());
  const [failed, setFailed] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const el = dialog.current!;
    el.showModal();
    return () => el.close();
  }, []);
  const result = fillPrompt(source, values);
  return (
    <dialog className="prompt-form" aria-label="Fill prompt" ref={dialog} onCancel={() => close()}>
      <header>
        Fill prompt
        <button type="button" onClick={() => close()}>
          Cancel
        </button>
      </header>
      <div className="prompt-fields">
        {fields.map((name, index) => (
          <label key={name}>
            {name}
            <textarea
              autoFocus={index === 0}
              rows={2}
              placeholder={"{{" + name + "}}"}
              value={values.get(name) ?? ""}
              onChange={(e) => setValues(new Map(values).set(name, e.target.value))}
            />
          </label>
        ))}
        <pre>{result}</pre>
      </div>
      <footer>
        {failed
          ? "Copy failed. Select the preview to copy it manually."
          : "Untouched fields keep their placeholders."}
        <button
          type="button"
          onClick={async () => {
            if (await copyText(result)) close(true);
            else setFailed(true);
          }}
        >
          Copy prompt
        </button>
      </footer>
    </dialog>
  );
}

const pageSize = 100;
export function TableView({
  source,
  json,
  replace,
  close,
}: {
  source: string;
  json: boolean;
  replace: (next: string) => void;
  close: () => void;
}) {
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<Sort>();
  const [page, setPage] = useState(0);
  const [editing, setEditing] = useState<{ cell: Cell; value: string }>();
  const [error, setError] = useState("");
  const parsed = useMemo(() => {
    try {
      return parseTable(source, json);
    } catch (e) {
      return String(e);
    }
  }, [source, json]);
  // External reloads invalidate every cell offset, including a draft in progress.
  useLayoutEffect(() => {
    setEditing(undefined);
    setError("");
  }, [source]);
  const indices = useMemo(
    () => (typeof parsed === "string" ? [] : visibleRows(parsed, query, sort)),
    [parsed, query, sort],
  );
  const last = Math.max(0, Math.ceil(indices.length / pageSize) - 1);
  const offset = Math.min(page, last) * pageSize;
  const cancel = () => {
    setEditing(undefined);
    setError("");
  };
  const commit = () => {
    if (!editing) return;
    try {
      replace(editCell(source, editing.cell, editing.value, json));
      cancel();
    } catch {
      setError("Enter valid JSON, including quotes around strings.");
    }
  };
  return (
    <section
      className="data-grid"
      aria-label="Data table"
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.preventDefault();
          if (editing) cancel();
          else close();
        }
      }}
    >
      <header>
        <input
          type="search"
          aria-label="Filter rows"
          autoFocus
          placeholder="Filter rows…"
          value={query}
          disabled={!!editing}
          onChange={(e) => {
            setQuery(e.target.value);
            setPage(0);
          }}
        />
        <span>{indices.length} rows</span>
        {last > 0 && (
          <>
            <button
              disabled={!!editing || offset === 0}
              onClick={() => setPage(offset / pageSize - 1)}
            >
              Previous
            </button>
            {offset / pageSize + 1} / {last + 1}
            <button disabled={!!editing || page >= last} onClick={() => setPage(page + 1)}>
              Next
            </button>
          </>
        )}
        <button disabled={!!editing} onClick={close}>
          Source
        </button>
      </header>
      {editing && (
        <footer>
          <span role="status">
            {error || (json ? "Enter a JSON value" : "Shift+Enter for a line break")}
          </span>
          <button onClick={cancel}>Cancel</button>
          <button className="apply-cell" onClick={commit}>
            Apply
          </button>
        </footer>
      )}
      {typeof parsed === "string" ? (
        <p role="alert">{parsed}</p>
      ) : (
        <div className="data-scroll">
          <table>
            <thead>
              <tr>
                <th>#</th>
                {parsed.columns.map((name, column) => {
                  const active = sort?.column === column;
                  return (
                    <th
                      key={column}
                      aria-sort={active ? (sort.descending ? "descending" : "ascending") : "none"}
                    >
                      <button
                        disabled={!!editing}
                        onClick={() => {
                          setPage(0);
                          setSort(
                            active && sort.descending ? undefined : { column, descending: active },
                          );
                        }}
                      >
                        {name || '""'} {active ? (sort.descending ? "↓" : "↑") : "↕"}
                      </button>
                    </th>
                  );
                })}
              </tr>
            </thead>
            <tbody>
              {indices.slice(offset, offset + pageSize).map((row) => (
                <tr key={row}>
                  <th scope="row">{row + 1}</th>
                  {parsed.columns.map((name, column) => {
                    const cell = parsed.rows[row]![column];
                    const label = "Row " + (row + 1) + ", " + name;
                    return (
                      <td key={column}>
                        {!cell ? (
                          "—"
                        ) : editing?.cell === cell ? (
                          <textarea
                            aria-label={label}
                            autoFocus
                            value={editing.value}
                            onChange={(e) => {
                              setError("");
                              setEditing({ cell, value: e.target.value });
                            }}
                            onKeyDown={(e) => {
                              if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                                e.preventDefault();
                                commit();
                              }
                            }}
                          />
                        ) : (
                          <button
                            title={cell.value}
                            aria-label={label + " " + cell.value}
                            disabled={!!editing}
                            onClick={() => setEditing({ cell, value: cell.value })}
                          >
                            {cell.value || "\u00a0"}
                          </button>
                        )}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
