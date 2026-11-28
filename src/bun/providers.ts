import { existsSync } from "node:fs";
import { isAbsolute, join, resolve } from "node:path";
import { isPlainObject } from "../shared/objects";
import type { GoogleClient, ProvidersConfig, ProvidersState, R2Config } from "../shared/types";
import { expandHome } from "./store";

const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

const nonEmpty = (value: unknown): string | undefined =>
  typeof value === "string" && value.trim() ? value.trim() : undefined;

/**
 * Where providers.json is loaded from at runtime:
 * 1. `$PANQE_HOME/providers.json` when PANQE_HOME is set.
 * 2. `$XDG_CONFIG_HOME/panqe/providers.json` (`~/.config/panqe/providers.json` when unset)
 *    if it exists, or as the default target when neither location exists.
 * 3. `<userData>/providers.json` if it exists and the config-dir file does not.
 */
export const providersPath = (
  env: Record<string, string | undefined>,
  home: string,
  userData: string,
  exists: (path: string) => boolean = existsSync,
): string => {
  const panqeHome = env["PANQE_HOME"]?.trim();
  if (panqeHome) return join(resolve(home, expandHome(panqeHome, home)), "providers.json");
  const xdg = env["XDG_CONFIG_HOME"]?.trim();
  const config = join(
    xdg && isAbsolute(xdg) ? xdg : join(home, ".config"),
    "panqe",
    "providers.json",
  );
  if (exists(config)) return config;
  const fallback = join(userData, "providers.json");
  return exists(fallback) ? fallback : config;
};

const parseGdrive = (raw: unknown): GoogleClient | undefined => {
  if (raw === undefined) return undefined;
  if (!isPlainObject(raw)) throw new Error("gdrive must be an object.");
  const source = raw["installed"] !== undefined ? raw["installed"] : raw;
  if (!isPlainObject(source)) throw new Error("gdrive.installed must be an object.");
  const id = nonEmpty(source["client_id"]);
  const secret = nonEmpty(source["client_secret"]);
  if (!id && !secret) return undefined;
  if (!id || !secret) throw new Error("gdrive requires both client_id and client_secret.");
  return { id, secret };
};

const parseR2 = (raw: unknown): R2Config | undefined => {
  if (raw === undefined) return undefined;
  if (!isPlainObject(raw)) throw new Error("r2 must be an object.");
  const accountId = nonEmpty(raw["account_id"]);
  const bucket = nonEmpty(raw["bucket"]);
  const accessKeyId = nonEmpty(raw["access_key_id"]);
  const secretAccessKey = nonEmpty(raw["secret_access_key"]);
  const endpoint = nonEmpty(raw["endpoint"]);
  if (!accountId && !bucket && !accessKeyId && !secretAccessKey) return undefined;
  if (!accountId || !bucket || !accessKeyId || !secretAccessKey) {
    throw new Error("r2 requires account_id, bucket, access_key_id, and secret_access_key.");
  }
  return {
    accountId,
    bucket,
    accessKeyId,
    secretAccessKey,
    ...(endpoint && { endpoint }),
  };
};

/** Parse providers.json text into runtime cloud credentials. */
export const parseProviders = (text: string): ProvidersConfig => {
  if (!text.trim()) return {};
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (error) {
    throw new Error(`not valid JSON (${message(error)})`);
  }
  if (!isPlainObject(parsed)) throw new Error("must be a JSON object.");
  const gdrive = parseGdrive(parsed["gdrive"]);
  const r2 = parseR2(parsed["r2"]);
  return {
    ...(gdrive && { gdrive }),
    ...(r2 && { r2 }),
  };
};

/** Read providers.json at runtime; missing returns empty config, broken returns empty + error. */
export const readProviders = async (file: string): Promise<ProvidersState> => {
  const saved = Bun.file(file);
  if (!(await saved.exists())) return { providers: {} };
  try {
    return { providers: parseProviders(await saved.text()) };
  } catch (error) {
    return { providers: {}, error: `providers.json: ${message(error)}` };
  }
};
