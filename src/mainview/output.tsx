import { type RefObject, useEffect, useLayoutEffect, useRef, useState } from "react";
import { fileName } from "../shared/cloud";
import type { CheckResult, RunOutput, RunView } from "../shared/types";
import { copyText } from "./clipboard";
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

  return { run, log, start, showCheck, stop, close };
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

const status = ({ exit, failed, statusLabel }: RunView) => {
  if (statusLabel) return statusLabel;
  if (failed) return failed;
  if (!exit) return "running…";
  if (exit.signal) return `stopped (${exit.signal}) · ${duration(exit.ms)}`;
  return `exit ${exit.code} · ${duration(exit.ms)}`;
};

type OutputProps = {
  run: RunView;
  log: RefObject<RunLog>;
  shortcut: string;
  onStop: () => void;
  onClose: () => void;
  onResize: (height: number) => void;
};

/** The bottom panel: the run's stdout, stderr in the error colour, then how it ended. */
export function Output({ run, log, shortcut, onStop, onClose, onResize }: OutputProps) {
  const body = useRef<HTMLPreElement>(null);
  /** The run's text, appended outside React (keyed by run, so each run starts empty). */
  const text = useRef<HTMLSpanElement>(null);
  /** Follow new output while scrolled to the bottom. */
  const follow = useRef(true);
  const [copied, setCopied] = useState(false);
  const copiedTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const running = !run.exit && !run.failed;
  const failed = !!run.failed || (!!run.exit && run.exit.code !== 0);

  useEffect(() => () => clearTimeout(copiedTimer.current), []);

  useLayoutEffect(() => {
    const scroller = body.current;
    const target = text.current;
    const current = log.current;
    if (!scroller || !target || current.id !== run.id) return;
    follow.current = true;
    /** One scroll per frame, however many chunks arrived in it. */
    let frame = 0;
    const scroll = () => {
      frame = 0;
      if (follow.current) scroller.scrollTop = scroller.scrollHeight;
    };
    const append = (chunk: Chunk) => {
      appendChunk(target, chunk);
      frame ||= requestAnimationFrame(scroll);
    };
    current.chunks.forEach((chunk) => appendChunk(target, chunk));
    scroll();
    current.listener = append;
    return () => {
      cancelAnimationFrame(frame);
      if (current.listener === append) current.listener = undefined;
    };
  }, [run.id, log]);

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

  return (
    <section
      className="output"
      aria-label={`Output of ${run.name}`}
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
        aria-label="Resize output panel"
        onMouseDown={startResize}
      />
      <header>
        <span
          className="output-name"
          title={run.kind === "check" ? "Check again: ⇧⌘K" : `Run again: ${shortcut}`}
        >
          {run.name}
        </span>
        <span className={failed ? "output-status failed" : "output-status"}>{status(run)}</span>
        {run.hasOutput && (
          <button
            type="button"
            className="output-button"
            title="Copy output"
            onClick={() => void copyOutput()}
          >
            {copied ? "copied" : "copy"}
          </button>
        )}
        {running && (
          <button type="button" className="output-button" title="Stop the run" onClick={onStop}>
            stop
          </button>
        )}
        <button
          type="button"
          className="output-button"
          aria-label="Close output"
          title={running ? "Stop and close (Esc)" : "Close (Esc)"}
          onClick={onClose}
        >
          ×
        </button>
      </header>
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
    </section>
  );
}
