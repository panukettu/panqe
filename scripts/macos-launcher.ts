import { $ } from "bun";
import { createHash } from "node:crypto";
import { readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";

// Electrobun ships the same launcher in every app. macOS uses its Mach-O UUID
// to identify the app for Local Network permission (Apple TN3179).
async function identifyLauncher(bundle: string, identifier: string, channel: string) {
  const path = join(bundle, "Contents/MacOS/launcher");
  const output = await $`dwarfdump --uuid ${path}`.text();
  const matches = [...output.matchAll(/^UUID: ([\da-f-]{36}) /gim)];
  if (matches.length !== 1) throw new Error("Expected one thin macOS launcher with a UUID.");
  const original = Buffer.from(matches[0]![1]!.replaceAll("-", ""), "hex");
  const binary = readFileSync(path);
  const offset = binary.indexOf(original);
  if (offset < 0 || offset !== binary.lastIndexOf(original))
    throw new Error("Cannot uniquely locate the launcher UUID.");

  // A deterministic UUIDv8 per app, channel and upstream launcher build.
  const uuid = createHash("sha256").update(`${identifier}:${channel}:`).update(original).digest();
  uuid[6] = (uuid[6]! & 0x0f) | 0x80;
  uuid[8] = (uuid[8]! & 0x3f) | 0x80;
  uuid.copy(binary, offset, 0, 16);

  // Use a fresh inode so the shared launcher and any running copy stay intact.
  const staged = path + ".new";
  writeFileSync(staged, binary, { mode: 0o755 });
  renameSync(staged, path);
  // Electrobun only runs its own signing step for release builds.
  if (channel === "dev") {
    await $`codesign --force --sign - ${bundle}`;
    await $`codesign --verify --strict ${bundle}`;
  }
}

const {
  ELECTROBUN_OS,
  ELECTROBUN_BUILD_DIR: dir,
  ELECTROBUN_BUILD_ENV: channel,
  ELECTROBUN_APP_NAME: name,
  ELECTROBUN_APP_IDENTIFIER: identifier,
} = process.env;
if (ELECTROBUN_OS === "macos") {
  if (!dir || !name || !channel || !identifier)
    throw new Error("Missing Electrobun build settings.");
  const app = channel === "stable" ? name : `${name}-${channel}`;
  await identifyLauncher(join(dir, app + ".app"), identifier, channel);
}
