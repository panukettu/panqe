import type { BlockResult, BlockState, RunnableBlockInput } from "../shared/types";

/**
 * Results of named Markdown blocks, by document and block name. They live in
 * this window's memory only: never written to the document or to disk.
 */
export const createBlockResults = () => {
  const documents = new Map<string, Map<string, BlockState>>();
  const listeners = new Set<() => void>();
  const changed = () => listeners.forEach((listener) => listener());

  return {
    get: (path: string, name: string) => documents.get(path)?.get(name),
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    /** Run `id` starts these blocks. Their previous values stay shown until it settles. */
    begin: (path: string, id: number, blocks: readonly RunnableBlockInput[]) => {
      const states = documents.get(path) ?? new Map<string, BlockState>();
      for (const { name, code } of blocks) {
        if (!name) continue;
        const { value } = states.get(name) ?? {};
        states.set(name, {
          runId: id,
          code,
          status: "running",
          ...(value !== undefined && { value }),
        });
      }
      if (states.size) documents.set(path, states);
      changed();
    },
    /** Found by run, not path: the document may have been renamed meanwhile. */
    settle: ({ id, name, ms, outcome }: BlockResult) => {
      for (const states of documents.values()) {
        const state = states.get(name);
        if (state?.runId !== id) continue;
        const base = { runId: id, code: state.code, ms, at: Date.now() };
        states.set(
          name,
          outcome.ok
            ? { ...base, status: "ready", value: outcome.value }
            : { ...base, status: "error", error: outcome.error },
        );
        changed();
      }
    },
    /** Run `id` is over: blocks it never got to are stopped. */
    finish: (id: number) => {
      let any = false;
      for (const states of documents.values()) {
        for (const [name, state] of states) {
          if (state.runId !== id || state.status !== "running") continue;
          states.set(name, { ...state, status: "stopped" });
          any = true;
        }
      }
      if (any) changed();
    },
    /** Whether Run All can keep this block's result (`cache=5m`, same code). */
    isFresh: (path: string, name: string, code: string, cacheMs: number, now = Date.now()) => {
      const state = documents.get(path)?.get(name);
      return state?.status === "ready" && state.code === code && now - state.at! < cacheMs;
    },
    rename: (from: string, to: string) => {
      const states = documents.get(from);
      if (!states) return;
      documents.delete(from);
      documents.set(to, states);
    },
    forget: (match: (path: string) => boolean) => {
      for (const path of documents.keys()) if (match(path)) documents.delete(path);
    },
  };
};
