import type { CloudLocation, CloudProvider } from "./types";

/** Virtual root for cloud files' paths, which name their editor models and window titles. */
export const CLOUD_ROOT = "/cloud";

/** Whether `path` is a virtual cloud document path under `/cloud/...`. */
export const isCloudPath = (path: string): boolean => path.startsWith(`${CLOUD_ROOT}/`);

const CLOUD_LABELS: Record<CloudProvider, string> = {
  gdrive: "Google Drive",
  r2: "Cloudflare R2",
};

export const cloudLabel = (provider?: CloudProvider): string =>
  provider ? CLOUD_LABELS[provider] : "Cloud";

export const cloudShortLabel = (provider?: CloudProvider): string => provider ?? "cloud";

/** Extract the cloud provider from a virtual cloud path (`/cloud/<provider>/...`). */
export const cloudProviderFromPath = (path: string): CloudProvider | undefined => {
  if (!path.startsWith(`${CLOUD_ROOT}/`)) return undefined;
  const rest = path.slice(CLOUD_ROOT.length + 1);
  const slash = rest.indexOf("/");
  const segment = slash === -1 ? rest : rest.slice(0, slash);
  return segment in CLOUD_LABELS ? (segment as CloudProvider) : undefined;
};

export const fileName = (path: string) => path.slice(path.lastIndexOf("/") + 1);

/** Whether `name` is a safe single-segment filename (no slashes, NUL, "." or ".."). */
export const isValidFilename = (name: string): boolean => {
  const trimmed = name.trim();
  return !!trimmed && !/[/\\\0]/.test(trimmed) && trimmed !== "." && trimmed !== "..";
};

/** Names the local file switcher can display and reopen without trimming or changing them. */
export const isListedLocalFile = (name: string) =>
  !name.startsWith(".") && name === name.trim() && isValidFilename(name);

/** The folder names in a cloud `workingDirectory`, outer slashes dropped. */
export const cloudFolders = (workingDirectory: string) =>
  workingDirectory.split("/").filter(Boolean);

/** The virtual path of the cloud file these settings name. */
export const cloudPath = ({ provider, workingDirectory, defaultFilename }: CloudLocation) =>
  [CLOUD_ROOT, provider, ...cloudFolders(workingDirectory), defaultFilename].join("/");

export const cloudChangedNotice = (path: string) =>
  `${fileName(path)} changed in ${cloudLabel(cloudProviderFromPath(path))} since your unsaved edits began. ⌘S overwrites it with your text.`;
