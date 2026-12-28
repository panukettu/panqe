import { initialContent } from "../shared/sketch-format";
import { createHash, createHmac } from "node:crypto";
import { cloudFolders, cloudPath, fileName } from "../shared/cloud";
import type { CloudFile, CloudLocation, DirEntry, Drive, R2Config } from "../shared/types";

const REGION = "auto";
const SERVICE = "s3";
const NEW_FILE_TYPE = "text/plain";

type Fetch = (input: string, init?: RequestInit) => Promise<Response>;

/** RFC 3986 URI encoding required by AWS SigV4. */
export const encodeRfc3986 = (value: string): string =>
  encodeURIComponent(value).replace(
    /[!'()*]/g,
    (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`,
  );

const encodeKey = (key: string): string => key.split("/").map(encodeRfc3986).join("/");

const sha256Hex = (data: string): string => createHash("sha256").update(data, "utf8").digest("hex");

const hmac = (key: string | Buffer, data: string): Buffer =>
  createHmac("sha256", key).update(data, "utf8").digest();

const codePointCompare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

const amzTimestamp = (now: Date): { amzDate: string; dateStamp: string } => {
  const iso = now.toISOString().replace(/[:-]|\.\d{3}/g, "");
  return { amzDate: iso, dateStamp: iso.slice(0, 8) };
};

/** Sign an S3/R2 request using AWS Signature Version 4. */
export const signS3Request = (
  config: Pick<R2Config, "accessKeyId" | "secretAccessKey">,
  method: string,
  url: URL,
  extraHeaders: Record<string, string> = {},
  body = "",
  now = new Date(),
): Headers => {
  const { amzDate, dateStamp } = amzTimestamp(now);
  const payloadHash = sha256Hex(body);
  const headerMap = new Map<string, string>();
  headerMap.set("host", url.host);
  headerMap.set("x-amz-content-sha256", payloadHash);
  headerMap.set("x-amz-date", amzDate);
  for (const [k, v] of Object.entries(extraHeaders)) {
    headerMap.set(k.toLowerCase(), v.trim().replace(/\s+/g, " "));
  }
  const sortedNames = [...headerMap.keys()].sort(codePointCompare);
  const canonicalHeaders = sortedNames.map((k) => `${k}:${headerMap.get(k)}\n`).join("");
  const signedHeaders = sortedNames.join(";");

  const canonicalQuery = Array.from(url.searchParams.entries())
    .map(([k, v]) => [encodeRfc3986(k), encodeRfc3986(v)] as const)
    .sort((a, b) => codePointCompare(a[0], b[0]) || codePointCompare(a[1], b[1]))
    .map(([k, v]) => `${k}=${v}`)
    .join("&");

  const canonicalRequest = [
    method,
    url.pathname,
    canonicalQuery,
    canonicalHeaders,
    signedHeaders,
    payloadHash,
  ].join("\n");

  const scope = `${dateStamp}/${REGION}/${SERVICE}/aws4_request`;
  const stringToSign = ["AWS4-HMAC-SHA256", amzDate, scope, sha256Hex(canonicalRequest)].join("\n");

  const kDate = hmac(`AWS4${config.secretAccessKey}`, dateStamp);
  const kRegion = hmac(kDate, REGION);
  const kService = hmac(kRegion, SERVICE);
  const kSigning = hmac(kService, "aws4_request");
  const signature = createHmac("sha256", kSigning).update(stringToSign, "utf8").digest("hex");

  const headers = new Headers();
  for (const [k, v] of headerMap) {
    if (k !== "host") headers.set(k, v);
  }
  headers.set(
    "authorization",
    `AWS4-HMAC-SHA256 Credential=${config.accessKeyId}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}`,
  );
  return headers;
};

const decodeXml = (value: string): string =>
  value
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex: string) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec: string) => String.fromCodePoint(parseInt(dec, 10)))
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&");

const tag = (xml: string, name: string): string | undefined => {
  const match = xml.match(new RegExp(`<${name}>([\\s\\S]*?)</${name}>`));
  return match?.[1] !== undefined ? decodeXml(match[1]) : undefined;
};

const describe = async (response: Response): Promise<string> => {
  const text = await response.text();
  const message = tag(text, "Message") ?? tag(text, "Code");
  return message || text.trim() || `HTTP ${response.status}`;
};

const stripEtag = (value: string | null): string =>
  (value ?? "").trim().replace(/^W\//, "").replace(/^"|"$/g, "");

const parseLastModified = (value: string | null): number | undefined => {
  if (!value) return undefined;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : undefined;
};

type ListResult = {
  items: { key: string; modifiedMs: number }[];
  /** Folder-like key prefixes when listing with a delimiter. */
  prefixes: string[];
  nextToken?: string;
};

const parseListXml = (xml: string): ListResult => {
  const items: { key: string; modifiedMs: number }[] = [];
  for (const match of xml.matchAll(/<Contents>([\s\S]*?)<\/Contents>/g)) {
    const block = match[1] ?? "";
    const key = tag(block, "Key");
    if (!key) continue;
    const modified = tag(block, "LastModified");
    items.push({ key, modifiedMs: modified ? Date.parse(modified) || 0 : 0 });
  }
  const prefixes: string[] = [];
  for (const match of xml.matchAll(/<CommonPrefixes>([\s\S]*?)<\/CommonPrefixes>/g)) {
    const prefix = tag(match[1] ?? "", "Prefix");
    if (prefix) prefixes.push(prefix);
  }
  const truncated = tag(xml, "IsTruncated") === "true";
  const nextToken = truncated ? tag(xml, "NextContinuationToken") : undefined;
  return { items, prefixes, nextToken };
};

/** Cloudflare R2 over S3-compatible REST (SigV4): the calls a cloud scratch file needs. */
export const createR2 = (
  config: R2Config,
  fetcher: Fetch = fetch,
  clock: () => Date = () => new Date(),
): Drive => {
  const base = (config.endpoint ?? `https://${config.accountId}.r2.cloudflarestorage.com`).replace(
    /\/+$/,
    "",
  );
  const bucketPath = `/${encodeRfc3986(config.bucket)}`;

  const objectUrl = (key: string) => new URL(`${base}${bucketPath}/${encodeKey(key)}`);

  const send = async (
    method: string,
    url: URL,
    extraHeaders: Record<string, string> = {},
    body = "",
  ): Promise<Response> => {
    const headers = signS3Request(config, method, url, extraHeaders, body, clock());
    return fetcher(url.toString(), {
      method,
      headers,
      ...(method === "PUT" ? { body } : {}),
    });
  };

  const checked = async (
    method: string,
    url: URL,
    extraHeaders: Record<string, string> = {},
    body = "",
  ): Promise<Response> => {
    const response = await send(method, url, extraHeaders, body);
    if (!response.ok) throw new Error(`Cloudflare R2: ${await describe(response)}`);
    return response;
  };

  return {
    open: async (location: CloudLocation): Promise<CloudFile> => {
      const key = [...cloudFolders(location.workingDirectory), location.defaultFilename].join("/");
      const url = objectUrl(key);
      const head = await send("HEAD", url);
      if (head.ok) {
        const lastModifiedMs = parseLastModified(head.headers.get("last-modified"));
        return {
          id: key,
          mimeType: head.headers.get("content-type") || NEW_FILE_TYPE,
          path: cloudPath(location),
          ...(lastModifiedMs !== undefined && { lastModifiedMs }),
        };
      }
      if (head.status !== 404) throw new Error(`Cloudflare R2: ${await describe(head)}`);
      // Create object only if another client didn't create it in the meantime.
      const content = initialContent(key);
      const put = await send(
        "PUT",
        url,
        { "content-type": NEW_FILE_TYPE, "if-none-match": "*" },
        content,
      );
      if (!put.ok && put.status !== 412) {
        throw new Error(`Cloudflare R2: ${await describe(put)}`);
      }
      return {
        id: key,
        mimeType: NEW_FILE_TYPE,
        path: cloudPath(location),
        lastModifiedMs: Date.now(),
      };
    },

    openWithContent: async (location: CloudLocation) => {
      const key = [...cloudFolders(location.workingDirectory), location.defaultFilename].join("/");
      const url = objectUrl(key);
      const res = await send("GET", url);
      if (res.ok) {
        const content = await res.text();
        const md5 =
          stripEtag(res.headers.get("etag")) ||
          createHash("md5").update(content, "utf8").digest("hex");
        const lastModifiedMs = parseLastModified(res.headers.get("last-modified"));
        return {
          file: {
            id: key,
            mimeType: res.headers.get("content-type") || NEW_FILE_TYPE,
            path: cloudPath(location),
            ...(lastModifiedMs !== undefined && { lastModifiedMs }),
          },
          md5,
          content,
        };
      }
      if (res.status !== 404) throw new Error(`Cloudflare R2: ${await describe(res)}`);
      const content = initialContent(key);
      const put = await send(
        "PUT",
        url,
        { "content-type": NEW_FILE_TYPE, "if-none-match": "*" },
        content,
      );
      if (!put.ok && put.status !== 412) {
        throw new Error(`Cloudflare R2: ${await describe(put)}`);
      }
      if (put.status === 412) {
        // Another client created the object concurrently; read it now.
        const retry = await checked("GET", url);
        const content = await retry.text();
        const md5 =
          stripEtag(retry.headers.get("etag")) ||
          createHash("md5").update(content, "utf8").digest("hex");
        const lastModifiedMs = parseLastModified(retry.headers.get("last-modified"));
        return {
          file: {
            id: key,
            mimeType: retry.headers.get("content-type") || NEW_FILE_TYPE,
            path: cloudPath(location),
            ...(lastModifiedMs !== undefined && { lastModifiedMs }),
          },
          md5,
          content,
        };
      }
      const md5 =
        stripEtag(put.headers.get("etag")) ||
        createHash("md5").update(content, "utf8").digest("hex");
      return {
        file: {
          id: key,
          mimeType: NEW_FILE_TYPE,
          path: cloudPath(location),
          lastModifiedMs: Date.now(),
        },
        md5,
        content,
      };
    },

    createFile: async ({ workingDirectory, defaultFilename: name }, content) => {
      const id = [...cloudFolders(workingDirectory), name].join("/");
      const url = objectUrl(id);
      const put = await send(
        "PUT",
        url,
        { "content-type": NEW_FILE_TYPE, "if-none-match": "*" },
        content,
      );
      if (put.status === 412) throw new Error(`"${name}" already exists in Cloudflare R2.`);
      if (!put.ok) throw new Error(`Cloudflare R2: ${await describe(put)}`);
      return {
        id,
        md5:
          stripEtag(put.headers.get("etag")) ||
          createHash("md5").update(content, "utf8").digest("hex"),
        remove: async () => {
          await checked("DELETE", url);
        },
      };
    },

    readMany: async (
      workingDirectory: string,
      relPaths: string[],
    ): Promise<Map<string, string>> => {
      const rootFolders = cloudFolders(workingDirectory);
      const rootPrefix = rootFolders.length ? `${rootFolders.join("/")}/` : "";
      const out = new Map<string, string>();
      await Promise.all(
        relPaths.map(async (rel) => {
          const key = `${rootPrefix}${cloudFolders(rel).join("/")}`;
          try {
            const res = await send("GET", objectUrl(key));
            if (res.ok) out.set(rel, await res.text());
          } catch {
            // Ignore unreadable individual file during batch fetch.
          }
        }),
      );
      return out;
    },

    list: async (workingDirectory: string): Promise<string[]> => {
      const folders = cloudFolders(workingDirectory);
      const prefix = folders.length ? `${folders.join("/")}/` : "";
      const all: { name: string; modifiedMs: number }[] = [];
      let token: string | undefined;
      do {
        const url = new URL(`${base}${bucketPath}`);
        url.searchParams.set("list-type", "2");
        url.searchParams.set("delimiter", "/");
        if (prefix) url.searchParams.set("prefix", prefix);
        if (token) url.searchParams.set("continuation-token", token);
        const xml = await (await checked("GET", url)).text();
        const page = parseListXml(xml);
        for (const item of page.items) {
          if (item.key === prefix || item.key.endsWith("/")) continue;
          const name =
            prefix && item.key.startsWith(prefix) ? item.key.slice(prefix.length) : item.key;
          if (!name || name.includes("/")) continue;
          all.push({ name, modifiedMs: item.modifiedMs });
        }
        token = page.nextToken;
      } while (token);
      all.sort((a, b) => b.modifiedMs - a.modifiedMs || a.name.localeCompare(b.name));
      return all.map((entry) => entry.name);
    },

    md5: async (id: string): Promise<string> => {
      const response = await send("HEAD", objectUrl(id));
      if (response.status === 404) {
        throw new Error(`${fileName(id)} was deleted from Cloudflare R2`);
      }
      if (!response.ok) throw new Error(`Cloudflare R2: ${await describe(response)}`);
      return stripEtag(response.headers.get("etag"));
    },

    download: async (id: string): Promise<string> => (await checked("GET", objectUrl(id))).text(),

    upload: async (id: string, content: string, mimeType: string): Promise<string> => {
      const response = await checked("PUT", objectUrl(id), { "content-type": mimeType }, content);
      return (
        stripEtag(response.headers.get("etag")) ||
        createHash("md5").update(content, "utf8").digest("hex")
      );
    },

    rename: async (file: CloudFile, newName: string): Promise<CloudFile> => {
      const slash = file.id.lastIndexOf("/");
      const newKey = slash === -1 ? newName : `${file.id.slice(0, slash + 1)}${newName}`;
      const pathSlash = file.path.lastIndexOf("/");
      const newPath = pathSlash === -1 ? newName : `${file.path.slice(0, pathSlash + 1)}${newName}`;
      if (newKey === file.id) return file;
      const head = await send("HEAD", objectUrl(newKey));
      if (head.ok) throw new Error(`"${newName}" already exists in Cloudflare R2.`);
      if (head.status !== 404) throw new Error(`Cloudflare R2: ${await describe(head)}`);
      const content = await (await checked("GET", objectUrl(file.id))).text();
      const put = await send(
        "PUT",
        objectUrl(newKey),
        { "content-type": file.mimeType, "if-none-match": "*" },
        content,
      );
      if (put.status === 412) throw new Error(`"${newName}" already exists in Cloudflare R2.`);
      if (!put.ok) throw new Error(`Cloudflare R2: ${await describe(put)}`);
      await checked("DELETE", objectUrl(file.id));
      return { id: newKey, mimeType: file.mimeType, path: newPath };
    },

    listTree: async (workingDirectory: string, subDir: string): Promise<string[]> => {
      const rootFolders = cloudFolders(workingDirectory);
      const rootPrefix = rootFolders.length ? `${rootFolders.join("/")}/` : "";
      const subFolders = cloudFolders(subDir);
      const prefix = `${rootPrefix}${subFolders.join("/")}/`;
      const all: string[] = [];
      let token: string | undefined;
      do {
        const url = new URL(`${base}${bucketPath}`);
        url.searchParams.set("list-type", "2");
        url.searchParams.set("prefix", prefix);
        if (token) url.searchParams.set("continuation-token", token);
        const xml = await (await checked("GET", url)).text();
        const page = parseListXml(xml);
        for (const item of page.items) {
          if (item.key.endsWith("/")) continue;
          const rel =
            rootPrefix && item.key.startsWith(rootPrefix)
              ? item.key.slice(rootPrefix.length)
              : item.key;
          if (rel) all.push(rel);
        }
        token = page.nextToken;
      } while (token);
      return all;
    },

    renamePrefix: async (
      workingDirectory: string,
      oldRelDir: string,
      newRelDir: string,
      primaryFileRename?: { oldName: string; newName: string },
    ): Promise<void> => {
      const rootFolders = cloudFolders(workingDirectory);
      const rootPrefix = rootFolders.length ? `${rootFolders.join("/")}/` : "";
      const oldPrefix = `${rootPrefix}${cloudFolders(oldRelDir).join("/")}/`;
      const newPrefix = `${rootPrefix}${cloudFolders(newRelDir).join("/")}/`;
      if (oldPrefix === newPrefix) return;

      const listKeys = async (prefix: string) => {
        const keys: string[] = [];
        let token: string | undefined;
        do {
          const url = new URL(`${base}${bucketPath}`);
          url.searchParams.set("list-type", "2");
          url.searchParams.set("prefix", prefix);
          if (token) url.searchParams.set("continuation-token", token);
          const xml = await (await checked("GET", url)).text();
          const page = parseListXml(xml);
          for (const item of page.items) {
            if (!item.key.endsWith("/")) keys.push(item.key);
          }
          token = page.nextToken;
        } while (token);
        return keys;
      };

      const existingTarget = await listKeys(newPrefix);
      if (existingTarget.length > 0) {
        throw new Error(`"${fileName(newRelDir)}" already exists in Cloudflare R2.`);
      }
      const sourceKeys = await listKeys(oldPrefix);
      // Copy all objects first (preserving content-type), then delete old keys only after all copies succeed.
      await Promise.all(
        sourceKeys.map(async (oldKey) => {
          let suffix = oldKey.slice(oldPrefix.length);
          if (primaryFileRename && suffix === primaryFileRename.oldName) {
            suffix = primaryFileRename.newName;
          }
          const newKey = `${newPrefix}${suffix}`;
          const res = await checked("GET", objectUrl(oldKey));
          const contentType = res.headers.get("content-type")?.trim() || NEW_FILE_TYPE;
          const content = await res.text();
          await checked("PUT", objectUrl(newKey), { "content-type": contentType }, content);
        }),
      );
      await Promise.all(sourceKeys.map((oldKey) => checked("DELETE", objectUrl(oldKey))));
    },

    listDir: async (workingDirectory: string, relDir: string): Promise<DirEntry[]> => {
      const folders = [...cloudFolders(workingDirectory), ...cloudFolders(relDir)];
      const prefix = folders.length ? `${folders.join("/")}/` : "";
      const dirs = new Set<string>();
      const files = new Set<string>();
      let token: string | undefined;
      do {
        const url = new URL(`${base}${bucketPath}`);
        url.searchParams.set("list-type", "2");
        url.searchParams.set("delimiter", "/");
        if (prefix) url.searchParams.set("prefix", prefix);
        if (token) url.searchParams.set("continuation-token", token);
        const page = parseListXml(await (await checked("GET", url)).text());
        for (const p of page.prefixes) {
          const name = p.slice(prefix.length).replace(/\/$/, "");
          if (name) dirs.add(name);
        }
        for (const item of page.items) {
          const name = item.key.slice(prefix.length);
          if (name && !name.includes("/")) files.add(name);
        }
        token = page.nextToken;
      } while (token);
      const sorted = (names: Set<string>) => [...names].sort((a, b) => a.localeCompare(b));
      return [
        ...sorted(dirs).map((name) => ({ name, dir: true })),
        ...sorted(files).map((name) => ({ name, dir: false })),
      ];
    },

    mkdir: async (workingDirectory: string, relDir: string): Promise<void> => {
      // R2 has no folders: an empty "<dir>/" object keeps an empty one listed.
      const key = [...cloudFolders(workingDirectory), ...cloudFolders(relDir)].join("/");
      await checked("PUT", objectUrl(`${key}/`));
    },

    deletePath: async (
      workingDirectory: string,
      relPath: string,
      recursive: boolean,
    ): Promise<void> => {
      const rootFolders = cloudFolders(workingDirectory);
      const rootPrefix = rootFolders.length ? `${rootFolders.join("/")}/` : "";
      const relKey = `${rootPrefix}${cloudFolders(relPath).join("/")}`;
      if (!recursive) {
        await checked("DELETE", objectUrl(relKey));
        return;
      }
      const prefix = `${relKey}/`;
      let token: string | undefined;
      do {
        const url = new URL(`${base}${bucketPath}`);
        url.searchParams.set("list-type", "2");
        url.searchParams.set("prefix", prefix);
        if (token) url.searchParams.set("continuation-token", token);
        const xml = await (await checked("GET", url)).text();
        const page = parseListXml(xml);
        for (const item of page.items) {
          await checked("DELETE", objectUrl(item.key));
        }
        token = page.nextToken;
      } while (token);
    },
  };
};
