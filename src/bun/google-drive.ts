import { initialContent } from "../shared/sketch-format";
import { cloudFolders, cloudPath } from "../shared/cloud";
import type {
  AccessTokens,
  CloudFile,
  CloudLocation,
  DirEntry,
  Drive,
  DriveFile,
} from "../shared/types";

const FILES = "https://www.googleapis.com/drive/v3/files";
const UPLOAD = "https://www.googleapis.com/upload/drive/v3/files";
const FOLDER = "application/vnd.google-apps.folder";
/** Docs, Sheets, folders, shortcuts…: no content of their own to edit. */
const GOOGLE_TYPES = "application/vnd.google-apps.";
const FIELDS = "id,name,mimeType,md5Checksum,modifiedTime";
/**
 * New files are text/plain whatever the extension: given none, Drive guesses
 * from the name, and a .ts file would become an MPEG transport stream.
 */
const NEW_FILE_TYPE = "text/plain";

type Fetch = (input: string, init?: RequestInit) => Promise<Response>;

/** A string literal for a Drive search query. */
export const quote = (value: string) => `'${value.replace(/\\/g, "\\\\").replace(/'/g, "\\'")}'`;

const describe = async (response: Response) => {
  const text = await response.text();
  try {
    return (JSON.parse(text) as { error: { message: string } }).error.message;
  } catch {
    return text.trim() || `HTTP ${response.status}`;
  }
};

