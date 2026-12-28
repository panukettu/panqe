import type { AutoSave } from "../shared/types";
import { initialContent } from "../shared/sketch-format";

/** The editor owns the text. Versions must return to their old value on undo. */
export type TextSource = { text: () => string; version: () => number };
type FileState = {
  saved: string;
  current: string | TextSource;
  savedVersion?: number;
  versionSource?: TextSource;
};
const text = (file: FileState) =>
  typeof file.current === "string" ? file.current : file.current.text();

export type SaverHooks = {
  write: (path: string, content: string, manual: boolean) => Promise<boolean | void>;
  onDirty: (dirty: boolean) => void;
  onError: (message: string) => void;
};

/** Serial writes, with at most one pending autosave per file between manual saves. */
export const createSaver = ({ write, onDirty, onError }: SaverHooks) => {
  const files = new Map<string, FileState>();
  let options: AutoSave = { autoSave: true, autoSaveDelay: 300 };
  let shown = "";
  let reported: boolean | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let queue: Promise<boolean> = Promise.resolve(true);
  let disposed = false;
  let paused = false;
  type Snapshot = { content: string; source: FileState["current"]; version?: number };
  type Pending = { snapshot: Snapshot; result: Promise<boolean> };
  const pendingAuto = new Map<string, Pending>();
  const writing = new Map<string, number>();

  const isDirty = (path: string) => {
    const file = files.get(path);
    return (
      !!file &&
      (typeof file.current === "string"
        ? file.current !== file.saved
        : file.current.version() !== file.savedVersion)
    );
  };
  const report = (force = false) => {
    const dirty = isDirty(shown);
    if (force || dirty !== reported) onDirty(dirty);
    reported = dirty;
  };

  const savePath = (path: string, manual: boolean): Promise<boolean> => {
    const file = files.get(path);
    if (disposed || !file) return Promise.resolve(false);
    if (!isDirty(path) && !writing.has(path)) return queue;
    const snapshot: Snapshot = {
      content: text(file) || initialContent(path),
      source: file.current,
      version: typeof file.current === "string" ? undefined : file.current.version(),
    };
    const pending = pendingAuto.get(path);
    if (!manual && pending) {
      pending.snapshot = snapshot;
      return pending.result;
    }
    // A manual save is an ordering boundary; later autosaves cannot replace it.
    pendingAuto.delete(path);
    const request: Pending = { snapshot, result: Promise.resolve(false) };
    writing.set(path, (writing.get(path) ?? 0) + 1);
    request.result = queue.then(async () => {
      if (pendingAuto.get(path) === request) pendingAuto.delete(path);
      const { content, source, version } = request.snapshot;
      try {
        // A deletion can forget a file while this save waits behind another write.
        if (files.get(path) !== file) return false;
        if (content !== file.saved && (await write(path, content, manual)) === false) return false;
        if (files.get(path) !== file) return false;
        if (typeof source === "string" && source === file.current) file.current = content;
        file.saved = content;
        file.savedVersion = source === file.current ? version : undefined;
        file.versionSource = typeof file.current === "string" ? undefined : file.current;
        // A model may have been replaced while this write was in flight.
        if (
          !disposed &&
          typeof file.current !== "string" &&
          file.current.version() !== file.savedVersion &&
          text(file) === content
        ) {
          file.savedVersion = file.current.version();
        }
        if (path === shown && !disposed) {
          report();
          schedule();
        }
        return true;
      } catch (error) {
        onError(`save failed: ${error instanceof Error ? error.message : String(error)}`);
        return false;
      } finally {
        const count = (writing.get(path) ?? 1) - 1;
        if (count) writing.set(path, count);
        else writing.delete(path);
      }
    });
    // A reporting hook must not poison subsequent writes.
    queue = request.result.catch(() => false);
    if (!manual) pendingAuto.set(path, request);
    return request.result;
  };

  const save = (manual = false) => {
    clearTimeout(timer);
    return savePath(shown, manual);
  };
  const schedule = () => {
    clearTimeout(timer);
    if (!disposed && !paused && options.autoSave && isDirty(shown)) {
      timer = setTimeout(() => void save(), options.autoSaveDelay);
    }
  };
  const flush = async () => {
    // Include writes enqueued while the current one was completing.
    let observed;
    do {
      observed = queue;
      await observed;
    } while (observed !== queue);
  };

  return {
    save,
    savePath,
    isDirty,
    flush,
    dirtyPaths: () => [...files.keys()].filter(isDirty),
    autoSaveNow: () => (options.autoSave && !paused ? save() : queue),
    saveAll: async () => {
      clearTimeout(timer);
      await flush();
      const results = await Promise.all(
        [...files.keys()].filter(isDirty).map((path) => savePath(path, true)),
      );
      return results.every(Boolean) && ![...files.keys()].some(isDirty);
    },
    pause: (value: boolean) => {
      paused = value;
      schedule();
    },
    show: (path: string, diskContent: string): string => {
      clearTimeout(timer);
      shown = path;
      const previous = files.get(path);
      const content = previous && isDirty(path) ? text(previous) : diskContent;
      const file = previous ?? { saved: diskContent, current: content };
      if (file.saved !== diskContent) file.savedVersion = undefined;
      file.saved = diskContent;
      file.current = content;
      files.set(path, file);
      report(true);
      schedule();
      return content;
    },
    /** Bind once when opening a model; subsequent edits only read its version. */
    track: (path: string, source: TextSource) => {
      const file = files.get(path);
      if (!file) return;
      const previousVersion = file.versionSource === source ? file.savedVersion : undefined;
      file.current = source;
      const current = source.text();
      const unchanged =
        current === file.saved ||
        (file.saved.includes("\r") && current === file.saved.replace(/\r\n?/g, "\n"));
      file.savedVersion = unchanged ? source.version() : previousVersion;
      file.versionSource = source;
      report();
    },
    change: (path: string, current: string | TextSource) => {
      const file = files.get(path);
      if (disposed || path !== shown || !file) return;
      file.current = current;
      report();
      schedule();
    },
    /** Apply an edit to the latest buffer without replacing the saved baseline. */
    editOpen: (
      path: string,
      change: (current: string) => string,
      replaceShown: (content: string) => void,
    ) => {
      const file = files.get(path);
      if (!file) return false;
      const before = text(file);
      const after = change(before);
      if (before !== after) {
        if (shown === path) replaceShown(after);
        else file.current = after;
      }
      return true;
    },
    /** Re-key a tracked document after a rename, preserving its dirty/saved version state. */
    rename: (oldPath: string, newPath: string, diskContent?: string) => {
      const file = files.get(oldPath);
      if (!file) return;
      const wasDirty = isDirty(oldPath);
      files.delete(oldPath);
      if (diskContent !== undefined && !wasDirty) file.saved = diskContent;
      files.set(newPath, file);
      if (shown === oldPath) shown = newPath;
      const pending = pendingAuto.get(oldPath);
      if (pending) {
        pendingAuto.delete(oldPath);
        pendingAuto.set(newPath, pending);
      }
      const inFlight = writing.get(oldPath);
      if (inFlight !== undefined) {
        writing.delete(oldPath);
        writing.set(newPath, inFlight);
      }
      report(true);
    },
    /** Release obsolete clean files, keeping unsaved or in-flight documents alive. */
    retain: (paths: Iterable<string>) => {
      const keep = new Set(paths);
      keep.add(shown);
      for (const path of files.keys()) {
        if (!keep.has(path) && !isDirty(path) && !writing.has(path)) files.delete(path);
      }
      return [...files.keys()];
    },
    /** Drop deleted documents unconditionally (even if dirty) so they never block quit/save. */
    forget: (match: (path: string) => boolean) => {
      let removedShown = false;
      for (const path of files.keys()) {
        if (!match(path)) continue;
        files.delete(path);
        pendingAuto.delete(path);
        if (path === shown) removedShown = true;
      }
      if (removedShown) clearTimeout(timer);
      report(true);
    },
    /** Update saved baseline for a clean background file modified by the main process. */
    /** Whether `content` is what was last saved (or loaded) for `path`. */
    isSaved: (path: string, content: string) => files.get(path)?.saved === content,
    syncDisk: (path: string, diskContent: string) => {
      const file = files.get(path);
      if (!file || isDirty(path)) return;
      file.saved = diskContent;
      file.current = diskContent;
      file.savedVersion = undefined;
    },
    configure: (next: AutoSave) => {
      options = { ...next };
      schedule();
    },
    dispose: () => {
      disposed = true;
      clearTimeout(timer);
      files.clear();
    },
  };
};
