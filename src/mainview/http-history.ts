type Entry = {
  workspace: string;
  path: string;
  environment: string;
  requestId: string;
  response: { bytes: number };
};
/** Parsed JSON takes several times this much memory. */
const MAX_BYTES = 8 * 1024 * 1024;

// Keep the last 12 sends plus one result for each of the 12 most recently
// used requests, up to a total size. Repeated sends on one tab don't erase its neighbors.
export function httpHistory<T extends Entry>(newestFirst: T[]): T[] {
  const seen = new Set<string>();
  let bytes = 0;
  return newestFirst.filter(({ workspace, path, environment, requestId, response }, index) => {
    const key = JSON.stringify([workspace, path, environment, requestId]);
    const first = !seen.has(key);
    seen.add(key);
    if (index >= 12 && !(first && seen.size <= 12)) return false;
    if (index && bytes + response.bytes > MAX_BYTES) return false;
    bytes += response.bytes;
    return true;
  });
}
