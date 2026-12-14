import { existsSync, statSync } from "node:fs";
import { chmod, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { checkSocketFolder, LineChannel, type CliRequest, type CliResponse } from "../cli/panqe";

/** macOS limits unix socket paths to 104 bytes. */
const MAX_SOCKET_PATH = 103;

/** Where the app listens for `panqe` commands: next to settings, or a private /tmp folder when that path is too long. */
export const cliSocketPath = (userData: string, uid: number, channel: string): string => {
  const preferred = join(userData, "panqe.sock");
  return Buffer.byteLength(preferred) <= MAX_SOCKET_PATH
    ? preferred
    : `/tmp/panqe-${uid}/${channel}.sock`;
};

/** Whether another process answers on `socketPath`. */
const isLive = (socketPath: string) =>
  new Promise<boolean>((resolve) => {
    Bun.connect({
      unix: socketPath,
      socket: {
        open: (socket) => {
          socket.end();
          resolve(true);
        },
        data: () => {},
        connectError: () => resolve(false),
        error: () => resolve(false),
      },
    }).catch(() => resolve(false));
  });

/**
 * Listen for one JSON request per connection and reply with one JSON line.
 * A stale socket file from a crashed run is replaced; a live one (another
 * instance) is left alone.
 */
export const startCliServer = async (
  socketPath: string,
  handle: (request: CliRequest) => Promise<CliResponse>,
) => {
  await mkdir(dirname(socketPath), { recursive: true, mode: 0o700 });
  await checkSocketFolder(socketPath);
  if (await isLive(socketPath)) {
    throw new Error(`another panqe is already listening on ${socketPath}.`);
  }
  await rm(socketPath, { force: true });
  const channels = new WeakMap<object, LineChannel>();
  const channelFor = (socket: object) => {
    let channel = channels.get(socket);
    if (!channel) channels.set(socket, (channel = new LineChannel()));
    return channel;
  };
  const server = Bun.listen({
    unix: socketPath,
    socket: {
      drain: (socket) => channelFor(socket).drain(socket),
      data: (socket, data) => {
        const channel = channelFor(socket);
        const line = channel.receive(data);
        if (line === undefined) return;
        const reply = (response: CliResponse) => channel.send(socket, response, true);
        let request: CliRequest;
        try {
          request = JSON.parse(line) as CliRequest;
        } catch {
          reply({ ok: false, error: "unreadable request" });
          return;
        }
        handle(request).then(reply, (error: unknown) =>
          reply({ ok: false, error: error instanceof Error ? error.message : String(error) }),
        );
      },
    },
  });
  // Only this user may send commands.
  await chmod(socketPath, 0o600);
  const { ino } = statSync(socketPath);
  return {
    stop: () => {
      server.stop(true);
      // Another instance may have taken the path over since.
      const now = (() => {
        try {
          return statSync(socketPath).ino;
        } catch {
          return undefined;
        }
      })();
      if (now === ino) void rm(socketPath, { force: true });
    },
  };
};

/** Marks a `panqe` shim as written by the app, so it may be rewritten but a foreign file never is. */
export const SHIM_MARKER = "# panqe command line: written by panqe.app";

const quote = (value: string) => `'${value.replaceAll("'", `'\\''`)}'`;

/** The `panqe` shell script: runs the bundled CLI with the bundled Bun. */
export const cliShim = (opts: { bun: string; script: string; socket: string; app: string }) =>
  `#!/bin/sh
${SHIM_MARKER}; it is rewritten at launch.
PANQE_SOCKET=${quote(opts.socket)} PANQE_APP=${quote(opts.app)} exec ${quote(opts.bun)} ${quote(opts.script)} "$@"
`;

/**
 * Write the shim to `target` unless another program owns that path. Returns
 * whether it was written (unchanged content counts as written).
 */
export const installCliShim = async (target: string, content: string): Promise<boolean> => {
  if (existsSync(target)) {
    const existing = await readFile(target, "utf8").catch(() => undefined);
    if (existing === undefined || !existing.includes(SHIM_MARKER)) return false;
    if (existing === content) return true;
  }
  await mkdir(dirname(target), { recursive: true });
  await writeFile(target, content, { mode: 0o755 });
  await chmod(target, 0o755);
  return true;
};
