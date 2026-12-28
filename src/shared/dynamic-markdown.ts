import type { BlockInfo, BlockExpression } from "./types";

/**
 * Dynamic Markdown (docs/dynamic-markdown.md): JS/TS fences named in their
 * info string (```ts #users cache=5m) and the `{{users.total | table}}`
 * tokens that show their results in the preview.
 */

export const BLOCK_RENDERERS = [
  "plain",
  "json",
  "table",
  "markdown",
  "chart",
  "image",
  "code",
] as const;

const DURATION_MS: Record<string, number> = { s: 1000, m: 60_000, h: 3_600_000 };

/** The name and modifiers after a fence's language. Undefined when it has no `#name`. */
export const parseBlockInfo = (info: string): BlockInfo | undefined => {
  const [, ...words] = info.trim().split(/\s+/);
  const tag = words.find((word) => word.startsWith("#"));
  if (!tag || !/^#[A-Za-z_][\w-]*$/.test(tag)) return undefined;
  const block: BlockInfo = { name: tag.slice(1) };
  for (const word of words) {
    if (word === "hidden") block.hidden = true;
    else if (word === "collapsed") block.collapsed = true;
    else if (word.startsWith("cache=")) {
      const duration = /^(\d+)([smh])$/.exec(word.slice(6));
      if (duration) block.cacheMs = Number(duration[1]) * DURATION_MS[duration[2]!]!;
      else
        block.error = `#${block.name}: "${word}" isn't a duration like cache=30s, cache=5m or cache=1h.`;
    }
  }
  return block;
};

/** Why these named blocks can't run, if so: a bad modifier, or two with one name. */
export const blockProblem = (blocks: readonly BlockInfo[]): string | undefined => {
  const names = new Set<string>();
  for (const block of blocks) {
    if (block.error) return block.error;
    if (names.has(block.name)) return `two code blocks are named #${block.name}: rename one.`;
    names.add(block.name);
  }
  return undefined;
};

const EXPRESSION =
  /^([A-Za-z_][\w-]*)((?:\.[\w$-]+|\[\d+\]|\["[^"]*"\])*)\s*(?:\\?\|\s*([a-z]+)(?:\s+([\w-]+))?)?$/;

/** The inside of a `{{…}}` token. A table cell needs its pipe escaped, so `\|` is a pipe too. */
export const parseExpression = (source: string): BlockExpression | undefined => {
  const match = EXPRESSION.exec(source.trim());
  if (!match) return undefined;
  const path = [...match[2]!.matchAll(/\.([\w$-]+)|\[(\d+)\]|\["([^"]*)"\]/g)].map(
    ([, key, index, quoted]) => key ?? index ?? quoted!,
  );
  return {
    name: match[1]!,
    path,
    renderer: match[3] ?? "plain",
    ...(match[4] && { arg: match[4] }),
  };
};

/** Follow `path` through own properties only. Undefined when it leads nowhere. */
export const lookupPath = (value: unknown, path: readonly string[]): unknown => {
  let current = value;
  for (const key of path) {
    if (current === null || typeof current !== "object" || !Object.hasOwn(current, key)) {
      return undefined;
    }
    current = (current as Record<string, unknown>)[key];
  }
  return current;
};

/** The `panqe` global (src/bun/script-runtime.js) for the type checker, on one line. */
export const PANQE_TYPES =
  "declare global { var panqe: { " +
  "http<T = any>(path: string): Promise<{ status: number; headers: Record<string, string>; body: T; [key: string]: unknown }>; " +
  "files: { read(path: string): Promise<string>; list(path?: string): Promise<{ name: string; dir: boolean }[]> }; " +
  "tasks: { list(): Promise<{ name: string; mainFile: string; files: string[]; tasks: { name: string; mainFile: string; files: string[]; done: boolean; [key: string]: unknown }[]; [key: string]: unknown }[]>; read(list: string, task: string): Promise<string> } " +
  "} }";
