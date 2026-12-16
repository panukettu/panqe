/**
 * The `panqe` command: parses arguments, sends one request to the running app
 * over its unix socket (launching panqe first when it isn't running), and
 * prints the reply. Self-contained: the app bundle copies this file as is and
 * runs it with its own Bun (see the shim src/bun/cli-server.ts writes).
 */

import { lstat } from "node:fs/promises";
import { dirname } from "node:path";

export type CliProvider = "local" | "r2" | "gdrive";

/** `cwd`: where the command ran, for `./` paths. */
type Common = { provider?: CliProvider; cwd: string };

export type CliRequest = Common &
  (
    | { cmd: "show" }
    | { cmd: "open"; path: string }
    | { cmd: "tasks" }
    | { cmd: "ls"; path?: string }
    | { cmd: "rm"; path: string; recursive: boolean }
    | { cmd: "mkdir"; path: string }
    | { cmd: "tasks-ls" }
    | { cmd: "tasks-rm"; index: number }
  );

export type CliResponse = { ok: true; output?: string } | { ok: false; error: string };

/** Commands that bring the window forward; the rest work in the background. */
export const isWindowCommand = (request: CliRequest) =>
  request.cmd === "show" || request.cmd === "open" || request.cmd === "tasks";

export const USAGE = `usage: panqe [-p <provider>] [-o <file> | -t]
       panqe [-p <provider>] <command>

options:
  -o, --open <file>       open <file> in panqe, creating it if missing. Paths are
                          relative to the workspace; ./ and absolute paths must be
                          inside the local workspace.
  -t, --tasks             open panqe in the tasks view
  -p, --provider <name>   switch the current workspace: local, r2 or gdrive
  -h, --help              show this help

commands:
  ls [dir]                list files and folders in the current workspace
  rm [-r] <path>          remove a file (-r: a folder and everything in it)
  mkdir <dir>             create a folder
  tasks ls                list task lists and their numbered tasks
  tasks rm <index>        remove the task numbered <index> by \`tasks ls\`

Without a command, panqe opens (or comes to the front).`;

export class UsageError extends Error {}

const PROVIDERS: Record<string, CliProvider> = {
  local: "local",
  r2: "r2",
  gdrive: "gdrive",
  gcloud: "gdrive",
};

/** `argv` without the runtime and script; throws UsageError on bad input, returns "help" for -h. */
export const parseArgs = (argv: readonly string[], cwd: string): CliRequest | "help" => {
  let provider: CliProvider | undefined;
  let open: string | undefined;
  let tasks = false;
  let recursive = false;
  const positional: string[] = [];
  const value = (flag: string, i: number, inline: string | undefined) => {
    const v = inline ?? argv[i + 1];
    if (v === undefined || (inline === undefined && v.startsWith("-") && v !== "-")) {
      throw new UsageError(`${flag} needs a value`);
    }
    return v;
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    if (arg === "--") {
      positional.push(...argv.slice(i + 1));
      break;
    }
    const eq = arg.startsWith("--") ? arg.indexOf("=") : -1;
    const flag = eq === -1 ? arg : arg.slice(0, eq);
    const inline = eq === -1 ? undefined : arg.slice(eq + 1);
    switch (flag) {
      case "-h":
      case "--help":
        return "help";
      case "-p":
      case "--provider": {
        const name = value(flag, i, inline);
        if (inline === undefined) i++;
        provider = PROVIDERS[name.toLowerCase()];
        if (!provider) throw new UsageError(`unknown provider "${name}": use local, r2 or gdrive`);
        break;
      }
      case "-o":
      case "--open":
        open = value(flag, i, inline);
        if (inline === undefined) i++;
        break;
      case "-t":
      case "--tasks":
        tasks = true;
        break;
      case "-r":
      case "-R":
      case "--recursive":
        recursive = true;
        break;
      default:
        if (arg.startsWith("-") && arg !== "-") throw new UsageError(`unknown option ${arg}`);
        positional.push(arg);
    }
  }
  const common = provider ? { provider, cwd } : { cwd };
  if (open !== undefined && tasks) throw new UsageError("use either --open or --tasks");
  const [command, ...rest] = positional;
  if (command === undefined) {
    if (recursive) throw new UsageError("-r only goes with rm");
    if (open !== undefined) return { ...common, cmd: "open", path: open };
    if (tasks) return { ...common, cmd: "tasks" };
    return { ...common, cmd: "show" };
  }
  if (open !== undefined || tasks) {
    throw new UsageError(`--open and --tasks don't go with the ${command} command`);
  }
  if (recursive && command !== "rm") throw new UsageError("-r only goes with rm");
  const args = (count: number, usage: string) => {
    if (rest.length !== count) throw new UsageError(`usage: panqe ${usage}`);
    return rest;
  };
  switch (command) {
    case "ls": {
      if (rest.length > 1) throw new UsageError("usage: panqe ls [dir]");
      return rest[0] === undefined
        ? { ...common, cmd: "ls" }
        : { ...common, cmd: "ls", path: rest[0] };
    }
    case "rm":
      return { ...common, cmd: "rm", path: args(1, "rm [-r] <path>")[0]!, recursive };
    case "mkdir":
      return { ...common, cmd: "mkdir", path: args(1, "mkdir <dir>")[0]! };
    case "tasks": {
      const [sub, ...subRest] = rest;
      if (sub === "ls" && subRest.length === 0) return { ...common, cmd: "tasks-ls" };
      if (sub === "rm" && subRest.length === 1) {
        const index = Number(subRest[0]);
        if (!Number.isInteger(index) || index < 1) {
          throw new UsageError(`"${subRest[0]}" isn't a task number from \`panqe tasks ls\``);
        }
        return { ...common, cmd: "tasks-rm", index };
      }
      throw new UsageError("usage: panqe tasks ls | panqe tasks rm <index>");
    }
    default:
      throw new UsageError(`unknown command "${command}"\n\n${USAGE}`);
  }
};

