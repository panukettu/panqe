import { cloudFolders, cloudPath } from "../shared/cloud";
import type { CloudChange, CloudEntry, CloudLocation, Doc, Drive } from "../shared/types";

/**
 * Cloud scratch files and what the editor knows of each. A save checks for
 * cloud changes before upload; a manual save (Cmd+S)
 * writes over one it has (`sent`). Calls run one at a time, so a check can't
 * read a save's half-done state. Remote writers can still race the upload.
 */
export const createCloudFiles = (drive: Drive, notify: (change: CloudChange) => void) => {
  /** By virtual path. */
  const entries = new Map<string, CloudEntry>();
  let queue: Promise<unknown> = Promise.resolve();

  const serial = <T>(task: () => Promise<T>): Promise<T> => {
    const run = queue.then(task, task);
    queue = run.catch(() => {});
    return run;
  };

  const read = async (location: CloudLocation, kept?: CloudEntry) => {
    if (!kept && drive.openWithContent) return drive.openWithContent(location);
    const file = kept ?? (await drive.open(location));
    const md5 = await drive.md5(file.id);
    return { file, md5, content: await drive.download(file.id) };
  };

  /** Send the cloud's newer text once per md5. */
  const announce = async (entry: CloudEntry, md5: string) => {
    if (md5 === entry.sent) return;
    const content = await drive.download(entry.id);
    entry.sent = md5;
    notify({ path: entry.path, md5, content });
  };

  return {
    retain: (paths: ReadonlySet<string>) => {
      // Serialize eviction with network calls using these entries.
      void serial(async () => {
        for (const path of entries.keys()) if (!paths.has(path)) entries.delete(path);
      });
    },
    list: (workingDirectory: string) =>
      serial(() => (drive.list ? drive.list(workingDirectory) : Promise.resolve([]))),
    listTree: (workingDirectory: string, subDir: string) =>
      serial(() =>
        drive.listTree ? drive.listTree(workingDirectory, subDir) : Promise.resolve([]),
      ),
    readMany: (workingDirectory: string, relPaths: string[]) =>
      drive.readMany
        ? drive.readMany(workingDirectory, relPaths)
        : Promise.resolve(new Map<string, string>()),
    renamePrefix: (
      workingDirectory: string,
      oldRelDir: string,
      newRelDir: string,
      primaryFileRename?: { oldName: string; newName: string },
    ) =>
      serial(async () => {
        if (!drive.renamePrefix) {
          throw new Error("Renaming folders isn't supported for this cloud provider.");
        }
        await drive.renamePrefix(workingDirectory, oldRelDir, newRelDir, primaryFileRename);
        // Clear any cached entries under the old directory prefix so next open fetches fresh metadata.
        const marker = `/${oldRelDir.replace(/^\/+|\/+$/g, "")}/`;
        for (const p of entries.keys()) {
          if (p.includes(marker)) entries.delete(p);
        }
      }),
    listDir: (workingDirectory: string, relDir: string) =>
      serial(() => {
        if (!drive.listDir)
          throw new Error("Listing folders isn't supported for this cloud provider.");
        return drive.listDir(workingDirectory, relDir);
      }),
    mkdir: (workingDirectory: string, relDir: string) =>
      serial(() => {
        if (!drive.mkdir)
          throw new Error("Creating folders isn't supported for this cloud provider.");
        return drive.mkdir(workingDirectory, relDir);
      }),
    deletePath: (workingDirectory: string, relPath: string, recursive: boolean) =>
      serial(async () => {
        if (!drive.deletePath) {
          throw new Error("Deleting isn't supported for this cloud provider.");
        }
        await drive.deletePath(workingDirectory, relPath, recursive);
        // Virtual paths are /cloud/<provider>/<working directory>/<relPath>.
        const removed = [...cloudFolders(workingDirectory), ...cloudFolders(relPath)].join("/");
        for (const p of entries.keys()) {
          const inWorkspace = p.split("/").slice(3).join("/");
          if (inWorkspace === removed || inWorkspace.startsWith(`${removed}/`)) entries.delete(p);
        }
      }),
    /** Internal edits never register a document or advance an editor's saved base. */
    edit: (location: CloudLocation, change: (text: string) => string) =>
      serial(async () => {
        const { file, md5, content } = await read(location);
        const next = change(content);
        if (next === content) return true;
        const open = entries.get(file.path);
        if (open && (open.id !== file.id || open.base !== md5)) return false;
        if ((await drive.md5(file.id)) !== md5) return false;
        await drive.upload(file.id, next, file.mimeType);
        return true;
      }),

    /** Create in one operation. A failed batch may undo only its own unchanged files. */
    writeNew: (location: CloudLocation, content: string) =>
      serial(async () => {
        if (!drive.createFile)
          throw new Error("Creating files isn't supported for this cloud provider.");
        const path = cloudPath(location);
        if (entries.has(path)) throw new Error(`${path} is already open.`);
        const created = await drive.createFile(location, content);
        return () =>
          serial(async () => {
            if ((await drive.md5(created.id)) !== created.md5)
              throw new Error(`${path} changed while copying.`);
            await created.remove();
            if (entries.get(path)?.id === created.id) entries.delete(path);
          });
      }),

    /**
     * The file `location` names, or with `keep` the file at that path: it has
     * unsaved edits, which stay based on the cloud text they began from.
     * `changed`: the cloud moved on since then.
     */
    open: (location: CloudLocation, keep?: string) =>
      serial(async (): Promise<{ doc: Doc; changed: boolean; md5: string }> => {
        const kept = keep === undefined ? undefined : entries.get(keep);
        const { file, md5, content } = await read(location, kept);
        const entry = kept ?? { ...file, base: md5 };
        const changed = !!kept && md5 !== kept.base;
        if (changed) entry.sent = md5;
        else {
          entry.base = md5;
          delete entry.sent;
        }
        entries.set(entry.path, entry);
        return {
          doc: {
            kind: "cloud",
            path: entry.path,
            content,
            ...(entry.lastModifiedMs !== undefined && { lastModifiedMs: entry.lastModifiedMs }),
          },
          changed,
          md5,
        };
      }),

    /** Upload unless the cloud changed (see above); false when not written. */
    save: (path: string, content: string, manual: boolean) =>
      serial(async () => {
        const entry = entries.get(path);
        if (!entry) throw new Error(`Not an open cloud file: ${path}`);
        const remote = await drive.md5(entry.id);
        if (remote !== entry.base && !(manual && remote === entry.sent)) {
          await announce(entry, remote);
          return false;
        }
        entry.base = await drive.upload(entry.id, content, entry.mimeType);
        delete entry.sent;
        return true;
      }),

    /** Polling: send the cloud's text if it changed. */
    check: (path: string) =>
      serial(async () => {
        const entry = entries.get(path);
        if (!entry) return;
        const remote = await drive.md5(entry.id);
        if (remote !== entry.base) await announce(entry, remote);
      }),

    /** The editor now shows the text sent with `md5`. */
    loaded: (path: string, md5: string) => {
      void serial(async () => {
        const entry = entries.get(path);
        if (entry?.sent !== md5) return;
        entry.base = md5;
        delete entry.sent;
      });
    },

    /** Rename an open cloud file to `newName` in the same folder. */
    rename: (path: string, newName: string) =>
      serial(async (): Promise<Doc> => {
        const entry = entries.get(path);
        if (!entry) throw new Error(`Not an open cloud file: ${path}`);
        if (!drive.rename) throw new Error("Renaming isn't supported for this cloud provider.");
        const renamed = await drive.rename(
          { id: entry.id, mimeType: entry.mimeType, path: entry.path },
          newName,
        );
        const [md5, content] = await Promise.all([
          drive.md5(renamed.id),
          drive.download(renamed.id),
        ]);
        entries.delete(path);
        const nextEntry: CloudEntry = { ...renamed, base: md5 };
        entries.set(renamed.path, nextEntry);
        return {
          kind: "cloud",
          path: renamed.path,
          content,
          ...(renamed.lastModifiedMs !== undefined && { lastModifiedMs: renamed.lastModifiedMs }),
        };
      }),
  };
};
