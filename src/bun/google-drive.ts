import { cloudFolders, cloudPath } from "../shared/cloud";
import type { AccessTokens, CloudFile, CloudLocation, Drive, DriveFile } from "../shared/types";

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
    const params = new URLSearchParams({
      q: `${q} and trashed = false`,
      fields: `files(${FIELDS})`,
      orderBy: "modifiedTime desc",
      pageSize: "20",
      spaces: "drive",
    });
    return (await json<{ files: DriveFile[] }>(`${FILES}?${params}`)).files;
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
  const folder = async (names: string[]) => {
    let parent = "root";
    for (const name of names) {
      const [found] = await search(
        `name = ${quote(name)} and mimeType = '${FOLDER}' and ${quote(parent)} in parents`,
      );
      parent = found?.id ?? (await create({ name, mimeType: FOLDER, parents: [parent] })).id;
    }
    return parent;
  };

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
      const parsedMod = file.modifiedTime ? Date.parse(file.modifiedTime) : NaN;
      return {
        id: file.id,
        mimeType: file.mimeType,
        path: cloudPath(location),
        ...(Number.isFinite(parsedMod) && { lastModifiedMs: parsedMod }),
      };
    },

    list: async (workingDirectory: string): Promise<string[]> => {
      const parent = await findFolder(cloudFolders(workingDirectory));
      if (!parent) return [];
      const found = await search(`${quote(parent)} in parents`);
      const seen = new Set<string>();
      const names: string[] = [];
      for (const file of found) {
        if (file.mimeType.startsWith(GOOGLE_TYPES) || seen.has(file.name)) continue;
        seen.add(file.name);
        names.push(file.name);
      }
      return names;
    },

    md5: async (id: string) => {
      const file = await json<{ md5Checksum?: string; trashed?: boolean; name: string }>(
        `${FILES}/${id}?fields=md5Checksum,trashed,name`,
      );
      if (file.trashed) throw new Error(`${file.name} is in the Google Drive trash`);
      return file.md5Checksum ?? "";
    },

    download: async (id: string) => (await call(`${FILES}/${id}?alt=media`)).text(),

    upload: async (id: string, content: string, mimeType: string) =>
      (
        await json<{ md5Checksum?: string }>(
          `${UPLOAD}/${id}?uploadType=media&fields=md5Checksum`,
          {
            method: "PATCH",
            headers: { "content-type": mimeType },
            body: content,
          },
        )
      ).md5Checksum ?? "",

    rename: async (file: CloudFile, newName: string): Promise<CloudFile> => {
      const pathSlash = file.path.lastIndexOf("/");
      const newPath = pathSlash === -1 ? newName : `${file.path.slice(0, pathSlash + 1)}${newName}`;
      if (newPath === file.path) return file;
      await json<DriveFile>(`${FILES}/${file.id}?fields=${FIELDS}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name: newName }),
      });
      return { ...file, path: newPath };
    },

    listTree: async (workingDirectory: string, subDir: string): Promise<string[]> => {
      const subFolders = cloudFolders(subDir);
      const rootId = await findFolder([...cloudFolders(workingDirectory), ...subFolders]);
      if (!rootId) return [];
      const results: string[] = [];
      const walk = async (parentId: string, prefix: string, depth: number) => {
        if (depth > 3) return;
        const found = await search(`${quote(parentId)} in parents`);
        for (const item of found) {
          if (item.mimeType === FOLDER) {
            await walk(item.id, `${prefix}/${item.name}`, depth + 1);
          } else if (!item.mimeType.startsWith(GOOGLE_TYPES)) {
            results.push(`${prefix}/${item.name}`);
          }
        }
      };
      await walk(rootId, subFolders.join("/"), 1);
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

    deletePath: async (
      workingDirectory: string,
      relPath: string,
      recursive: boolean,
    ): Promise<void> => {
      const parts = [...cloudFolders(workingDirectory), ...cloudFolders(relPath)];
      if (recursive) {
        const folderId = await findFolder(parts);
        if (!folderId) return;
        await json<DriveFile>(`${FILES}/${folderId}?fields=${FIELDS}`, {
          method: "PATCH",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ trashed: true }),
        });
        return;
      }
      const name = parts.pop();
      if (!name) return;
      const parentId = await findFolder(parts);
      if (!parentId) return;
      const matches = await search(`name = ${quote(name)} and ${quote(parentId)} in parents`);
      const target = matches.find((f) => !f.mimeType.startsWith(GOOGLE_TYPES));
      if (!target) return;
      await json<DriveFile>(`${FILES}/${target.id}?fields=${FIELDS}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ trashed: true }),
      });
    },
  };
};