/** Drive v3 over REST: the few calls a scratch file needs. */
export const createDrive = (tokens: AccessTokens, fetcher: Fetch = fetch): Drive => {
  const call = async (url: string, init: RequestInit = {}, retry = true): Promise<Response> => {
    const headers = new Headers(init.headers);
    headers.set("authorization", `Bearer ${await tokens.get()}`);
    const response = await fetcher(url, { ...init, headers });
    if (response.status === 401 && retry) {
      tokens.invalidate();
      return call(url, init, false);
    }
    if (!response.ok) throw new Error(`Google Drive: ${await describe(response)}`);
    return response;
  };

  const json = async <T>(url: string, init?: RequestInit) =>
    (await (await call(url, init)).json()) as T;

  const search = async (q: string) => {
    const all: DriveFile[] = [];
    let pageToken: string | undefined;
    do {
      const params = new URLSearchParams({
        q: `${q} and trashed = false`,
        fields: `nextPageToken,files(${FIELDS})`,
        orderBy: "modifiedTime desc",
        pageSize: "100",
        spaces: "drive",
      });
      if (pageToken) params.set("pageToken", pageToken);
      const res = await json<{ files: DriveFile[]; nextPageToken?: string }>(`${FILES}?${params}`);
      all.push(...res.files);
      pageToken = res.nextPageToken;
    } while (pageToken);
    return all;
  };

  const create = (metadata: { name: string; mimeType: string; parents: string[] }) =>
    json<DriveFile>(`${FILES}?fields=${FIELDS}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(metadata),
    });

  /** Look up an existing folder path under My Drive without creating missing ones. */
  const findFolder = async (names: string[]) => {
    let parent = "root";
    for (const name of names) {
      const [found] = await search(
        `name = ${quote(name)} and mimeType = '${FOLDER}' and ${quote(parent)} in parents`,
      );
      if (!found) return undefined;
      parent = found.id;
    }
    return parent;
  };

  /** The folder at this path under My Drive, creating the missing ones. Same names: the newest. */
  const folder = async (names: string[], created?: string[]) => {
    let parent = "root";
    for (const name of names) {
      const [found] = await search(
        `name = ${quote(name)} and mimeType = '${FOLDER}' and ${quote(parent)} in parents`,
      );
      parent = found?.id ?? (await create({ name, mimeType: FOLDER, parents: [parent] })).id;
      if (!found) created?.push(parent);
    }
    return parent;
  };

  const trash = async (id: string) => {
    await json<DriveFile>(`${FILES}/${id}?fields=${FIELDS}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ trashed: true }),
    });
  };

  const upload = async (id: string, content: string, mimeType: string) =>
    (
      await json<{ md5Checksum?: string }>(`${UPLOAD}/${id}?uploadType=media&fields=md5Checksum`, {
        method: "PATCH",
        headers: { "content-type": mimeType },
        body: content,
      })
    ).md5Checksum ?? "";

  return {
    open: async (location: CloudLocation): Promise<CloudFile> => {
      const { workingDirectory, defaultFilename: name } = location;
      const parent = await folder(cloudFolders(workingDirectory));
      const found = await search(`name = ${quote(name)} and ${quote(parent)} in parents`);
      const plain = found.find((file) => !file.mimeType.startsWith(GOOGLE_TYPES));
      if (!plain && found[0]) {
        throw new Error(
          `${name} in Google Drive is a ${found[0].mimeType.slice(GOOGLE_TYPES.length)}, not a plain file: rename it or pick another defaultFilename.`,
        );
      }
      const file = plain ?? (await create({ name, mimeType: NEW_FILE_TYPE, parents: [parent] }));
      const seed = plain ? "" : initialContent(name);
      if (seed) await upload(file.id, seed, file.mimeType);
      const parsedMod = file.modifiedTime ? Date.parse(file.modifiedTime) : NaN;
      return {
        id: file.id,
        mimeType: file.mimeType,
        path: cloudPath(location),
        ...(Number.isFinite(parsedMod) && { lastModifiedMs: parsedMod }),
      };
    },

    createFile: async ({ workingDirectory, defaultFilename: name }, content) => {
      const created: string[] = [];
      const removeEmptyFolders = async () => {
        for (const id of created.reverse()) {
          // Include subfolders, native Docs and shortcuts, even though listTree omits them.
          if ((await search(`${quote(id)} in parents`)).length) break;
          await trash(id);
        }
      };
      try {
        const parent = await folder(cloudFolders(workingDirectory), created);
        if ((await search(`name = ${quote(name)} and ${quote(parent)} in parents`)).length)
          throw new Error(`"${name}" already exists in Google Drive.`);

        // Create metadata and bytes together so a failed image upload leaves no empty file.
        const boundary = crypto.randomUUID();
        const metadata = { name, mimeType: NEW_FILE_TYPE, parents: [parent] };
        const file = await json<DriveFile>(`${UPLOAD}?uploadType=multipart&fields=${FIELDS}`, {
          method: "POST",
          headers: { "content-type": `multipart/related; boundary=${boundary}` },
          body: [
            `--${boundary}`,
            "Content-Type: application/json; charset=UTF-8",
            "",
            JSON.stringify(metadata),
            `--${boundary}`,
            `Content-Type: ${NEW_FILE_TYPE}; charset=UTF-8`,
            "",
            content,
            `--${boundary}--`,
            "",
          ].join("\r\n"),
        });
        return {
          id: file.id,
          md5: file.md5Checksum ?? "",
          remove: async () => {
            await trash(file.id);
            await removeEmptyFolders();
          },
        };
      } catch (error) {
        await removeEmptyFolders();
        throw error;
      }
    },

    list: async (workingDirectory: string): Promise<string[]> => {
      const parent = await findFolder(cloudFolders(workingDirectory));
      if (!parent) return [];
      const found = await search(
        `${quote(parent)} in parents and not mimeType contains '${GOOGLE_TYPES}'`,
      );
      const seen = new Set<string>();
      const names: string[] = [];
      for (const file of found) {
        if (file.mimeType.startsWith(GOOGLE_TYPES) || seen.has(file.name)) continue;
        seen.add(file.name);
        names.push(file.name);
      }
      return names;
    },

    readMany: async (
      workingDirectory: string,
      relPaths: string[],
    ): Promise<Map<string, string>> => {
      const out = new Map<string, string>();
      if (relPaths.length === 0) return out;
      const rootParts = cloudFolders(workingDirectory);
      const folderCache = new Map<string, Promise<string | undefined>>();
      const resolveFolder = (parts: string[]): Promise<string | undefined> => {
        const key = parts.join("/");
        let cached = folderCache.get(key);
        if (!cached) {
          cached = (async () => {
            if (parts.length === 0) return "root";
            const parent = await resolveFolder(parts.slice(0, -1));
            if (!parent) return undefined;
            const name = parts.at(-1)!;
            const [found] = await search(
              `name = ${quote(name)} and mimeType = '${FOLDER}' and ${quote(parent)} in parents`,
            );
            return found?.id;
          })();
          folderCache.set(key, cached);
        }
        return cached;
      };
      await Promise.all(
        relPaths.map(async (rel) => {
          const parts = [...rootParts, ...cloudFolders(rel)];
          const name = parts.pop();
          if (!name) return;
          const parentId = await resolveFolder(parts);
          if (!parentId) return;
          const matches = await search(`name = ${quote(name)} and ${quote(parentId)} in parents`);
          const target = matches.find((f) => !f.mimeType.startsWith(GOOGLE_TYPES));
          if (!target) return;
          try {
            out.set(rel, await (await call(`${FILES}/${target.id}?alt=media`)).text());
          } catch {
            // Skip transiently unreadable or deleted files.
          }
        }),
      );
      return out;
    },

    md5: async (id: string) => {
      const file = await json<{ md5Checksum?: string; trashed?: boolean; name: string }>(
        `${FILES}/${id}?fields=md5Checksum,trashed,name`,
      );
      if (file.trashed) throw new Error(`${file.name} is in the Google Drive trash`);
      return file.md5Checksum ?? "";
    },

    download: async (id: string) => (await call(`${FILES}/${id}?alt=media`)).text(),

    upload,

    rename: async (file: CloudFile, newName: string): Promise<CloudFile> => {
      const pathSlash = file.path.lastIndexOf("/");
      const newPath = pathSlash === -1 ? newName : `${file.path.slice(0, pathSlash + 1)}${newName}`;
      if (newPath === file.path) return file;
      const meta = await json<{ parents?: string[] }>(`${FILES}/${file.id}?fields=parents`);
      const parent = meta.parents?.[0];
      if (parent) {
        const existing = await search(`name = ${quote(newName)} and ${quote(parent)} in parents`);
        if (existing.some((f) => f.id !== file.id && !f.mimeType.startsWith(GOOGLE_TYPES))) {
          throw new Error(`"${newName}" already exists in Google Drive.`);
        }
      }
      const updated = await json<DriveFile>(`${FILES}/${file.id}?fields=${FIELDS}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name: newName }),
      });
      const parsedMod = updated.modifiedTime ? Date.parse(updated.modifiedTime) : NaN;
      return {
        ...file,
        path: newPath,
        ...(Number.isFinite(parsedMod) && { lastModifiedMs: parsedMod }),
      };
    },

    listTree: async (workingDirectory: string, subDir: string): Promise<string[]> => {
      const subFolders = cloudFolders(subDir);
      const rootId = await findFolder([...cloudFolders(workingDirectory), ...subFolders]);
      if (!rootId) return [];
      const results: string[] = [];
      const seen = new Set<string>();
      const walk = async (parentId: string, prefix: string) => {
        if (seen.has(parentId)) return;
        seen.add(parentId);
        const found = await search(`${quote(parentId)} in parents`);
        for (const item of found) {
          if (item.mimeType === FOLDER) {
            await walk(item.id, `${prefix}/${item.name}`);
          } else if (!item.mimeType.startsWith(GOOGLE_TYPES)) {
            results.push(`${prefix}/${item.name}`);
          }
        }
      };
      await walk(rootId, subFolders.join("/"));
      return results;
    },

    renamePrefix: async (
      workingDirectory: string,
      oldRelDir: string,
      newRelDir: string,
      primaryFileRename?: { oldName: string; newName: string },
    ): Promise<void> => {
      const oldParts = [...cloudFolders(workingDirectory), ...cloudFolders(oldRelDir)];
      const newParts = [...cloudFolders(workingDirectory), ...cloudFolders(newRelDir)];
      const newName = newParts.at(-1);
      if (!newName) return;
      const existing = await findFolder(newParts);
      if (existing) throw new Error(`"${newName}" already exists in Google Drive.`);
      const folderId = await findFolder(oldParts);
      if (!folderId) throw new Error(`"${oldParts.at(-1)}" not found in Google Drive.`);
      await json<DriveFile>(`${FILES}/${folderId}?fields=${FIELDS}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name: newName }),
      });
      if (primaryFileRename) {
        const matches = await search(
          `name = ${quote(primaryFileRename.oldName)} and ${quote(folderId)} in parents`,
        );
        const primary = matches.find((f) => !f.mimeType.startsWith(GOOGLE_TYPES));
        if (primary) {
          await json<DriveFile>(`${FILES}/${primary.id}?fields=${FIELDS}`, {
            method: "PATCH",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ name: primaryFileRename.newName }),
          });
        }
      }
    },

    listDir: async (workingDirectory: string, relDir: string): Promise<DirEntry[]> => {
      const parent = await findFolder([...cloudFolders(workingDirectory), ...cloudFolders(relDir)]);
      if (!parent) return [];
      const found = await search(`${quote(parent)} in parents`);
      const dirs = new Set<string>();
      const files = new Set<string>();
      for (const item of found) {
        if (item.mimeType === FOLDER) dirs.add(item.name);
        else if (!item.mimeType.startsWith(GOOGLE_TYPES)) files.add(item.name);
      }
      const sorted = (names: Set<string>) => [...names].sort((a, b) => a.localeCompare(b));
      return [
        ...sorted(dirs).map((name) => ({ name, dir: true })),
        ...sorted(files).map((name) => ({ name, dir: false })),
      ];
    },

    mkdir: async (workingDirectory: string, relDir: string): Promise<void> => {
      await folder([...cloudFolders(workingDirectory), ...cloudFolders(relDir)]);
    },

    deletePath: async (
      workingDirectory: string,
      relPath: string,
      recursive: boolean,
    ): Promise<void> => {
      const parts = [...cloudFolders(workingDirectory), ...cloudFolders(relPath)];
      if (recursive) {
        const folderId = await findFolder(parts);
        if (folderId) await trash(folderId);
        return;
      }
      const name = parts.pop();
      if (!name) return;
      const parentId = await findFolder(parts);
      if (!parentId) return;
      const matches = await search(`name = ${quote(name)} and ${quote(parentId)} in parents`);
      const target = matches.find((f) => !f.mimeType.startsWith(GOOGLE_TYPES));
      if (target) await trash(target.id);
    },
  };
};
