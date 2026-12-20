import { realpathSync } from "node:fs";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import type { CliRequest } from "../cli/panqe";
import { cloudShortLabel, isCloudPath } from "../shared/cloud";
import { isValidRelativePath } from "../shared/tasks";
import type { CloudProvider, Workspace } from "../shared/types";

export type CliTarget = { kind: Workspace; provider?: CloudProvider };

export const targetLabel = (target: CliTarget) =>
  target.kind === "cloud" ? cloudShortLabel(target.provider) : "local";

/** `path` with symlinks resolved (e.g. /tmp -> /private/tmp), also when its tail doesn't exist yet. */
export const realPath = (path: string): string => {
  try {
    return realpathSync(path);
  } catch {
    const parent = dirname(path);
    return parent === path ? path : join(realPath(parent), basename(path));
  }
};

const outside = (rel: string) => rel === ".." || rel.startsWith(`..${sep}`) || isAbsolute(rel);

/** Only open accepts an explicit filesystem path outside the local workspace. */
export const cliPath = (
  request: Extract<CliRequest, { cmd: "open" | "ls" | "mkdir" | "rm" }>,
  target: CliTarget,
  root: string,
  home: string,
): { rel: string; target: CliTarget; localPath?: string } => {
  const { path: input = "", cwd } = request;
  let path = input;
  if (path === "~" || path.startsWith("~/")) path = join(home, path.slice(1));
  else if (/^\.\.?(\/|$)/.test(path)) path = resolve(cwd, path);
  const realRoot = realPath(root);
  let rel: string;
  if (isAbsolute(path)) {
    if (request.provider && target.kind === "cloud") {
      throw new Error(`${input} is a local path, but you asked for ${targetLabel(target)}.`);
    }
    const abs = resolve(path);
    const real = abs === dirname(abs) ? abs : join(realPath(dirname(abs)), basename(abs));
    const fromRoot = relative(realRoot, real);
    if (request.cmd === "open") {
      if (input.endsWith("/"))
        throw new Error(`Give a file path without a trailing slash: ${input}`);
      // Preserve the workspace's path when it is itself a symlink, so a file
      // opened both ways still has a single editor buffer.
      const localPath = outside(fromRoot) ? real : join(root, fromRoot);
      if (isCloudPath(localPath)) throw new Error("/cloud/ is reserved for cloud documents.");
      return { target: { kind: "local" }, localPath, rel: "" };
    }
    if (outside(fromRoot)) throw new Error(`${input} is outside the local workspace (${root}).`);
    rel = fromRoot.split(sep).join("/");
    target = { kind: "local" };
  } else {
    rel = path.replace(/\/{2,}/g, "/").replace(/\/+$/, "");
  }
  // Workspace paths are trimmed elsewhere, so a padded name would name a different entry.
  if (rel && (!isValidRelativePath(rel) || rel.split("/").some((seg) => seg !== seg.trim()))) {
    throw new Error(`"${input}" isn't a usable workspace path.`);
  }
  if (target.kind === "local" && rel) {
    const full = join(root, rel);
    // rm acts on the entry itself, so only follow its parent folders.
    if (outside(relative(realRoot, realPath(request.cmd === "rm" ? dirname(full) : full)))) {
      throw new Error(`${input} leads outside the local workspace (${root}) through a symlink.`);
    }
  }
  return { rel, target };
};
