import { cloudFolders, cloudPath } from "../shared/cloud";
import type { AccessTokens, CloudFile, CloudLocation, Drive, DriveFile } from "../shared/types";

const FILES = "https://www.googleapis.com/drive/v3/files";
const UPLOAD = "https://www.googleapis.com/upload/drive/v3/files";
const FOLDER = "application/vnd.google-apps.folder";
/** Docs, Sheets, folders, shortcuts…: no content of their own to edit. */
const GOOGLE_TYPES = "application/vnd.google-apps.";
const FIELDS = "id,name,mimeType,md5Checksum";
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
      return { id: file.id, mimeType: file.mimeType, path: cloudPath(location) };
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
  };
};