const SOCKET_WAIT_MS = 20_000;

type LineSocket = { write(data: Uint8Array): number; end(): void };

/**
 * One newline-terminated JSON message per direction. Bytes are decoded as a
 * stream (a chunk may split a UTF-8 character), and writes continue on
 * `drain` (a full socket buffer accepts only part of a write).
 */
export class LineChannel {
  private readonly decoder = new TextDecoder();
  private text = "";
  private pending: Uint8Array = new Uint8Array();
  private endAfterWrite = false;

  /** The first complete line, once it has arrived. */
  receive(data: Uint8Array): string | undefined {
    this.text += this.decoder.decode(data, { stream: true });
    const newline = this.text.indexOf("\n");
    return newline === -1 ? undefined : this.text.slice(0, newline);
  }

  send(socket: LineSocket, message: unknown, end: boolean) {
    this.pending = new TextEncoder().encode(`${JSON.stringify(message)}\n`);
    this.endAfterWrite = end;
    this.drain(socket);
  }

  /** Write what the socket accepts; call again from the socket's `drain` handler. */
  drain(socket: LineSocket) {
    while (this.pending.length) {
      const written = socket.write(this.pending);
      if (written <= 0) return;
      this.pending = this.pending.subarray(written);
    }
    if (this.endAfterWrite) socket.end();
  }
}

/** The socket's folder must belong to this user, so no one else can answer as panqe. */
export const checkSocketFolder = async (socketPath: string) => {
  const folder = await lstat(dirname(socketPath));
  // Others mustn't own it, or be able to swap the socket in it.
  if (!folder.isDirectory() || folder.uid !== process.getuid?.() || folder.mode & 0o022) {
    throw new Error(`${dirname(socketPath)} isn't a folder of yours: panqe won't use its socket.`);
  }
};

/** One request/reply over the socket; rejects when nothing is listening. */
const exchange = (socketPath: string, request: CliRequest) =>
  new Promise<CliResponse>((resolve, reject) => {
    const channel = new LineChannel();
    let settled = false;
    const done = (fn: () => void) => {
      if (settled) return;
      settled = true;
      fn();
    };
    Bun.connect({
      unix: socketPath,
      socket: {
        open: (socket) => channel.send(socket, request, false),
        drain: (socket) => channel.drain(socket),
        data: (socket, data) => {
          const line = channel.receive(data);
          if (line === undefined) return;
          done(() => {
            try {
              resolve(JSON.parse(line) as CliResponse);
            } catch {
              reject(new Error(`panqe sent an unreadable reply: ${line.slice(0, 200)}`));
            }
          });
          socket.end();
        },
        close: () => done(() => reject(new Error("panqe closed the connection without replying."))),
        error: (_socket, error) => done(() => reject(error)),
        connectError: (_socket, error) => done(() => reject(error)),
      },
    }).catch((error: unknown) => done(() => reject(error)));
  });

const notListening = (error: unknown) => {
  const code = (error as { code?: string } | undefined)?.code;
  return code === "ENOENT" || code === "ECONNREFUSED" || code === "ENOTSOCK";
};

/** Send `request`, launching the app (in the background unless it shows a window) when needed. */
export const send = async (
  request: CliRequest,
  socketPath: string,
  appPath: string | undefined,
): Promise<CliResponse> => {
  try {
    await checkSocketFolder(socketPath);
    return await exchange(socketPath, request);
  } catch (error) {
    if (!notListening(error)) throw error;
  }
  if (!appPath) throw new Error("panqe isn't running, and this command doesn't know where it is.");
  const launch = Bun.spawn(["open", ...(isWindowCommand(request) ? [] : ["-g"]), "-a", appPath], {
    stdout: "ignore",
    stderr: "pipe",
  });
  if ((await launch.exited) !== 0) {
    throw new Error(`couldn't start panqe: ${(await new Response(launch.stderr).text()).trim()}`);
  }
  const deadline = Date.now() + SOCKET_WAIT_MS;
  while (true) {
    try {
      await checkSocketFolder(socketPath);
      return await exchange(socketPath, request);
    } catch (error) {
      if (!notListening(error) || Date.now() > deadline) throw error;
      await Bun.sleep(100);
    }
  }
};

const main = async () => {
  let request: CliRequest | "help";
  try {
    request = parseArgs(process.argv.slice(2), process.cwd());
  } catch (error) {
    if (!(error instanceof UsageError)) throw error;
    console.error(`panqe: ${error.message}`);
    process.exit(2);
  }
  if (request === "help") {
    console.log(USAGE);
    return;
  }
  const socketPath = process.env["PANQE_SOCKET"];
  if (!socketPath) {
    console.error(
      "panqe: PANQE_SOCKET isn't set: run panqe through the command panqe.app installs.",
    );
    process.exit(2);
  }
  try {
    const response = await send(request, socketPath, process.env["PANQE_APP"]);
    if (!response.ok) {
      console.error(`panqe: ${response.error}`);
      process.exit(1);
    }
    if (response.output) console.log(response.output);
  } catch (error) {
    console.error(`panqe: ${error instanceof Error ? error.message : String(error)}`);
    process.exit(1);
  }
};

if (import.meta.main) await main();
