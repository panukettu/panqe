// Runs inside the user's Bun process, never in panqe itself. script-api.ts embeds this file as
// text, so it must stay self-contained (no imports). As a --preload it only defines `panqe`; as
// the entry point (PANQE_BLOCK set) it also evaluates that module and reports its default export.
const { PANQE_API_SOCKET: unix, PANQE_BLOCK: block } = process.env;
delete process.env.PANQE_API_SOCKET;
delete process.env.PANQE_BLOCK;

const MAX_RESULT_CHARS = 2_000_000;
const request = globalThis.fetch;

const call = async (method, params) => {
  const response = await request(`http://localhost/${method}`, {
    unix,
    method: "POST",
    body: JSON.stringify(params),
    timeout: false,
  });
  const reply = await response.json();
  if (reply.error !== undefined) throw new Error(reply.error);
  return reply.value;
};

globalThis.panqe = Object.freeze({
  http: (path) => call("http", { path }),
  files: Object.freeze({
    read: (path) => call("read", { path }),
    list: (path = "") => call("list", { path }),
  }),
  tasks: Object.freeze({
    list: () => call("tasks", {}),
    read: (list, task) => call("task", { list, task }),
  }),
});

/** Plain JSON data for `value`: Blobs become data URLs, dates ISO strings, Maps objects, Sets arrays. */
const toData = async (value, parents = []) => {
  if (typeof value === "bigint") return String(value);
  if (typeof value === "number") return Number.isFinite(value) ? value : String(value);
  if (typeof value === "function" || typeof value === "symbol") return undefined;
  if (value === null || typeof value !== "object") return value;
  if (parents.includes(value)) throw new Error("the default export has a circular reference.");
  if (value instanceof Blob) {
    const type = value.type || "application/octet-stream";
    return `data:${type.replace(/\s/g, "")};base64,${Buffer.from(await value.arrayBuffer()).toString("base64")}`;
  }
  const next = [...parents, value];
  if (value instanceof Error) return { name: value.name, message: value.message };
  if (typeof value.toJSON === "function") return toData(value.toJSON(), next);
  if (Array.isArray(value) || value instanceof Set || ArrayBuffer.isView(value)) {
    const items = [];
    for (const item of value instanceof DataView ? [] : value) {
      items.push((await toData(await item, next)) ?? null);
    }
    return items;
  }
  const out = Object.create(null);
  for (const [key, item] of value instanceof Map ? value : Object.entries(value)) {
    out[String(key)] = await toData(await item, next);
  }
  return out;
};

if (block) {
  try {
    const module = await import(block);
    if (!("default" in module)) throw new Error("the block has no `export default`.");
    const exported = await module.default;
    const value =
      (await toData(typeof exported === "function" ? await exported() : exported)) ?? null;
    if (JSON.stringify(value).length > MAX_RESULT_CHARS) {
      throw new Error("the default export is over 2 MB as JSON.");
    }
    await call("result", { value });
  } catch (error) {
    await call("result", { error: error instanceof Error ? error.message : String(error) });
    throw error;
  }
  // The result is in: open timers or servers must not hold up the next block.
  process.exit();
}
