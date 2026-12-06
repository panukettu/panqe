import { mkdir } from "node:fs/promises";
import { dirname, join } from "node:path";
import {
  loadMergedSnips,
  seedSnips,
  SNIPS_FILENAME,
  type SnipsLayer,
  type SnipsState,
} from "../shared/snips";
import { expandHome } from "./store";

/** Local `snips.json` path inside the local workspace root (`$PANQE_ROOT/snips.json`, default `~/.panqe/snips.json`). */
export const localSnipsPath = (localWorkingDirectory: string, home: string): string =>
  join(expandHome(localWorkingDirectory, home), SNIPS_FILENAME);

/** Read local `snips.json` text if it exists; returns `undefined` when missing. */
export const readLocalSnipsText = async (file: string): Promise<string | undefined> => {
  const saved = Bun.file(file);
  if (!(await saved.exists())) return undefined;
  return saved.text();
};

/** Create local `snips.json` with `$schema` if it doesn't exist yet. */
export const ensureLocalSnipsFile = async (file: string): Promise<void> => {
  const saved = Bun.file(file);
  if (await saved.exists()) return;
  await mkdir(dirname(file), { recursive: true });
  await Bun.write(file, seedSnips());
};

export type SnipsSourceReaders = {
  /** Read `snips.json` from Google Drive (lowest precedence). */
  readGdrive?: () => Promise<string | undefined>;
  /** Read `snips.json` from Cloudflare R2 (overrides gdrive). */
  readR2?: () => Promise<string | undefined>;
  /** Read local `$PANQE_ROOT/snips.json` (highest precedence). */
  readLocal: () => Promise<string | undefined>;
};

const safeRead = async (
  reader: (() => Promise<string | undefined>) | undefined,
): Promise<string | undefined> => {
  if (!reader) return undefined;
  try {
    return await reader();
  } catch {
    // Offline or unreadable cloud source: skip silently without blocking other layers.
    return undefined;
  }
};

/**
 * Load and merge `snips.json` across providers in precedence order:
 * `gdrive` -> `r2` -> `local` (later wins on identical triggers).
 */
export const loadSnipsFromSources = async (sources: SnipsSourceReaders): Promise<SnipsState> => {
  const [gdriveText, r2Text, localText] = await Promise.all([
    safeRead(sources.readGdrive),
    safeRead(sources.readR2),
    safeRead(sources.readLocal),
  ]);
  const layers: SnipsLayer[] = [
    { source: "gdrive", text: gdriveText },
    { source: "r2", text: r2Text },
    { source: "local", text: localText },
  ];
  return loadMergedSnips(layers);
};
