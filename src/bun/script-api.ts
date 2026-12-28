import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { BlockOutcome, ScriptHost } from "../shared/types";
import runtime from "./script-runtime.js" with { type: "text" };

const text = (params: Record<string, unknown>, name: string) => {
  const value = params[name];
  if (typeof value !== "string") throw new Error(`${name} must be a string.`);
  return value;
};

/**
 * The `panqe` global of one script run: a unix socket in a folder only this
 * user can enter, answering for the workspace `docPath` belongs to. It is a
 * convenience, not a sandbox: scripts are ordinary Bun processes.
 */
export const openScriptSession = async (host: ScriptHost, docPath: string) => {
  const dir = await mkdtemp(join(tmpdir(), "panqe-api-"));
  try {
    const script = join(dir, "panqe.mjs");
    const unix = join(dir, "api");
    await Bun.write(script, runtime);
    let outcome: BlockOutcome | undefined;
    const answer = async (method: string, params: Record<string, unknown>) => {
      switch (method) {
        case "read":
          return host.read(docPath, text(params, "path"));
        case "list":
          return host.list(docPath, text(params, "path"));
        case "http": {
          const path = text(params, "path");
          if (!/\.(http|rest)$/i.test(path)) throw new Error(`${path} isn't a .http file.`);
          return host.http(await host.read(docPath, path));
        }
        case "tasks":
          return host.tasks(docPath);
        case "task": {
          const [listName, taskName] = [text(params, "list"), text(params, "task")];
          const list = (await host.tasks(docPath)).find(({ name }) => name === listName);
          const task = list?.tasks.find(({ name }) => name === taskName);
          if (!task) throw new Error(`no task "${taskName}" in "${listName}".`);
          return host.read(docPath, task.mainFile);
        }
        case "result":
          outcome =
            typeof params["error"] === "string"
              ? { ok: false, error: params["error"] }
              : { ok: true, value: params["value"] };
          return null;
        default:
          throw new Error(`unknown panqe call: ${method}`);
      }
    };
    const server = Bun.serve({
      unix,
      fetch: async (request, server) => {
        // A saved request may take longer than Bun's default 10 s (unix servers have no idleTimeout).
        server.timeout(request, 0);
        try {
          const params = (await request.json()) as Record<string, unknown>;
          return Response.json({
            value: await answer(new URL(request.url).pathname.slice(1), params),
          });
        } catch (error) {
          return Response.json({ error: error instanceof Error ? error.message : String(error) });
        }
      },
    });
    return {
      script,
      env: { PANQE_API_SOCKET: unix },
      /** What the block's default export came to, once it reported. */
      outcome: () => outcome,
      close: async () => {
        await server.stop(true);
        await rm(dir, { recursive: true, force: true });
      },
    };
  } catch (error) {
    await rm(dir, { recursive: true, force: true });
    throw error;
  }
};
