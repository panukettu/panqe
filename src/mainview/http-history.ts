type RequestKey = { workspace: string; path: string; environment: string; requestId: string };

// Keep the last 12 sends plus one result for each of the 12 most recently
// used requests. Repeated sends on one tab don't erase its neighbors.
export function httpHistory<T extends RequestKey>(newestFirst: T[]): T[] {
  const seen = new Set<string>();
  return newestFirst.filter(({ workspace, path, environment, requestId }, index) => {
    const key = JSON.stringify([workspace, path, environment, requestId]);
    const first = !seen.has(key);
    seen.add(key);
    return index < 12 || (first && seen.size <= 12);
  });
}
