import { type RefObject, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { fileName } from "../shared/cloud";
import { parseTestOutput, type ParsedTestRun, type TestCaseResult } from "../shared/test-output";
import type { CheckResult, RunnableBlockInput, RunOutput, RunView } from "../shared/types";
import { copyText } from "./clipboard";
import { SHOWN_CHARS, trimStart } from "./shown-text";
import { errorMessage, onRunExit, onRunOutput, rpc } from "./rpc";

type Chunk = Pick<RunOutput, "stream" | "text">;

/**
 * The current run's output, outside React state. Re-rendering it would rebuild every
 * span and rewrite the last one's whole text on each batch (every 30 ms, up to 2 MB);
 * the mounted panel appends each chunk to its DOM instead.
 */
export type RunLog = {
  id: number;
  /** Same-stream chunks merged, for a panel that mounts mid-run. */
  chunks: Chunk[];
  /** The mounted panel's append. */
  listener?: (chunk: Chunk) => void;
};

const emptyLog = (id = 0): RunLog => ({ id, chunks: [] });

export type RunOptions = {
  /** Override extension when running a fenced code block inside Markdown. */
  ext?: string;
  /** Display name in the output header (defaults to the file's basename). */
  name?: string;
};

/** The current run (runShortcut): start, stop, close, and its output as it arrives. */
export const useRuns = () => {
  const [run, setRun] = useState<RunView>();
  const log = useRef(emptyLog());
  const nextId = useRef(0);
  const runningRef = useRef(false);

  useEffect(() => {
    const stopOutput = onRunOutput(({ id, stream, text }) => {
      const current = log.current;
      if (current.id !== id) return;
      const last = current.chunks.at(-1);
      if (last?.stream === stream) last.text += text;
      else current.chunks.push({ stream, text });
      current.listener?.({ stream, text });
      if (!last) setRun((shown) => (shown?.id === id ? { ...shown, hasOutput: true } : shown));
    });
    const stopExit = onRunExit((exit) => {
      if (log.current.id === exit.id) runningRef.current = false;
      setRun((shown) => (shown?.id === exit.id ? { ...shown, exit } : shown));
    });
    return () => {
      stopOutput();
      stopExit();
    };
  }, []);

  const stop = () => {
    runningRef.current = false;
    rpc.send.stopRun({});
  };

  const start = async (path: string, content: string, options?: RunOptions) => {
    const id = ++nextId.current;
    runningRef.current = true;
    log.current = emptyLog(id);
    setRun({ id, kind: "run", path, name: options?.name ?? fileName(path), hasOutput: false });
    try {
      await rpc.request.run({ id, path, content, ...(options?.ext && { ext: options.ext }) });
    } catch (error) {
      if (log.current.id === id) runningRef.current = false;
      setRun((shown) => (shown?.id === id ? { ...shown, failed: errorMessage(error) } : shown));
    }
  };

  /**
   * Run fenced code blocks of a Markdown document sequentially. `onStart` gets the run's id
   * first; `false` when it couldn't start (no exit follows).
   */
  const startAll = async (
    path: string,
    blocks: readonly RunnableBlockInput[],
    onStart?: (id: number) => void,
  ) => {
    const id = ++nextId.current;
    onStart?.(id);
    runningRef.current = true;
    log.current = emptyLog(id);
    const only = blocks.length === 1 ? blocks[0]?.name : undefined;
    const count = `${blocks.length} ${blocks.length === 1 ? "block" : "blocks"}`;
    const label = `${fileName(path)} (${only ? `#${only}` : count})`;
    setRun({ id, kind: "run", path, name: label, hasOutput: false });
    try {
      await rpc.request.runAll({ id, path, blocks: [...blocks] });
      return true;
    } catch (error) {
      if (log.current.id === id) runningRef.current = false;
      setRun((shown) => (shown?.id === id ? { ...shown, failed: errorMessage(error) } : shown));
      return false;
    }
  };

  /** Display a synchronous tool result (e.g. `bun check`) in the output panel. */
  const showCheck = (path: string, result: CheckResult) => {
    if (runningRef.current) stop();
    const id = ++nextId.current;
    const chunks: Chunk[] = result.diagnostics
      ? [{ stream: result.ok ? "stdout" : "stderr", text: `${result.diagnostics}\n` }]
      : [];
    log.current = { id, chunks };
    const countLabel =
      result.errors === 0
        ? "0 errors"
        : `${result.errors} ${result.errors === 1 ? "error" : "errors"}`;
    setRun({
      id,
      kind: "check",
      path,
      name: result.label,
      hasOutput: chunks.length > 0,
      exit: { id, code: result.ok ? 0 : 1, signal: null, ms: result.ms },
      statusLabel: `${countLabel} · ${duration(result.ms)}`,
    });
  };

  /** Hide the panel; a run still going is stopped. */
  const close = () => {
    if (runningRef.current) stop();
    log.current = emptyLog();
    setRun(undefined);
  };

  return { run, log, start, startAll, showCheck, stop, close };
};

/** Same stream as the last span: a new text node in it, so the text already there isn't rewritten. */
const appendChunk = (target: HTMLElement, { stream, text }: Chunk) => {
  const last = target.lastElementChild as HTMLElement | null;
  if (last?.dataset["stream"] === stream) return last.append(text);
  const span = document.createElement("span");
  span.dataset["stream"] = stream;
  if (stream === "stderr") span.className = "stderr";
  span.append(text);
  target.append(span);
};

const duration = (ms: number) => (ms < 1000 ? `${ms} ms` : `${(ms / 1000).toFixed(2)} s`);

const status = ({ exit, failed, statusLabel }: RunView, parsed?: ParsedTestRun) => {
  if (statusLabel) return statusLabel;
  if (failed) return failed;
  if (!exit) return "running…";
  if (exit.signal) return `stopped (${exit.signal}) · ${duration(exit.ms)}`;
  if (parsed) {
    const label = parsed.failed === 0 && exit.code === 0 ? "passed" : "failed";
    return `${label} (${parsed.passed}/${parsed.total}) · ${duration(exit.ms)}`;
  }
  return `exit ${exit.code} · ${duration(exit.ms)}`;
};

const testStatusIcon = (item: TestCaseResult) => {
  if (item.status === "pass") return "✓";
  if (item.status === "fail") return "✗";
  return "○";
};

function TestResultsView({ parsed, exitFailed }: { parsed: ParsedTestRun; exitFailed: boolean }) {
  const [expanded, setExpanded] = useState(false);
  const [openDetails, setOpenDetails] = useState<ReadonlySet<string>>(() => new Set());
  const [consoleOpen, setConsoleOpen] = useState(false);

  const allPassed = parsed.failed === 0 && !exitFailed;
  const extras: string[] = [];
  if (parsed.skipped > 0) extras.push(`${parsed.skipped} skipped`);
  if (parsed.todo > 0) extras.push(`${parsed.todo} todo`);

  const toggleCase = (id: string) => {
    setOpenDetails((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  return (
    <div className="test-results">
      <div className={allPassed ? "test-panel pass" : "test-panel fail"}>
        <button
          type="button"
          className="test-summary"
          aria-expanded={expanded}
          onClick={() => setExpanded((open) => !open)}
        >
          <span className="test-chevron" aria-hidden="true">
            {expanded ? "▾" : "▸"}
          </span>
          <span className="test-summary-icon" aria-hidden="true">
            {allPassed ? "✓" : "✗"}
          </span>
          <span className="test-summary-title">
            {allPassed ? "tests passed" : "tests failed"} ({parsed.passed}/{parsed.total})
            {extras.length > 0 && (
              <span className="test-summary-extra"> · {extras.join(", ")}</span>
            )}
          </span>
          {parsed.duration && <span className="test-duration">{parsed.duration}</span>}
        </button>

        {expanded && (
          <ul className="test-list">
            {parsed.cases.map((item) => {
              const hasDetail = !!item.detail;
              const detailOpen = hasDetail && openDetails.has(item.id);
              return (
                <li key={item.id} className={`test-item ${item.status}`}>
                  {hasDetail ? (
                    <button
                      type="button"
                      className="test-row expandable"
                      aria-expanded={detailOpen}
                      title={item.name}
                      onClick={() => toggleCase(item.id)}
                    >
                      <span className="test-chevron" aria-hidden="true">
                        {detailOpen ? "▾" : "▸"}
                      </span>
                      <span className={`test-icon ${item.status}`} aria-hidden="true">
                        {testStatusIcon(item)}
                      </span>
                      <span className="test-name">{item.name}</span>
                      {item.duration && <span className="test-duration">{item.duration}</span>}
                    </button>
                  ) : (
                    <div className="test-row" title={item.name}>
                      <span className="test-chevron-spacer" aria-hidden="true" />
                      <span className={`test-icon ${item.status}`} aria-hidden="true">
                        {testStatusIcon(item)}
                      </span>
                      <span className="test-name">{item.name}</span>
                      {item.duration && <span className="test-duration">{item.duration}</span>}
                    </div>
                  )}
                  {detailOpen && item.detail && <pre className="test-detail">{item.detail}</pre>}
                </li>
              );
            })}
          </ul>
        )}
      </div>

      {parsed.consoleOutput && (
        <div className="test-console">
          <button
            type="button"
            className="test-console-toggle"
            aria-expanded={consoleOpen}
            onClick={() => setConsoleOpen((open) => !open)}
          >
            <span className="test-chevron" aria-hidden="true">
              {consoleOpen ? "▾" : "▸"}
            </span>
            <span>console output</span>
          </button>
          {consoleOpen && <pre className="test-console-body">{parsed.consoleOutput}</pre>}
        </div>
      )}
    </div>
  );
}

type OutputProps = {
  run: RunView;
  log: RefObject<RunLog>;
  runShortcut?: string;
  checkShortcut?: string;
  closeShortcut?: string;
  onStop: () => void;
  onClose: () => void;
  onResize: (height: number) => void;
};

/** The bottom panel: structured collapsible test output, or streamed stdout/stderr. */
export function Output({
  run,
  log,
  runShortcut,
  checkShortcut,
  closeShortcut,
  onStop,
  onClose,
  onResize,
}: OutputProps) {
  const body = useRef<HTMLPreElement>(null);
  /** The run's text, appended outside React (keyed by run, so each run starts empty). */
  const text = useRef<HTMLSpanElement>(null);
  /** Follow new output while scrolled to the bottom. */
  const follow = useRef(true);
  const [copied, setCopied] = useState(false);
  const [showRaw, setShowRaw] = useState(false);
  /** Earlier output is left out of the panel until "show all" (per run). Copy always takes everything. */
  const [trimmed, setTrimmed] = useState(false);
  const [fullRun, setFullRun] = useState<number>();
  const showAll = fullRun === run.id;
  const copiedTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const running = !run.exit && !run.failed;
  const failed = !!run.failed || (!!run.exit && run.exit.code !== 0);

  useEffect(() => () => clearTimeout(copiedTimer.current), []);

  // Reset raw toggle when a new run starts.
  useEffect(() => {
    setShowRaw(false);
  }, [run.id]);

  // Parse structured bun:test output once a run finishes (skip joining stdout when stderr is empty).
  const parsedTests = useMemo<ParsedTestRun | undefined>(() => {
    if (run.kind !== "run" || !run.exit || log.current.id !== run.id) return undefined;
    let stderr = "";
    for (const chunk of log.current.chunks) {
      if (chunk.stream === "stderr") stderr += chunk.text;
    }
    if (!stderr.trim()) return undefined;
    let stdout = "";
    for (const chunk of log.current.chunks) {
      if (chunk.stream === "stdout") stdout += chunk.text;
    }
    return parseTestOutput(stdout, stderr);
  }, [run.id, run.kind, run.exit, log]);

  const showingTestUi = !!parsedTests && !showRaw;

  useLayoutEffect(() => {
    if (showingTestUi) return;
    const scroller = body.current;
    const target = text.current;
    const current = log.current;
    if (!scroller || !target || current.id !== run.id) return;
    target.textContent = "";
    follow.current = true;
    setTrimmed(false);
    let shown = 0;
    const trim = (limit: number) => {
      // Text being read must not move, so wait until it follows the end again.
      if (showAll || !follow.current || shown <= limit) return;
      shown -= trimStart(target, shown - SHOWN_CHARS);
      setTrimmed(true);
    };
    /** One scroll per frame, however many chunks arrived in it. */
    let frame = 0;
    const scroll = () => {
      frame = 0;
      if (follow.current) scroller.scrollTop = scroller.scrollHeight;
    };
    const append = (chunk: Chunk) => {
      appendChunk(target, chunk);
      shown += chunk.text.length;
      trim(SHOWN_CHARS * 2);
      frame ||= requestAnimationFrame(scroll);
    };
    for (const chunk of current.chunks) {
      appendChunk(target, chunk);
      shown += chunk.text.length;
    }
    trim(SHOWN_CHARS);
    scroll();
    current.listener = append;
    return () => {
      cancelAnimationFrame(frame);
      if (current.listener === append) current.listener = undefined;
    };
  }, [run.id, log, showingTestUi, showAll]);

  const copyOutput = async () => {
    const combined = log.current.chunks.map((chunk) => chunk.text).join("");
    if (!combined) return;
    if (await copyText(combined)) {
      setCopied(true);
      clearTimeout(copiedTimer.current);
      copiedTimer.current = setTimeout(() => setCopied(false), 1200);
    }
  };

  const startResize = (event: React.MouseEvent) => {
    event.preventDefault();
    const move = (e: MouseEvent) => {
      const next = Math.max(80, Math.min(window.innerHeight - 80, window.innerHeight - e.clientY));
      onResize(next);
    };
    const up = () => {
      window.removeEventListener("mousemove", move);
      window.removeEventListener("mouseup", up);
    };
    window.addEventListener("mousemove", move);
    window.addEventListener("mouseup", up);
  };

  const closeHint = [closeShortcut, "Esc"].filter(Boolean).join(" / ");
  const headerTitle =
    run.kind === "check"
      ? checkShortcut
        ? `check again (${checkShortcut})`
        : "check again"
      : runShortcut
        ? `run again (${runShortcut})`
        : "run again";

  return (
    <section
      className="output"
      aria-label={`output of ${run.name}`}
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.preventDefault();
          e.stopPropagation();
          onClose();
        }
      }}
    >
      <div
        className="output-resize"
        role="separator"
        aria-orientation="horizontal"
        aria-label="resize output panel"
        onMouseDown={startResize}
      />
      <header>
        <span className="output-name" title={headerTitle}>
          {run.name}
        </span>
        <span
          className={
            failed ? "output-status failed" : parsedTests ? "output-status passed" : "output-status"
          }
        >
          {status(run, parsedTests)}
        </span>
        {parsedTests && (
          <button
            type="button"
            className="output-button"
            title={showRaw ? "show collapsible test results" : "show raw output"}
            onClick={() => setShowRaw((raw) => !raw)}
          >
            {showRaw ? "tests" : "raw"}
          </button>
        )}
        {trimmed && !showingTestUi && (
          <button
            type="button"
            className="output-button"
            title="only the end of a long output is shown"
            onClick={() => setFullRun(run.id)}
          >
            show all
          </button>
        )}
        {run.hasOutput && (
          <button
            type="button"
            className="output-button"
            title="copy output"
            onClick={() => void copyOutput()}
          >
            {copied ? "copied" : "copy"}
          </button>
        )}
        {running && (
          <button type="button" className="output-button" title="stop the run" onClick={onStop}>
            stop
          </button>
        )}
        <button
          type="button"
          className="output-button"
          aria-label="close output"
          title={running ? `stop and close (${closeHint})` : `close (${closeHint})`}
          onClick={onClose}
        >
          ×
        </button>
      </header>
      {showingTestUi ? (
        <div className="output-body" tabIndex={-1}>
          <TestResultsView key={run.id} parsed={parsedTests} exitFailed={failed} />
        </div>
      ) : (
        <pre
          ref={body}
          tabIndex={-1}
          onScroll={(e) => {
            const el = e.currentTarget;
            follow.current = el.scrollHeight - el.scrollTop - el.clientHeight < 4;
          }}
        >
          <span key={run.id} ref={text} />
          {!running && !run.hasOutput && <span className="output-empty">(no output)</span>}
        </pre>
      )}
    </section>
  );
}
