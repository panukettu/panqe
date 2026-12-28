import { copyFile, mkdir, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { cloudLabel, cloudPath } from "../shared/cloud";
import { initialContent } from "../shared/sketch-format";
import {
  copiedPaths,
  copiedText,
  isMarkdown,
  templateListText,
  TEMPLATES_DIR,
} from "../shared/task-templates";
import {
  isValidTaskSegment,
  naturalCompare,
  sortScopedFiles,
  taskListMainRelPath,
  taskMainRelPath,
  TASKS_DIR,
} from "../shared/tasks";
import type { CloudLocation, DirEntry } from "../shared/types";
import type { createCloudFiles } from "./cloud";
import { listLocalDir, localRelativePath, serializePath } from "./store";

/** The workspace calls templates need, on disk or in the cloud. Paths are workspace-relative. */
export type TemplateStore = {
  path: (relativePath: string) => string;
  /** Files and folders directly inside a folder; empty when it's missing. */
  list: (relDir: string) => Promise<DirEntry[]>;
  /** Copy `files` into the new folder `to`, all or nothing. Throws when `to` exists. */
  copy: (
    from: string,
    to: string,
    files: ReadonlyMap<string, string>,
    edit: (file: string, text: string) => string,
  ) => Promise<void>;
  edit: (relPath: string, change: (text: string) => string) => Promise<void>;
  remove: (relDir: string) => Promise<void>;
};

const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

export const localTemplates = (workingDirectory: string, home: string): TemplateStore => {
  const full = (relPath: string) => localRelativePath(workingDirectory, home, relPath);
  return {
    path: full,
    list: async (relDir) => {
      try {
        // Leave out symlinks: a copy would read whatever they point to.
        const real = await readdir(full(relDir), { withFileTypes: true });
        const names = new Set(
          real.filter((e) => e.isFile() || e.isDirectory()).map((entry) => entry.name),
        );
        const entries = await listLocalDir(workingDirectory, home, relDir);
        return entries.filter((entry) => names.has(entry.name));
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
        throw error;
      }
    },
    copy: async (from, to, files, edit) => {
      const target = full(to);
      await mkdir(dirname(target), { recursive: true });
      try {
        // Not recursive, so an existing folder is an error instead of being merged into.
        await mkdir(target);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
        throw new Error(`"${basename(target)}" already exists.`);
      }
      try {
        for (const [file, renamed] of files) {
          const source = join(full(from), file);
          const copy = join(target, renamed);
          await mkdir(dirname(copy), { recursive: true });
          if (isMarkdown(file)) {
            const text = await readFile(source, "utf8");
            const edited = edit(file, text);
            // Create the edited note directly. copyFile would inherit a read-only source mode.
            if (edited !== text && !text.includes("\uFFFD")) {
              const mode = ((await stat(source)).mode & 0o777) | 0o200;
              await writeFile(copy, edited, { flag: "wx", mode });
              continue;
            }
          }
          // Preserve bytes and mode for scripts, images and non-UTF-8 notes.
          await copyFile(source, copy);
        }
      } catch (error) {
        await rm(target, { recursive: true, force: true });
        throw error;
      }
    },
    edit: (relPath, change) => {
      const path = full(relPath);
      return serializePath(path, async () => {
        const text = await readFile(path, "utf8").catch((error: NodeJS.ErrnoException) => {
          if (error.code !== "ENOENT") throw error;
          return "";
        });
        const content = change(text);
        if (content !== text) await writeFile(path, content);
      });
    },
    remove: (relDir) => rm(full(relDir), { recursive: true }),
  };
};

type CloudFiles = ReturnType<typeof createCloudFiles>;

export const cloudTemplates = (
  store: CloudFiles,
  { provider, workingDirectory }: CloudLocation,
  /** The location of a workspace-relative file. */
  locate: (relPath: string) => CloudLocation,
  serialize: <T>(key: string, task: () => Promise<T>) => Promise<T>,
): TemplateStore => {
  const label = cloudLabel(provider);
  const list = async (relDir: string) =>
    (await store.listDir(workingDirectory, relDir)).filter((entry) => !entry.name.startsWith("."));

  const writeNew = async (relPath: string, content: string, written: () => void) => {
    const { doc } = await store.open(locate(relPath));
    // Opening creates a missing file, so one with other content was there already.
    if (doc.content && doc.content !== initialContent(relPath))
      throw new Error(`${relPath} already exists in ${label}.`);
    written();
    if (doc.content === content) return;
    if (!(await store.save(doc.path, content, false)))
      throw new Error(`${relPath} changed in ${label} while copying.`);
  };

  return {
    path: (relPath) => cloudPath(locate(relPath)),
    list,
    copy: async (from, to, files, edit) => {
      const slash = to.lastIndexOf("/");
      const name = to.slice(slash + 1);
      const siblings = await list(to.slice(0, slash));
      if (siblings.some((entry) => entry.name.toLowerCase() === name.toLowerCase()))
        throw new Error(`"${name}" already exists in ${label}.`);

      const sources = [...files.keys()].map((file) => `${from}/${file}`);
      const texts = await store.readMany(workingDirectory, sources);
      const unread = sources.filter((path) => !texts.has(path));
      if (unread.length) throw new Error(`Couldn't read ${unread.join(", ")} from ${label}.`);
      // Cloud files are read as text, which would damage anything else.
      const binary = sources.filter((path) => /[\0\uFFFD]/.test(texts.get(path)!));
      if (binary.length)
        throw new Error(`Only text files can be copied in ${label}: ${binary.join(", ")}.`);

      const created: string[] = [];
      try {
        for (const [file, renamed] of files) {
          const target = `${to}/${renamed}`;
          await writeNew(target, edit(file, texts.get(`${from}/${file}`)!), () =>
            created.push(target),
          );
        }
      } catch (error) {
        try {
          for (const path of created) await store.deletePath(workingDirectory, path, false);
          const left = await store.listTree(workingDirectory, to);
          if (left.length) throw new Error(left.join(", "));
          await store.deletePath(workingDirectory, to, true);
        } catch {
          throw new Error(`${message(error)} Part of the copy is left in ${to}.`);
        }
        throw error;
      }
    },
    edit: (relPath, change) =>
      serialize(`${provider}:${workingDirectory}:${relPath}`, async () => {
        const { doc } = await store.open(locate(relPath));
        const content = change(doc.content);
        if (content !== doc.content && !(await store.save(doc.path, content, false)))
          throw new Error(`${relPath} changed in ${label}.`);
      }),
    remove: (relDir) => store.deletePath(workingDirectory, relDir, true),
  };
};

const segment = (name: string, label: string) => {
  const clean = name.trim();
  if (!isValidTaskSegment(clean))
    throw new Error(`${label} must be a plain name (no slashes or leading dot).`);
  return clean;
};

/** Every file under a folder, relative to it. Dot-files are skipped, as in the sidebar. */
const filesIn = async (store: TemplateStore, relDir: string, prefix = ""): Promise<string[]> => {
  const files: string[] = [];
  for (const { name, dir } of await store.list(relDir)) {
    if (dir) files.push(...(await filesIn(store, `${relDir}/${name}`, `${prefix}${name}/`)));
    else files.push(prefix + name);
  }
  return files;
};

type Folder = { dir: string; name: string };

const copyTask = async (store: TemplateStore, from: Folder, to: Folder, missing: string) => {
  const source = `${from.dir}/${from.name}`;
  const files = await filesIn(store, source);
  if (!files.length) throw new Error(missing);
  const targets = copiedPaths(files, from.name, to.name);
  await store.copy(source, `${to.dir}/${to.name}`, targets, (file, text) =>
    copiedText(file, text, from.name, to.name),
  );
  return [...targets.values()];
};

export const listTemplates = async (store: TemplateStore): Promise<string[]> =>
  (await store.list(TEMPLATES_DIR))
    .filter((entry) => entry.dir && isValidTaskSegment(entry.name))
    .map((entry) => entry.name)
    .sort(naturalCompare);

/** Copy `tasks/<list>/<task>/` to a new `task-templates/<template>/`. */
export const saveTemplate = async (
  store: TemplateStore,
  listName: string,
  taskName: string,
  templateName: string,
) => {
  const list = segment(listName, "Task list name");
  const task = segment(taskName, "Task name");
  const template = segment(templateName, "Template name");
  const files = await copyTask(
    store,
    { dir: `${TASKS_DIR}/${list}`, name: task },
    { dir: TEMPLATES_DIR, name: template },
    `Task "${task}" has no files to save.`,
  );
  return { files: files.length };
};

/** Copy first. Only the editor knows whether the list has a live buffer when this finishes. */
export const createFromTemplate = async (
  store: TemplateStore,
  templateName: string,
  listName: string,
  taskName: string,
) => {
  const template = segment(templateName, "Template name");
  const list = segment(listName, "Task list name");
  const task = segment(taskName, "Task name");
  const dir = `${TASKS_DIR}/${list}`;
  const files = await copyTask(
    store,
    { dir: TEMPLATES_DIR, name: template },
    { dir, name: task },
    `Template "${template}" is missing or empty.`,
  );
  // The task opens at its main note, or like in the sidebar at its first file.
  const shown = files.filter((file) => !file.includes("/")).map((file) => `${dir}/${task}/${file}`);
  const relativePath =
    sortScopedFiles(shown, taskMainRelPath(list, task))[0] ?? `${dir}/${task}/${files[0]}`;
  return { relativePath, listMainPath: store.path(taskListMainRelPath(list)) };
};

/** Only for a closed list. Keep the write in the workspace where the copy completed. */
export const updateTemplateList = async (
  store: TemplateStore,
  listName: string,
  taskName: string,
  listMainPath: string,
) => {
  const list = segment(listName, "Task list name");
  const task = segment(taskName, "Task name");
  const relPath = taskListMainRelPath(list);
  if (store.path(relPath) !== listMainPath) throw new Error("The workspace changed.");
  await store.edit(relPath, (text) => templateListText(text, list, task));
};

export const deleteTemplate = async (store: TemplateStore, templateName: string) => {
  const dir = `${TEMPLATES_DIR}/${segment(templateName, "Template name")}`;
  await store.remove(dir);
  return store.path(dir);
};
