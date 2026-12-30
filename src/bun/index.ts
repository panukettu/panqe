import { imageSvg, readPastedImage, pastedName } from "../shared/pasted-image";
import { languageForPath } from "../shared/languages";
import { rename, stat, writeFile, lstat } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";
import Electrobun, {
  ApplicationMenu,
  BrowserView,
  BrowserWindow,
  PATHS,
  Updater,
  Utils,
} from "electrobun/main";
import {
  CLOUD_ROOT,
  cloudChangedNotice,
  cloudFolders,
  cloudLabel,
  cloudPath,
  cloudProviderFromPath,
  fileName,
  isCloudPath,
  isValidFilename,
} from "../shared/cloud";
import { toMenuAccelerator } from "../shared/shortcut";
import { seedSnips, SNIPS_FILENAME, type SnipsState } from "../shared/snips";
import {
  addSubtaskInMarkdown,
  addTaskCheckboxInMarkdown,
  formatTaskListing,
  isValidRelativePath,
  isValidTaskSegment,
  moveLegacyTaskFolder,
  parseTaskSubtasks,
  parseTaskChecklist,
  parseTaskTree,
  removeTaskCheckboxInMarkdown,
  renameTaskCheckboxInMarkdown,
  taskFileRelPath,
  taskAtIndex,
  taskListMainRelPath,
  TASKS_DIR,
  taskMainRelPath,
  toggleSubtaskLineInMarkdown,
  toggleTaskCheckboxInMarkdown,
  type Subtask,
} from "../shared/tasks";
import type {
  AppIcon,
  AppRPC,
  CloudProvider,
  CloudState,
  Doc,
  Keybindings,
  KeybindingsState,
  MenuAction,
  Opened,
  Settings,
  SettingsState,
  TaskList,
  Workspace,
} from "../shared/types";
import type { CliProvider, CliRequest, CliResponse } from "../cli/panqe";
import { isHttp } from "../shared/http";
import { summarizeHttp, type HttpSummary } from "../shared/http-file";
import { executeHttp, sendHttp } from "./http";
import { checkCode } from "./checker";
import { cliPath, realPath, targetLabel, type CliTarget } from "./cli-path";
import { cliShim, cliSocketPath, installCliShim, startCliServer } from "./cli-server";
import { createLanguageServer, findTsServer } from "./lsp";
import { dialogs } from "./dialogs";
import { createCloseGuard } from "./close-guard";
import { createCloudFiles } from "./cloud";
import { formatWithBun } from "./format";
import { setFullFrameRate } from "./frame-rate";
import { createGoogleAuth, SignedOutError } from "./google-auth";
import { createDrive } from "./google-drive";
import { createHotkey } from "./hotkey";
import { cls, onMainThread, sel, send, withPool } from "./objc";
import { providersPath, readProviders } from "./providers";
import { createR2 } from "./r2";
import { createRunner } from "./runner";
import {
  ensureLocalSnipsFile,
  loadSnipsFromSources,
  localSnipsPath,
  readLocalSnipsText,
} from "./snips";
import {
  addLocalSubtask,
  applyKeybindingsText,
  applySettingsText,
  createLocalTaskFile,
  createLocalTaskList,
  createLocalTask,
  DEFAULT_KEYBINDINGS,
  deleteLocalTaskPath,
  expandHome,
  keybindingsPath,
  listLocalDir,
  listLocalFiles,
  listLocalTasks,
  localFileInfo,
  localRelativePath,
  makeLocalDir,
  openDoc,
  openKeybindingsFile,
  openSettingsFile,
  plainFilename,
  readLocalFiles,
  readKeybindings,
  readLocalTree,
  readSettings,
  removeLocalPath,
  renameLocalFile,
  renameLocalTaskList,
  renameLocalTask,
  scratchPath,
  settingsPath,
  toggleLocalTaskDone,
  toggleLocalSubtask,
  updateAppearanceSetting,
  writeLocalFiles,
} from "./store";
import { loadWindowFrame, saveWindowFrame } from "./window-state";
import {
  cloudTemplates,
  createFromTemplate,
  deleteTemplate,
  listTemplates,
  localTemplates,
  saveTemplate,
  updateTemplateList,
  type TemplateStore,
} from "./task-templates";
import { watchTasks } from "./task-watch";
import { createAppUpdater } from "./updater";

const home = Utils.paths.home;
const settingsFile = settingsPath(process.env, home, Utils.paths.userData);
const keybindingsFile = keybindingsPath(settingsFile);
const providersFile = providersPath(process.env, home, Utils.paths.userData);
const windowStateFile = join(Utils.paths.userData, "window-state.json");
/** What settings.json's "editor" section takes: the README's list. */
const EDITOR_OPTIONS_URL = "https://github.com/panukettu/panqe#editor-options";
/** How often the open cloud file is checked for changes made elsewhere. */
const CLOUD_POLL_MS = 60_000;
/** Window focus checks too, but not more often than this. */
const CLOUD_CHECK_MIN_MS = 10_000;
let state: SettingsState | undefined;
let keybindingsState: KeybindingsState | undefined;
let snipsState: SnipsState | undefined;
let snipsCloudLoaded = false;
let snipsRefreshSeq = 0;
let current: Pick<Doc, "path" | "kind"> | undefined;
const openedDocuments = new Map<string, Pick<Doc, "path" | "kind">>();
// Only the CLI can introduce an absolute local path. Keep simultaneous opens independent.
const pendingLocalOpens = new Set<{ localPath?: string }>();
/** Path of each workspace's file last opened in this session. */
const last: Partial<Record<Workspace, string>> = {};
/** Configured default file path last seen per workspace, to detect settings edits. */
const lastDefault: Partial<Record<Workspace, string>> = {};
let alwaysOnTop = false;
let allWorkspaces = false;

const loadState = async () => (state ??= await readSettings(settingsFile, home));
const loadKeybindings = async () => {
  keybindingsState ??= await readKeybindings(keybindingsFile);
  return keybindingsState;
};

const loadLocalSnipsOnly = async (settings: Settings): Promise<SnipsState> =>
  loadSnipsFromSources({
    readLocal: () => readLocalSnipsText(localSnipsPath(settings.local.workingDirectory, home)),
  });

const refreshSnips = async (broadcast = true, skipIfLocalOnly = false): Promise<SnipsState> => {
  const seq = ++snipsRefreshSeq;
  const { settings } = await loadState();
  await syncProviders();
  const cloudWorkingDir = settings.cloud?.workingDirectory ?? ".panqe";
  const gdriveStore = cloudStores.gdrive;
  const r2Store = cloudStores.r2;
  const gdriveConnected = gdriveStore ? await auth?.connected().catch(() => false) : false;

  if (skipIfLocalOnly && snipsState && !(gdriveStore && gdriveConnected) && !r2Store) {
    if (seq === snipsRefreshSeq) snipsCloudLoaded = true;
    return snipsState;
  }

  const next = await loadSnipsFromSources({
    readGdrive:
      gdriveStore && gdriveConnected
        ? async () =>
            (await gdriveStore.readMany(cloudWorkingDir, [SNIPS_FILENAME])).get(SNIPS_FILENAME)
        : undefined,
    readR2: r2Store
      ? async () => (await r2Store.readMany(cloudWorkingDir, [SNIPS_FILENAME])).get(SNIPS_FILENAME)
      : undefined,
    readLocal: () => readLocalSnipsText(localSnipsPath(settings.local.workingDirectory, home)),
  });

  if (seq === snipsRefreshSeq) {
    snipsState = next;
    snipsCloudLoaded = true;
    if (broadcast) rpc.send.snips(next);
  }
  return snipsState ?? next;
};

const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

let appliedIcon: AppIcon | undefined;

/** AppKit restores the bundle icon when passed nil. Only the running app changes. */
const applyAppIcon = (icon: AppIcon) => {
  if (process.platform !== "darwin" || icon === appliedIcon) return;
  try {
    withPool(() => {
      const app = send.id(cls("NSApplication"), sel("sharedApplication"));
      if (!app) throw new Error("NSApplication unavailable");
      let image = null;
      if (icon !== "primary") {
        const path = join(PATHS.VIEWS_FOLDER, "mainview/icons", `${icon}.svg`);
        const file = send.idWithId(
          cls("NSString"),
          sel("stringWithUTF8String:"),
          Buffer.from(`${path}\0`),
        );
        image = send.idWithId(
          send.id(cls("NSImage"), sel("alloc")),
          sel("initWithContentsOfFile:"),
          file,
        );
        if (!image) throw new Error(`could not load ${path}`);
        send.id(image, sel("autorelease"));
      }
      onMainThread(app, "setApplicationIconImage:", [{ id: image }]);
      appliedIcon = icon;
    });
  } catch (error) {
    console.error(`appIcon: ${message(error)}`);
  }
};

/** The fullFrameRate value last applied to the window's WKWebView. */
let frameRate: boolean | undefined;

/** Apply settings.fullFrameRate to the window's WKWebView when it changes. */
const applyFrameRate = (full: boolean) => {
  const webview = win.webview.ptr;
  if (full === frameRate || !webview) return;
  frameRate = full;
  try {
    if (setFullFrameRate(webview, full) === "unsupported") {
      console.error("fullFrameRate: this WebKit can't change its frame rate cap; left as is");
    }
  } catch (error) {
    console.error(`fullFrameRate: ${message(error)}`);
  }
};

/** Hide panqe (giving keyboard focus back to the previously active app). */
export const hideWindow = () => {
  withPool(() => {
    const app = send.id(cls("NSApplication"), sel("sharedApplication"));
    if (!app) return;
    onMainThread(app, "hide:", [{ id: null }]);
  });
  // Release temporary main-process buffers while idle in the background.
  Bun.gc(false);
};

/** Bring panqe to the front (unhiding/unminimizing if needed). */
const showWindow = () =>
  withPool(() => {
    const app = send.id(cls("NSApplication"), sel("sharedApplication"));
    if (!app) return;
    onMainThread(app, "unhide:", [{ id: null }]);
    if (win.isMinimized()) win.unminimize();
    win.show();
    win.activate();
    onMainThread(app, "activateIgnoringOtherApps:", [{ bool: true }]);
  });

/** window.toggle: show panqe from any app, or hide it when it is in front. */
export const toggleWindow = () =>
  withPool(() => {
    const app = send.id(cls("NSApplication"), sel("sharedApplication"));
    if (!app) return;
    const front =
      send.bool(app, sel("isActive")) &&
      !send.bool(app, sel("isHidden")) &&
      win.isVisible() &&
      !win.isMinimized();
    // hide: also gives the keyboard back to the app that was in front before.
    if (front) hideWindow();
    else showWindow();
  });

const hotkey = createHotkey(toggleWindow);
let toggleStatus: "pending" | "registered" | "off" | "failed" = "pending";
/** Whether window.toggle is registered (for the app check). */
export const toggleShortcutStatus = () => toggleStatus;

/** Register window.toggle when it changes; a failure is shown, not thrown. */
const applyToggleShortcut = (shortcut: string) => {
  try {
    hotkey.set(shortcut);
    toggleStatus = shortcut ? "registered" : "off";
  } catch (error) {
    toggleStatus = "failed";
    console.error(`toggleShortcut: ${message(error)}`);
    void Utils.showMessageBox({
      type: "warning",
      title: "the toggle shortcut isn't set",
      message: `panqe couldn't register ${shortcut} (window.toggle in keybindings.json).`,
      detail: message(error),
    });
  }
};

/** The open file's name, marked with ● while it has unsaved edits. */
const setTitle = (dirty = false) => {
  if (!current) return;
  const where = isCloudPath(current.path)
    ? ` — ${cloudLabel(cloudProviderFromPath(current.path))}`
    : "";
  win.setTitle(`${dirty ? "● " : ""}${fileName(current.path)}${where}`);
};

// Cloud providers: credentials are loaded at runtime from ~/.config/panqe/providers.json.
let providersMtime: number | null | undefined;
let providersSyncing: Promise<void> | undefined;
let providersError: string | undefined;
let gdriveKey: string | undefined;
let r2Key: string | undefined;
let auth: ReturnType<typeof createGoogleAuth> | undefined;
const cloudStores: Partial<Record<CloudProvider, ReturnType<typeof createCloudFiles>>> = {};
const cloudFilesFor = (provider?: CloudProvider) => (provider ? cloudStores[provider] : undefined);

const syncProviders = (): Promise<void> => {
  if (providersSyncing) return providersSyncing;
  providersSyncing = (async () => {
    let mtime: number | null = null;
    try {
      mtime = (await stat(providersFile)).mtimeMs;
    } catch {
      mtime = null;
    }
    if (mtime === providersMtime) return;
    const loaded = await readProviders(providersFile);
    providersError = loaded.error;
    const nextGdriveKey = loaded.providers.gdrive
      ? JSON.stringify(loaded.providers.gdrive)
      : undefined;
    if (nextGdriveKey !== gdriveKey) {
      gdriveKey = nextGdriveKey;
      auth = loaded.providers.gdrive ? createGoogleAuth(loaded.providers.gdrive) : undefined;
      if (auth) {
        cloudStores.gdrive = createCloudFiles(createDrive(auth.tokens), (c) =>
          rpc.send.cloudChanged(c),
        );
      } else {
        delete cloudStores.gdrive;
      }
    }
    const nextR2Key = loaded.providers.r2 ? JSON.stringify(loaded.providers.r2) : undefined;
    if (nextR2Key !== r2Key) {
      r2Key = nextR2Key;
      if (loaded.providers.r2) {
        cloudStores.r2 = createCloudFiles(createR2(loaded.providers.r2), (c) =>
          rpc.send.cloudChanged(c),
        );
      } else {
        delete cloudStores.r2;
      }
    }
    providersMtime = mtime;
  })().finally(() => {
    providersSyncing = undefined;
  });
  return providersSyncing;
};

const missingProviderMessage = (provider: CloudProvider) =>
  providersError ??
  `No ${cloudLabel(provider)} credentials found: add "${provider}" to ${providersFile}.`;
/** Scripts see the saved files of the workspace their document is in. */
const scriptTarget = (docPath: string): CliTarget => {
  const provider = cloudProviderFromPath(docPath);
  return provider ? { kind: "cloud", provider } : { kind: "local" };
};
const runner = createRunner(
  {
    output: (chunk) => rpc.send.runOutput(chunk),
    exit: (exit) => rpc.send.runExit(exit),
    block: (result) => rpc.send.blockResult(result),
  },
  process.execPath,
  {
    read: async (docPath, rel) => {
      const { settings } = await loadState();
      const target = scriptTarget(docPath);
      if (!isValidRelativePath(rel)) throw new Error(`Invalid workspace path: ${rel}`);
      if (target.kind === "local") {
        const path = localRelativePath(settings.local.workingDirectory, home, rel);
        if (!(await localFileInfo(path))) throw new Error(`${rel} doesn't exist.`);
        return Bun.file(path).text();
      }
      // Not store.open: that creates missing files and rebases an open document's sync state.
      const { location, store } = await getCloudStoreForTask(settings, target.provider);
      const files = await withCloud(() => store.readMany(location.workingDirectory, [rel]));
      const content = files.get(rel);
      if (content === undefined) throw new Error(`${rel} doesn't exist or couldn't be read.`);
      return content;
    },
    list: async (docPath, rel) => {
      const { settings } = await loadState();
      const target = scriptTarget(docPath);
      if (rel && !isValidRelativePath(rel)) throw new Error(`Invalid workspace path: ${rel}`);
      // Cloud listings of a missing folder are just empty.
      if (target.kind === "cloud" && rel && !(await entryIn(settings, target, rel))?.dir) {
        throw new Error(`${rel} isn't a folder.`);
      }
      return listIn(settings, target, rel);
    },
    tasks: async (docPath) => {
      const { settings } = await loadState();
      const target = scriptTarget(docPath);
      if (target.kind === "cloud") await getCloudStoreForTask(settings, target.provider);
      return listTasksIn(settings, target.kind, target.provider);
    },
    http: executeHttp,
  },
);
// A run outlives nothing: quitting stops it.
process.on("exit", () => runner.stop());

/** PANQE_LSP_LOG=1 prints language server traffic (debugging). */
const logLsp = process.env["PANQE_LSP_LOG"] === "1";
/** Long enough that switching between apps doesn't reload the project. The app check waits less. */
const LANGUAGE_SERVER_HIDDEN_MS = Number(process.env["PANQE_LSP_HIDDEN_MS"] ?? 3 * 60_000);
const languageServer = createLanguageServer({
  hiddenMs: LANGUAGE_SERVER_HIDDEN_MS,
  binary: () => findTsServer(process.execPath, process.cwd()),
  onMessage: (text) => {
    if (logLsp) console.log(`lsp <- ${text.slice(0, 300)}`);
    rpc.send.lspMessage({ message: text });
  },
  onExit: (reason) => {
    console.error(reason);
    if (webviewReady) rpc.send.lspExit({ reason });
  },
});
process.on("exit", () => languageServer.stop());

/** The local workspace's tasks/, watched for changes from other programs. */
let taskWatch: { root: string; stop: () => void } | undefined;
const applyTaskWatch = (settings: Settings) => {
  const root = resolve(expandHome(settings.local.workingDirectory, home));
  if (taskWatch?.root === root) return;
  taskWatch?.stop();
  taskWatch = { root, ...watchTasks(root, (relPaths) => void sendTaskChanges(root, relPaths)) };
};
process.on("exit", () => taskWatch?.stop());

/** Tell the window about changed task files: their new text, or that they're gone. */
const sendTaskChanges = async (root: string, relPaths: string[]) => {
  if (!webviewReady) return;
  const removed: string[] = [];
  const updated: { path: string; content: string }[] = [];
  for (const rel of relPaths) {
    const full = join(root, rel);
    const info = await stat(full).catch(() => undefined);
    if (!info) {
      removed.push(full);
      purgePathPrefix(full, "local");
    } else if (info.isFile() && /\.mdx?$/i.test(rel)) {
      const content = await Bun.file(full)
        .text()
        .catch(() => undefined);
      if (content !== undefined) updated.push({ path: full, content });
    }
  }
  rpc.send.workspaceChanged({ kind: "local", root, removed, updated });
};
/**
 * settings.editor.languageServer; off, the server is stopped and the webview's traffic dropped.
 * A server started with the other settings.editor.autoImports stops too: the webview
 * gets these settings after this, and makes a new client for the shown file.
 */
let languageServerOn = true;
let autoImports: boolean | undefined;
const applyLanguageServer = ({ editor }: Settings) => {
  languageServerOn = editor.languageServer;
  if (!languageServerOn || (autoImports ?? editor.autoImports) !== editor.autoImports)
    languageServer.stop();
  autoImports = editor.autoImports;
};

/** The browser sign-in in progress; a second click on the cloud starts over. */
let signingIn: AbortController | undefined;

const cloudState = async (
  error?: string,
  overrideProvider?: CloudProvider,
): Promise<CloudState> => {
  const { settings } = await loadState();
  const provider = overrideProvider ?? settings.cloud?.provider;
  if (!provider) return { status: "off" };
  await syncProviders();
  const status =
    provider === "r2"
      ? cloudStores.r2
        ? "connected"
        : "disconnected"
      : signingIn
        ? "connecting"
        : (await auth?.connected().catch(() => false))
          ? "connected"
          : "disconnected";
  const detail = error ?? providersError;
  return detail ? { status, provider, error: detail } : { status, provider };
};

const sendCloud = async (error?: string, overrideProvider?: CloudProvider) =>
  rpc.send.cloud(await cloudState(error, overrideProvider));

/** A cloud call; a lost sign-in also turns the cloud button back to disconnected. */
const SIGNED_OUT = "Google Drive sign-in expired";

const withCloud = async <T>(task: () => Promise<T>): Promise<T> => {
  try {
    return await task();
  } catch (error) {
    if (!(error instanceof SignedOutError)) throw error;
    const lost = `${SIGNED_OUT} or was revoked (${error.message}): click the cloud to sign in again.`;
    await sendCloud(lost, "gdrive");
    throw new Error(lost);
  }
};

const connectCloud = async (requestedProvider?: CloudProvider) => {
  const { settings } = await loadState();
  const provider = requestedProvider ?? settings.cloud?.provider;
  if (!provider) return;
  await syncProviders();
  if (provider === "r2") {
    await sendCloud(cloudStores.r2 ? undefined : missingProviderMessage("r2"), "r2");
    if (cloudStores.r2) void refreshSnips(true);
    return;
  }
  signingIn?.abort();
  const attempt = new AbortController();
  signingIn = attempt;
  await sendCloud(undefined, "gdrive");
  let error: string | undefined;
  try {
    if (!auth) throw new Error(missingProviderMessage("gdrive"));
    await auth.signIn((url) => Utils.openExternal(url), attempt.signal);
    win.activate();
  } catch (failure) {
    error = `Google Drive sign-in failed: ${message(failure)}`;
  }
  // A newer click took over: it reports the outcome.
  if (signingIn !== attempt) return;
  signingIn = undefined;
  await sendCloud(error, "gdrive");
  if (!error) void refreshSnips(true);
};

let lastCheck = 0;
const checkCloud = async () => {
  const doc = current;
  if (!doc || !isCloudPath(doc.path) || Date.now() - lastCheck < CLOUD_CHECK_MIN_MS) return;
  await syncProviders();
  const store = cloudFilesFor(cloudProviderFromPath(doc.path));
  if (!store) return;
  lastCheck = Date.now();
  try {
    await withCloud(() => store.check(doc.path));
  } catch (error) {
    // Offline and the like: try again next time.
    console.error(`cloud check: ${message(error)}`);
  }
};

/** Apply settings.alwaysOnTop and settings.allWorkspaces when they change. */
const applyWindowOptions = (settings: Settings) => {
  const nextTop = !!settings.alwaysOnTop;
  if (nextTop !== alwaysOnTop) {
    alwaysOnTop = nextTop;
    win.setAlwaysOnTop(alwaysOnTop);
  }
  const nextSpaces = !!settings.allWorkspaces;
  if (nextSpaces !== allWorkspaces) {
    allWorkspaces = nextSpaces;
    win.setVisibleOnAllWorkspaces(allWorkspaces);
  }
};

const resolveCloudLocation = (settings: Settings, providerOverride?: CloudProvider) => {
  if (settings.cloud) {
    return providerOverride ? { ...settings.cloud, provider: providerOverride } : settings.cloud;
  }
  if (!providerOverride) return undefined;
  return {
    provider: providerOverride,
    workingDirectory: ".panqe",
    defaultFilename: settings.local.defaultFilename,
  };
};

const cloudWorkspaceRoot = (provider: CloudProvider, workingDirectory: string) =>
  [CLOUD_ROOT, provider, ...cloudFolders(workingDirectory)].join("/");

const cloudLocationForRelPath = (
  base: { provider: CloudProvider; workingDirectory: string; defaultFilename: string },
  relPath: string,
) => {
  if (!isValidRelativePath(relPath)) throw new Error(`Invalid workspace path: ${relPath}`);
  const parts = relPath.split("/");
  const name = parts.pop()!;
  const dir = [...cloudFolders(base.workingDirectory), ...parts].join("/");
  return { provider: base.provider, workingDirectory: dir, defaultFilename: name };
};

const openCloud = async (
  now: SettingsState,
  kb: KeybindingsState,
  keep: boolean,
  filename?: string,
  providerOverride?: CloudProvider,
  relativePath?: string,
): Promise<Opened> => {
  const effectiveProvider =
    providerOverride ??
    ((filename || relativePath) && last.cloud ? cloudProviderFromPath(last.cloud) : undefined);
  const location = resolveCloudLocation(now.settings, effectiveProvider);
  if (!location) throw new Error("Cloud storage isn't set up: add cloud to settings.json.");
  await syncProviders();
  const store = cloudFilesFor(location.provider);
  if (!store) throw new Error(missingProviderMessage(location.provider));
  if (location.provider === "gdrive" && !(await auth?.connected().catch(() => false))) {
    throw new Error("Google Drive isn't signed in yet: sign in first.");
  }
  const configured = cloudPath(location);
  const configuredChanged = lastDefault.cloud !== undefined && lastDefault.cloud !== configured;
  const targetLocation = relativePath
    ? cloudLocationForRelPath(location, relativePath)
    : filename
      ? { ...location, defaultFilename: plainFilename(filename, "filename") }
      : location;
  const targetPath = cloudPath(targetLocation);
  const lastProvider = last.cloud ? cloudProviderFromPath(last.cloud) : undefined;
  const sameProvider = !providerOverride || lastProvider === location.provider;
  const rootPrefix = `${cloudWorkspaceRoot(location.provider, location.workingDirectory)}/`;
  const sameDir = sameProvider && last.cloud !== undefined && last.cloud.startsWith(rootPrefix);
  let keepPath: string | undefined;
  let noticePath: string | undefined;
  if (filename || relativePath) {
    keepPath = keep ? targetPath : undefined;
  } else if (!configuredChanged && last.cloud && sameDir) {
    keepPath = last.cloud;
  } else if (keep && last.cloud && sameProvider) {
    keepPath = last.cloud;
    noticePath = configured;
  }
  const activeProvider =
    (keepPath ? cloudProviderFromPath(keepPath) : undefined) ?? location.provider;
  const activeStore = cloudFilesFor(activeProvider) ?? store;
  const activeRoot = cloudWorkspaceRoot(activeProvider, location.workingDirectory);
  const openLocation =
    keepPath && !filename && !relativePath
      ? keepPath.startsWith(`${activeRoot}/`)
        ? cloudLocationForRelPath(
            { ...location, provider: activeProvider },
            keepPath.slice(activeRoot.length + 1),
          )
        : { ...location, provider: activeProvider, defaultFilename: fileName(keepPath) }
      : targetLocation;
  const { doc, changed, md5 } = await withCloud(() => activeStore.open(openLocation, keepPath));
  lastDefault.cloud = configured;
  const notice =
    noticePath && doc.path !== noticePath
      ? `${fileName(doc.path)} has unsaved edits: save it (⌘S), then switch again to open ${fileName(noticePath)}.`
      : changed
        ? cloudChangedNotice(doc.path)
        : undefined;
  const cloudChange = changed ? { path: doc.path, md5, content: doc.content } : undefined;
  return {
    ...now,
    doc,
    workspaceRoot: activeRoot,
    cloud: await cloudState(undefined, activeProvider),
    keybindings: kb.keybindings,
    ...(kb.error && { keybindingsError: kb.error }),
    notice,
    ...(cloudChange && { cloudChange }),
  };
};

const cloudMutQueues = new Map<string, Promise<unknown>>();
/** Serialize compound cloud read-modify-write operations per file so rapid clicks never lose updates. */
const serializeCloudEdit = <T>(key: string, task: () => Promise<T>): Promise<T> => {
  const prev = cloudMutQueues.get(key) ?? Promise.resolve();
  const next = prev.then(task, task);
  const settled = next.then(
    () => {
      if (cloudMutQueues.get(key) === settled) cloudMutQueues.delete(key);
    },
    () => {
      if (cloudMutQueues.get(key) === settled) cloudMutQueues.delete(key);
    },
  );
  cloudMutQueues.set(key, settled);
  return next;
};

const getCloudStoreForTask = async (settings: Settings, provider?: CloudProvider) => {
  const activeProvider =
    provider ??
    (last.cloud ? cloudProviderFromPath(last.cloud) : undefined) ??
    settings.cloud?.provider;
  const location = resolveCloudLocation(settings, activeProvider);
  if (!location) throw new Error("Cloud storage isn't set up: add cloud to settings.json.");
  await syncProviders();
  const store = cloudFilesFor(location.provider);
  if (!store) throw new Error(missingProviderMessage(location.provider));
  return { location, store };
};

function imageFolder(path: string) {
  const doc = openedDocuments.get(path);
  if (
    !doc ||
    (doc.kind !== "local" && doc.kind !== "cloud") ||
    languageForPath(path) !== "markdown"
  )
    throw new Error("Open a Markdown file to access pasted images.");
  if (doc.kind === "local") return { directory: dirname(path) };
  const provider = cloudProviderFromPath(path);
  const store = cloudFilesFor(provider);
  if (!provider || !store) throw new Error("Cloud storage unavailable.");
  return { directory: path.split("/").slice(3, -1).join("/"), store, provider };
}

const purgePathPrefix = (prefix: string, kind: Workspace) => {
  for (const p of openedDocuments.keys()) {
    if (p === prefix || p.startsWith(`${prefix}/`)) openedDocuments.delete(p);
  }
  if (last[kind] && (last[kind] === prefix || last[kind]!.startsWith(`${prefix}/`))) {
    delete last[kind];
  }
  if (current && (current.path === prefix || current.path.startsWith(`${prefix}/`))) {
    current = undefined;
  }
};

/** Read, write, and delete whole workspace-relative folders (task lists) in a local or cloud workspace. */
const taskTreeStore = async (settings: Settings, kind: Workspace, provider?: CloudProvider) => {
  if (kind === "local") {
    const dir = settings.local.workingDirectory;
    return {
      where: "local",
      root: dir,
      has: async (relDir: string) =>
        (await stat(localRelativePath(dir, home, relDir)).catch(() => undefined))?.isDirectory() ??
        false,
      rename: async (oldRelDir: string, newRelDir: string) => {
        await rename(
          localRelativePath(dir, home, oldRelDir),
          localRelativePath(dir, home, newRelDir),
        );
        purgePathPrefix(localRelativePath(dir, home, oldRelDir), "local");
      },
      read: (relDir: string) => readLocalTree(dir, home, relDir),
      write: (files: ReadonlyMap<string, string>) => writeLocalFiles(dir, home, files),
      remove: async (relDir: string) => {
        await deleteLocalTaskPath(dir, home, relDir, true);
        purgePathPrefix(localRelativePath(dir, home, relDir), "local");
      },
    };
  }
  const { location, store } = await getCloudStoreForTask(settings, provider);
  const where = location.provider;
  const list = (relDir: string) =>
    withCloud(() => store.listTree(location.workingDirectory, relDir));
  return {
    where,
    root: cloudWorkspaceRoot(location.provider, location.workingDirectory),
    has: async (relDir: string) => (await list(relDir)).length > 0,
    rename: async (oldRelDir: string, newRelDir: string) => {
      await withCloud(() => store.renamePrefix(location.workingDirectory, oldRelDir, newRelDir));
      purgePathPrefix(
        `${cloudWorkspaceRoot(location.provider, location.workingDirectory)}/${oldRelDir}`,
        "cloud",
      );
    },
    read: async (relDir: string) => {
      const relPaths = await list(relDir);
      const files = await withCloud(() => store.readMany(location.workingDirectory, relPaths));
      const missing = relPaths.filter((rel) => !files.has(rel));
      if (missing.length > 0) {
        throw new Error(`Couldn't read ${missing.join(", ")} from ${cloudLabel(where)}.`);
      }
      return files;
    },
    write: async (files: ReadonlyMap<string, string>) => {
      for (const [relPath, content] of files) {
        const opened = await withCloud(() =>
          store.open(cloudLocationForRelPath(location, relPath)),
        );
        if (opened.doc.content === content) continue;
        const saved = await withCloud(() => store.save(opened.doc.path, content, true));
        if (!saved) throw new Error(`${relPath} changed in ${cloudLabel(where)} while moving.`);
      }
    },
    remove: async (relDir: string) => {
      await withCloud(() => store.deletePath(location.workingDirectory, relDir, true));
      purgePathPrefix(
        `${cloudWorkspaceRoot(location.provider, location.workingDirectory)}/${relDir}`,
        "cloud",
      );
    },
  };
};

/** Run a template action in a workspace, one at a time so two copies can't claim one name. */
const withTemplates = async <T>(
  kind: Workspace,
  provider: CloudProvider | undefined,
  action: (store: TemplateStore) => Promise<T>,
): Promise<T> => {
  const { settings } = await loadState();
  await moveTaskFolderOnce(settings, kind, provider);
  if (kind === "local") return action(localTemplates(settings.local.workingDirectory, home));
  const { location, store } = await getCloudStoreForTask(settings, provider);
  const templates = cloudTemplates(
    store,
    location,
    (relPath) => cloudLocationForRelPath(location, relPath),
    serializeCloudEdit,
  );
  return serializeCloudEdit(`${location.provider}:templates`, () =>
    withCloud(() => action(templates)),
  );
};

const taskFolderMoves = new Map<string, Promise<void>>();

/** Once per workspace and run: move a pre-0.9 `todos/` folder to `tasks/`. */
const moveTaskFolderOnce = async (
  settings: Settings,
  kind: Workspace,
  provider?: CloudProvider,
) => {
  let tree: Awaited<ReturnType<typeof taskTreeStore>>;
  try {
    tree = await taskTreeStore(settings, kind, provider);
  } catch {
    return;
  }
  const key = `${tree.where}:${tree.root}`;
  let move = taskFolderMoves.get(key);
  if (!move) {
    move = moveLegacyTaskFolder(tree).then(
      () => undefined,
      (error) => {
        console.error(`moveTaskFolder ${tree.where}: ${message(error)}`);
        // Try again after signing in; other failures (e.g. both folders exist) stay put.
        if (message(error).startsWith(SIGNED_OUT)) taskFolderMoves.delete(key);
      },
    );
    taskFolderMoves.set(key, move);
  }
  await move;
};

/** The active cloud workspace, or undefined when none is configured or signed in. */
const cloudWorkspace = async (settings: Settings, provider?: CloudProvider) => {
  const activeProvider =
    provider ??
    (last.cloud ? cloudProviderFromPath(last.cloud) : undefined) ??
    settings.cloud?.provider;
  const location = resolveCloudLocation(settings, activeProvider);
  if (!location) return undefined;
  await syncProviders();
  const store = cloudFilesFor(location.provider);
  return store && { location, store };
};

/** Every task list in a workspace, with tasks' done states and sub-tasks. */
const listTasksIn = async (
  settings: Settings,
  kind: Workspace,
  provider?: CloudProvider,
): Promise<TaskList[]> => {
  if (kind === "cloud") {
    const cloud = await cloudWorkspace(settings, provider);
    if (!cloud) return [];
    const { location, store } = cloud;
    await moveTaskFolderOnce(settings, kind, location.provider);
    const relPaths = await withCloud(() => store.listTree(location.workingDirectory, TASKS_DIR));
    const prelim = parseTaskTree(relPaths);
    const doneByList = new Map<string, Map<string, boolean>>();
    const subtasksByTask = new Map<string, Subtask[]>();
    const mainRels = prelim
      .map((list) => ({ name: list.name, rel: taskListMainRelPath(list.name) }))
      .filter((entry) => prelim.find((l) => l.name === entry.name)?.files.includes(entry.rel));
    const taskMainRels = prelim.flatMap((list) =>
      list.tasks
        .filter((task) => /\.mdx?$/i.test(task.mainFile) && task.files.includes(task.mainFile))
        .map((task) => task.mainFile),
    );
    const allToRead = [...new Set([...mainRels.map((e) => e.rel), ...taskMainRels])];
    if (allToRead.length > 0) {
      const batch = await withCloud(() => store.readMany(location.workingDirectory, allToRead));
      for (const entry of mainRels) {
        const content = batch.get(entry.rel);
        if (content !== undefined) {
          doneByList.set(entry.name, parseTaskChecklist(content));
        }
      }
      for (const rel of taskMainRels) {
        const content = batch.get(rel);
        if (content !== undefined) {
          subtasksByTask.set(rel, parseTaskSubtasks(content));
        }
      }
    }
    return parseTaskTree(relPaths, [], [], doneByList, subtasksByTask);
  }
  await moveTaskFolderOnce(settings, kind);
  return listLocalTasks(settings.local.workingDirectory, home);
};

/**
 * Delete a task list, task, or file (`cleanRel`, validated under tasks/). A
 * deleted task also leaves its list's `<list>.md` checkbox; that file's new
 * path and content come back so open editors can follow.
 */
const removeTaskPathIn = async (
  settings: Settings,
  kind: Workspace,
  provider: CloudProvider | undefined,
  cleanRel: string,
  recursive: boolean,
): Promise<{ deleted: true; listMainPath?: string; listMainContent?: string }> => {
  if (kind === "cloud") {
    const { location, store } = await getCloudStoreForTask(settings, provider);
    await withCloud(() => store.deletePath(location.workingDirectory, cleanRel, recursive));
    let listMainPath: string | undefined;
    let listMainContent: string | undefined;
    const parts = cleanRel.split("/");
    if (recursive && parts.length === 3 && parts[0] === TASKS_DIR) {
      try {
        const listMainOpened = await withCloud(() =>
          store.open(cloudLocationForRelPath(location, taskListMainRelPath(parts[1]!))),
        );
        const updatedListMd = removeTaskCheckboxInMarkdown(listMainOpened.doc.content, parts[2]!);
        if (updatedListMd !== listMainOpened.doc.content) {
          await withCloud(() => store.save(listMainOpened.doc.path, updatedListMd, true));
        }
        listMainPath = listMainOpened.doc.path;
        listMainContent = updatedListMd;
      } catch {
        // Ignore if list markdown doesn't exist.
      }
    }
    const root = cloudWorkspaceRoot(location.provider, location.workingDirectory);
    purgePathPrefix(`${root}/${cleanRel}`, "cloud");
    return {
      deleted: true,
      ...(listMainPath && { listMainPath }),
      ...(listMainContent !== undefined && { listMainContent }),
    };
  }
  const target = localRelativePath(settings.local.workingDirectory, home, cleanRel);
  await deleteLocalTaskPath(settings.local.workingDirectory, home, cleanRel, recursive);
  purgePathPrefix(target, "local");
  let listMainPath: string | undefined;
  let listMainContent: string | undefined;
  const parts = cleanRel.split("/");
  if (recursive && parts.length === 3 && parts[0] === TASKS_DIR) {
    listMainPath = localRelativePath(
      settings.local.workingDirectory,
      home,
      taskListMainRelPath(parts[1]!),
    );
    listMainContent = await Bun.file(listMainPath)
      .text()
      .catch(() => undefined);
  }
  return {
    deleted: true,
    ...(listMainPath && { listMainPath }),
    ...(listMainContent !== undefined && { listMainContent }),
  };
};

let webviewReady = false;
let markWebviewReady: () => void = () => {};
/** Resolves once the page asked for its first file: the window can take commands. */
const webviewReadyNow = new Promise<void>((done) => {
  markWebviewReady = done;
});
/** The workspace the window last opened a file in: `panqe` commands act on it. */
let activeWorkspace: { kind: Workspace; provider?: CloudProvider } = { kind: "local" };
let inFlightSaves = 0;
let activeClosePrompts = 0;
let lastCloseActivity = 0;
const touchCloseActivity = () => {
  lastCloseActivity = Date.now();
};

const rpc = BrowserView.defineRPC<AppRPC>({
  maxRequestTime: 10_000,
  handlers: {
    requests: {
      confirmClose: async ({ paths }) => {
        activeClosePrompts += 1;
        touchCloseActivity();
        try {
          // If quitting while hidden (e.g. from Dock), bring the window forward so the prompt is visible.
          showWindow();
          return await dialogs.confirmClose(paths);
        } finally {
          activeClosePrompts = Math.max(0, activeClosePrompts - 1);
          touchCloseActivity();
        }
      },
      confirmHide: async ({ paths }) => {
        activeClosePrompts += 1;
        touchCloseActivity();
        try {
          return await dialogs.confirmHide(paths);
        } finally {
          activeClosePrompts = Math.max(0, activeClosePrompts - 1);
          touchCloseActivity();
        }
      },
      listFiles: async ({ kind, provider }) => {
        const now = await loadState();
        if (kind === "cloud") {
          const cloud = await cloudWorkspace(now.settings, provider);
          if (!cloud) return { files: [] };
          const { location, store } = cloud;
          return { files: await withCloud(() => store.list(location.workingDirectory)) };
        }
        return { files: await listLocalFiles(now.settings.local.workingDirectory, home) };
      },
      listHttpRequests: async ({ kind, provider, files }) => {
        const { settings } = await loadState();
        const names = files.filter((name) => isHttp(name) && isValidFilename(name));
        let sources: Map<string, string>;
        if (kind === "cloud") {
          const cloud = names.length ? await cloudWorkspace(settings, provider) : undefined;
          if (!cloud) return { requests: {} };
          const { location, store } = cloud;
          sources = await withCloud(() => store.readMany(location.workingDirectory, names));
        } else {
          sources = await readLocalFiles(settings.local.workingDirectory, home, names);
        }
        const requests: Record<string, HttpSummary[]> = {};
        for (const [name, source] of sources) {
          requests[name] = summarizeHttp(source) ?? [];
        }
        return { requests };
      },
      listTasks: async ({ kind, provider }) => ({
        lists: await listTasksIn((await loadState()).settings, kind, provider),
      }),
      createTaskList: async ({ kind, provider, name }) => {
        const clean = name.trim();
        if (!isValidTaskSegment(clean)) {
          throw new Error("Task list name must be a plain name (no slashes or leading dot).");
        }
        const now = await loadState();
        await moveTaskFolderOnce(now.settings, kind, provider);
        if (kind === "cloud") {
          const { location, store } = await getCloudStoreForTask(now.settings, provider);
          const existing = parseTaskTree(
            await withCloud(() => store.listTree(location.workingDirectory, TASKS_DIR)),
          );
          if (existing.some((l) => l.name.toLowerCase() === clean.toLowerCase())) {
            throw new Error(`Task list "${clean}" already exists.`);
          }
          const relativePath = taskListMainRelPath(clean);
          const opened = await withCloud(() =>
            store.open(cloudLocationForRelPath(location, relativePath)),
          );
          if (!opened.doc.content) {
            await withCloud(() => store.save(opened.doc.path, `# ${clean}\n`, true));
          }
          return { relativePath };
        }
        return {
          relativePath: await createLocalTaskList(now.settings.local.workingDirectory, home, clean),
        };
      },
      createTask: async ({ kind, provider, listName, taskName }) => {
        const cleanList = listName.trim();
        const cleanTask = taskName.trim();
        if (!isValidTaskSegment(cleanList) || !isValidTaskSegment(cleanTask)) {
          throw new Error("Task names must be plain names (no slashes or leading dot).");
        }
        const now = await loadState();
        if (kind === "cloud") {
          const { location, store } = await getCloudStoreForTask(now.settings, provider);
          const existing = parseTaskTree(
            await withCloud(() => store.listTree(location.workingDirectory, TASKS_DIR)),
          );
          const list = existing.find((l) => l.name === cleanList);
          if (list?.tasks.some((t) => t.name.toLowerCase() === cleanTask.toLowerCase())) {
            throw new Error(`Task "${cleanTask}" already exists in "${cleanList}".`);
          }
          const relativePath = taskMainRelPath(cleanList, cleanTask);
          const opened = await withCloud(() =>
            store.open(cloudLocationForRelPath(location, relativePath)),
          );
          if (!opened.doc.content) {
            await withCloud(() => store.save(opened.doc.path, `# ${cleanTask}\n`, true));
          }
          // Sync `- [ ] <cleanTask>` into `<list>.md` in cloud.
          const listMainOpened = await withCloud(() =>
            store.open(cloudLocationForRelPath(location, taskListMainRelPath(cleanList))),
          );
          const updatedListMd = addTaskCheckboxInMarkdown(
            listMainOpened.doc.content || `# ${cleanList}\n`,
            cleanTask,
          );
          if (updatedListMd !== listMainOpened.doc.content) {
            await withCloud(() => store.save(listMainOpened.doc.path, updatedListMd, true));
          }
          return {
            relativePath,
            listMainPath: listMainOpened.doc.path,
            listMainContent: updatedListMd,
          };
        }
        const relativePath = await createLocalTask(
          now.settings.local.workingDirectory,
          home,
          cleanList,
          cleanTask,
        );
        const listMainPath = localRelativePath(
          now.settings.local.workingDirectory,
          home,
          taskListMainRelPath(cleanList),
        );
        const listMainContent = await Bun.file(listMainPath)
          .text()
          .catch(() => undefined);
        return {
          relativePath,
          listMainPath,
          ...(listMainContent !== undefined && { listMainContent }),
        };
      },
      listTaskTemplates: async ({ kind, provider }) => ({
        templates: await withTemplates(kind, provider, listTemplates),
      }),
      saveTaskTemplate: ({ kind, provider, listName, taskName, templateName }) =>
        withTemplates(kind, provider, (store) =>
          saveTemplate(store, listName, taskName, templateName),
        ),
      createTaskFromTemplate: ({ kind, provider, templateName, listName, taskName }) =>
        withTemplates(kind, provider, (store) =>
          createFromTemplate(store, templateName, listName, taskName),
        ),
      updateTemplateList: ({ kind, provider, listName, taskName, listMainPath }) =>
        withTemplates(kind, provider, (store) =>
          updateTemplateList(store, listName, taskName, listMainPath),
        ),
      deleteTaskTemplate: async ({ kind, provider, templateName }) => {
        if (!(await dialogs.confirmDelete(`template "${templateName}"`))) return { deleted: false };
        const path = await withTemplates(kind, provider, (store) =>
          deleteTemplate(store, templateName),
        );
        purgePathPrefix(path, kind);
        return { deleted: true, path };
      },
      createTaskFile: async ({ kind, provider, listName, taskName, filename }) => {
        const cleanList = listName.trim();
        const cleanTask = taskName?.trim();
        const cleanFile = filename.trim();
        if (
          !isValidTaskSegment(cleanList) ||
          (cleanTask !== undefined && !isValidTaskSegment(cleanTask)) ||
          !isValidTaskSegment(cleanFile)
        ) {
          throw new Error("Invalid task file name.");
        }
        const now = await loadState();
        if (kind === "cloud") {
          const { location, store } = await getCloudStoreForTask(now.settings, provider);
          const relativePath = taskFileRelPath(cleanList, cleanFile, cleanTask);
          const existing = await withCloud(() =>
            store.readMany(location.workingDirectory, [relativePath]),
          );
          if (existing.has(relativePath)) {
            throw new Error(`"${cleanFile}" already exists here.`);
          }
          await withCloud(() => store.open(cloudLocationForRelPath(location, relativePath)));
          return { relativePath };
        }
        return {
          relativePath: await createLocalTaskFile(
            now.settings.local.workingDirectory,
            home,
            cleanList,
            cleanFile,
            cleanTask,
          ),
        };
      },
      renameTaskList: async ({ kind, provider, oldName, newName }) => {
        const cleanOld = oldName.trim();
        const cleanNew = newName.trim();
        if (!isValidTaskSegment(cleanOld) || !isValidTaskSegment(cleanNew)) {
          throw new Error("Task list name must be a plain name.");
        }
        const now = await loadState();
        if (kind === "cloud") {
          const { location, store } = await getCloudStoreForTask(now.settings, provider);
          await withCloud(() =>
            store.renamePrefix(
              location.workingDirectory,
              `${TASKS_DIR}/${cleanOld}`,
              `${TASKS_DIR}/${cleanNew}`,
              { oldName: `${cleanOld}.md`, newName: `${cleanNew}.md` },
            ),
          );
          const root = cloudWorkspaceRoot(location.provider, location.workingDirectory);
          purgePathPrefix(`${root}/${TASKS_DIR}/${cleanOld}`, "cloud");
          return { mainFile: taskListMainRelPath(cleanNew) };
        }
        const mainFile = await renameLocalTaskList(
          now.settings.local.workingDirectory,
          home,
          cleanOld,
          cleanNew,
        );
        purgePathPrefix(
          localRelativePath(now.settings.local.workingDirectory, home, `${TASKS_DIR}/${cleanOld}`),
          "local",
        );
        return { mainFile };
      },
      moveTaskList: async ({ kind, provider, name, toKind, toProvider }) => {
        const clean = name.trim();
        if (!isValidTaskSegment(clean)) throw new Error("Task list name must be a plain name.");
        const now = await loadState();
        await moveTaskFolderOnce(now.settings, kind, provider);
        await moveTaskFolderOnce(now.settings, toKind, toProvider);
        const from = await taskTreeStore(now.settings, kind, provider);
        const to = await taskTreeStore(now.settings, toKind, toProvider);
        if (from.where === to.where) {
          throw new Error(`Task list "${clean}" is already in ${from.where}.`);
        }
        const relDir = `${TASKS_DIR}/${clean}`;
        if (await to.has(relDir)) {
          throw new Error(`Task list "${clean}" already exists in ${to.where}.`);
        }
        const files = await from.read(relDir);
        if (files.size === 0) throw new Error(`Task list "${clean}" has no files to move.`);
        // Copy everything first; the source is only deleted once every file landed.
        await to.write(files);
        await from.remove(relDir);
        return { mainFile: taskListMainRelPath(clean), moved: files.size };
      },
      renameTask: async ({ kind, provider, listName, oldName, newName }) => {
        const cleanList = listName.trim();
        const cleanOld = oldName.trim();
        const cleanNew = newName.trim();
        if (
          !isValidTaskSegment(cleanList) ||
          !isValidTaskSegment(cleanOld) ||
          !isValidTaskSegment(cleanNew)
        ) {
          throw new Error("Task name must be a plain name.");
        }
        const now = await loadState();
        if (kind === "cloud") {
          const { location, store } = await getCloudStoreForTask(now.settings, provider);
          await withCloud(() =>
            store.renamePrefix(
              location.workingDirectory,
              `${TASKS_DIR}/${cleanList}/${cleanOld}`,
              `${TASKS_DIR}/${cleanList}/${cleanNew}`,
              { oldName: `${cleanOld}.md`, newName: `${cleanNew}.md` },
            ),
          );
          const root = cloudWorkspaceRoot(location.provider, location.workingDirectory);
          purgePathPrefix(`${root}/${TASKS_DIR}/${cleanList}/${cleanOld}`, "cloud");
          try {
            const listMainOpened = await withCloud(() =>
              store.open(cloudLocationForRelPath(location, taskListMainRelPath(cleanList))),
            );
            const updatedListMd = renameTaskCheckboxInMarkdown(
              listMainOpened.doc.content,
              cleanOld,
              cleanNew,
            );
            if (updatedListMd !== listMainOpened.doc.content) {
              await withCloud(() => store.save(listMainOpened.doc.path, updatedListMd, true));
            }
          } catch {
            // Keep rename succeeding even if list markdown couldn't be updated.
          }
          return { mainFile: taskMainRelPath(cleanList, cleanNew) };
        }
        const mainFile = await renameLocalTask(
          now.settings.local.workingDirectory,
          home,
          cleanList,
          cleanOld,
          cleanNew,
        );
        purgePathPrefix(
          localRelativePath(
            now.settings.local.workingDirectory,
            home,
            `${TASKS_DIR}/${cleanList}/${cleanOld}`,
          ),
          "local",
        );
        return { mainFile };
      },
      deleteTaskPath: async ({ kind, provider, relativePath, recursive, label }) => {
        const cleanRel = relativePath.trim();
        if (!cleanRel.startsWith(`${TASKS_DIR}/`) || !isValidRelativePath(cleanRel)) {
          throw new Error(`Invalid task path: ${relativePath}`);
        }
        const confirmed = await dialogs.confirmDelete(label, cleanRel);
        if (!confirmed) return { deleted: false };
        return removeTaskPathIn((await loadState()).settings, kind, provider, cleanRel, recursive);
      },
      toggleTaskDone: async ({ kind, provider, listName, taskName, done: explicitDone }) => {
        const cleanList = listName.trim();
        const cleanTask = taskName.trim();
        if (!isValidTaskSegment(cleanList) || !isValidTaskSegment(cleanTask)) {
          throw new Error("Invalid task list or task name.");
        }
        const now = await loadState();
        if (kind === "cloud") {
          const { location, store } = await getCloudStoreForTask(now.settings, provider);
          const listMainRel = taskListMainRelPath(cleanList);
          const queueKey = `${location.provider}:${location.workingDirectory}:${listMainRel}`;
          return serializeCloudEdit(queueKey, async () => {
            const listMainOpened = await withCloud(() =>
              store.open(cloudLocationForRelPath(location, listMainRel)),
            );
            const currentContent = listMainOpened.doc.content || `# ${cleanList}\n`;
            const { content, done } = toggleTaskCheckboxInMarkdown(
              currentContent,
              cleanTask,
              explicitDone,
            );
            const saved = await withCloud(() => store.save(listMainOpened.doc.path, content, true));
            if (!saved) {
              throw new Error(`${fileName(listMainRel)} changed remotely; reload and try again.`);
            }
            return { done, mainFilePath: listMainOpened.doc.path, content };
          });
        }
        return toggleLocalTaskDone(
          now.settings.local.workingDirectory,
          home,
          cleanList,
          cleanTask,
          explicitDone,
        );
      },
      toggleSubtask: async ({ kind, provider, relativePath, line, done: explicitDone }) => {
        const trimmed = relativePath.trim();
        if (!trimmed.startsWith(`${TASKS_DIR}/`) || !isValidRelativePath(trimmed)) {
          throw new Error(`Invalid task file path: ${relativePath}`);
        }
        if (!/\.mdx?$/i.test(trimmed)) {
          throw new Error(`Sub-tasks are only supported in Markdown files: ${trimmed}`);
        }
        const now = await loadState();
        if (kind === "cloud") {
          const { location, store } = await getCloudStoreForTask(now.settings, provider);
          const queueKey = `${location.provider}:${location.workingDirectory}:${trimmed}`;
          return serializeCloudEdit(queueKey, async () => {
            const opened = await withCloud(() =>
              store.open(cloudLocationForRelPath(location, trimmed)),
            );
            const toggled = toggleSubtaskLineInMarkdown(opened.doc.content, line, explicitDone);
            if (!toggled) throw new Error(`No checkbox found at line ${line} in ${trimmed}.`);
            const saved = await withCloud(() => store.save(opened.doc.path, toggled.content, true));
            if (!saved) {
              throw new Error(`${fileName(trimmed)} changed remotely; reload and try again.`);
            }
            return {
              done: toggled.done,
              path: opened.doc.path,
              content: toggled.content,
              subtasks: parseTaskSubtasks(toggled.content),
            };
          });
        }
        return toggleLocalSubtask(
          now.settings.local.workingDirectory,
          home,
          trimmed,
          line,
          explicitDone,
        );
      },
      addSubtask: async ({ kind, provider, relativePath, text }) => {
        const trimmed = relativePath.trim();
        if (!trimmed.startsWith(`${TASKS_DIR}/`) || !isValidRelativePath(trimmed)) {
          throw new Error(`Invalid task file path: ${relativePath}`);
        }
        if (!/\.mdx?$/i.test(trimmed)) {
          throw new Error(`Sub-tasks are only supported in Markdown files: ${trimmed}`);
        }
        const now = await loadState();
        if (kind === "cloud") {
          const { location, store } = await getCloudStoreForTask(now.settings, provider);
          const queueKey = `${location.provider}:${location.workingDirectory}:${trimmed}`;
          return serializeCloudEdit(queueKey, async () => {
            const opened = await withCloud(() =>
              store.open(cloudLocationForRelPath(location, trimmed)),
            );
            const added = addSubtaskInMarkdown(opened.doc.content, text);
            const saved = await withCloud(() => store.save(opened.doc.path, added.content, true));
            if (!saved) {
              throw new Error(`${fileName(trimmed)} changed remotely; reload and try again.`);
            }
            return {
              line: added.line,
              path: opened.doc.path,
              content: added.content,
              subtasks: parseTaskSubtasks(added.content),
            };
          });
        }
        return addLocalSubtask(now.settings.local.workingDirectory, home, trimmed, text);
      },
      renameFile: async ({ path, newFilename }) => {
        const doc = openedDocuments.get(path);
        if (!doc) throw new Error(`Not an open document: ${path}`);
        if (doc.kind === "settings" || doc.kind === "keybindings" || doc.kind === "snips") {
          throw new Error(`${fileName(path)} cannot be renamed.`);
        }
        const cleanName = plainFilename(newFilename, "filename");
        let renamed: Doc;
        if (doc.kind === "cloud") {
          const provider = cloudProviderFromPath(path);
          const store = cloudFilesFor(provider);
          if (!store) throw new Error(`${cloudLabel(provider)} isn't available`);
          renamed = await withCloud(() => store.rename(path, cleanName));
        } else {
          renamed = await renameLocalFile(path, cleanName);
        }
        openedDocuments.delete(path);
        openedDocuments.set(renamed.path, { path: renamed.path, kind: renamed.kind });
        if (current?.path === path) current = { path: renamed.path, kind: renamed.kind };
        if ((renamed.kind === "local" || renamed.kind === "cloud") && last[renamed.kind] === path) {
          last[renamed.kind] = renamed.path;
        }
        setTitle();
        return { doc: renamed };
      },
      open: async ({ kind, keep, filename, relativePath, localPath, provider }) => {
        webviewReady = true;
        markWebviewReady();
        const now = await loadState();
        const kb = await loadKeybindings();
        if (!snipsState) snipsState = await loadLocalSnipsOnly(now.settings);
        if (!snipsCloudLoaded) void refreshSnips(true, true);
        // The first open comes from the loaded page, so the WKWebView exists by now.
        applyFrameRate(now.settings.fullFrameRate);
        applyAppIcon(now.settings.appIcon);
        applyWindowOptions(now.settings);
        appUpdater.setAutoUpdate(now.settings.autoUpdate);
        applyLanguageServer(now.settings);
        applyTaskWatch(now.settings);
        if (appUpdater.state().phase === "ready") rpc.send.update(appUpdater.state());
        let opened: Opened;
        if (kind === "settings") {
          opened = {
            ...now,
            doc: await openSettingsFile(settingsFile, now.settings),
            cloud: await cloudState(),
            keybindings: kb.keybindings,
            ...(kb.error && { keybindingsError: kb.error }),
          };
        } else if (kind === "keybindings") {
          opened = {
            ...now,
            doc: await openKeybindingsFile(keybindingsFile, kb.keybindings),
            cloud: await cloudState(),
            keybindings: kb.keybindings,
            ...(kb.error && { keybindingsError: kb.error }),
          };
        } else if (kind === "cloud") {
          opened = await openCloud(now, kb, !!keep, filename, provider, relativePath);
        } else {
          const localRoot = resolve(expandHome(now.settings.local.workingDirectory, home));
          const configured = scratchPath(now.settings, home);
          const configuredChanged =
            lastDefault.local !== undefined && lastDefault.local !== configured;
          let path: string;
          let notice: string | undefined;
          if (localPath) {
            if (
              openedDocuments.get(localPath)?.kind !== "local" &&
              ![...pendingLocalOpens].some((request) => request.localPath === localPath)
            )
              throw new Error("This file was not requested by the command line.");
            path = localPath;
          } else if (relativePath) {
            path = localRelativePath(now.settings.local.workingDirectory, home, relativePath);
          } else if (filename) {
            path = scratchPath(now.settings, home, filename);
          } else if (!configuredChanged && last.local) {
            path = last.local;
          } else if (keep && last.local && last.local !== configured) {
            // Opening a newly named file would hide the old one's unsaved edits.
            path = last.local;
            notice = `${fileName(path)} has unsaved edits: save it (⌘S), then switch again to open ${fileName(configured)}.`;
          } else {
            path = configured;
          }
          opened = {
            ...now,
            doc: await openDoc(path),
            workspaceRoot: localRoot,
            cloud: await cloudState(),
            keybindings: kb.keybindings,
            ...(kb.error && { keybindingsError: kb.error }),
            notice,
          };
          // A deferred switch must still see the new default once the old file is saved.
          if (!notice) lastDefault.local = configured;
        }
        current = { path: opened.doc.path, kind: opened.doc.kind };
        openedDocuments.set(current.path, current);
        if (current.kind === "local" || current.kind === "cloud") {
          last[current.kind] = current.path;
          activeWorkspace =
            current.kind === "cloud"
              ? { kind: "cloud", provider: cloudProviderFromPath(current.path) }
              : { kind: "local" };
        }
        setTitle();
        return {
          ...opened,
          ...(snipsState && { snips: snipsState.snips }),
          ...(snipsState?.error && { snipsError: snipsState.error }),
        };
      },
      savePastedImage: async ({ path, url, width, height }) => {
        const { directory, store, provider } = imageFolder(path);
        const name = "panqe-image-" + crypto.randomUUID() + ".svg";
        const svg = imageSvg(url, width, height);
        if (store && provider) {
          await withCloud(() =>
            store.writeNew({ workingDirectory: directory, defaultFilename: name, provider }, svg),
          );
        } else await writeFile(join(directory, name), svg, { flag: "wx" });
        return name;
      },
      loadPastedImage: async ({ path, name }) => {
        if (!pastedName.test(name)) throw new Error("Invalid image name");
        const { directory, store } = imageFolder(path);
        if (store) {
          const files = await withCloud(() => store.readMany(directory, [name]));
          return readPastedImage(files.get(name) ?? "");
        }
        const file = join(directory, name);
        const info = await lstat(file);
        if (!info.isFile() || info.size > 12 * 1024 * 1024) throw new Error("Invalid image file");
        return readPastedImage(await Bun.file(file).text());
      },
      save: async ({ path, content, manual }) => {
        inFlightSaves += 1;
        touchCloseActivity();
        try {
          // Hidden dirty documents must also be saved during shutdown.
          const doc = openedDocuments.get(path);
          if (!doc) throw new Error(`Not an open document: ${path}`);
          if (isCloudPath(path)) {
            const provider = cloudProviderFromPath(path);
            const store = cloudFilesFor(provider);
            if (!store) throw new Error(`${cloudLabel(provider)} isn't available`);
            const saved = await withCloud(() => store.save(path, content, !!manual));
            if (
              saved &&
              (doc.kind === "snips" || fileName(path).toLowerCase() === SNIPS_FILENAME)
            ) {
              void refreshSnips(true);
            }
            return { saved };
          }
          await Bun.write(path, content);
          if (doc.kind === "settings") {
            // A broken edit keeps the last good settings in effect.
            state = applySettingsText(content, (await loadState()).settings, home);
            applyFrameRate(state.settings.fullFrameRate);
            applyAppIcon(state.settings.appIcon);
            applyWindowOptions(state.settings);
            appUpdater.setAutoUpdate(state.settings.autoUpdate);
            applyLanguageServer(state.settings);
            applyTaskWatch(state.settings);
            rpc.send.settings(state);
            // Adding or removing `cloud` shows or hides the cloud button.
            await sendCloud();
            void refreshSnips(true);
          } else if (doc.kind === "keybindings") {
            const previousKb = (await loadKeybindings()).keybindings;
            keybindingsState = applyKeybindingsText(content, previousKb);
            applyToggleShortcut(keybindingsState.keybindings["window.toggle"]);
            applyApplicationMenu(keybindingsState.keybindings);
            rpc.send.keybindings(keybindingsState);
          } else if (doc.kind === "snips" || fileName(path).toLowerCase() === SNIPS_FILENAME) {
            void refreshSnips(true);
          }
          return { saved: true };
        } finally {
          inFlightSaves = Math.max(0, inFlightSaves - 1);
          touchCloseActivity();
        }
      },
      sendHttp: ({ path, source, context }) => {
        if (path !== current?.path || !isHttp(path)) throw new Error("Open an .http file first.");
        return sendHttp(source, context);
      },
      format: async ({ path, content, tabSize, insertSpaces }) => {
        const { settings } = await loadState();
        return formatWithBun(path, content, { tabSize, insertSpaces }, settings.formatter);
      },
      check: async ({ path, content, cursorOffset }) => {
        const doc = current;
        if (path !== doc?.path) throw new Error(`Not the open document: ${path}`);
        return checkCode({ path, content, local: doc.kind === "local", cursorOffset });
      },
      setAppearance: async (change) => {
        const previous = (await loadState()).settings;
        const next = await updateAppearanceSetting(settingsFile, previous, change, home);
        state = { settings: next.settings, ...(next.error && { error: next.error }) };
        applyAppIcon(state.settings.appIcon);
        rpc.send.settings(state);
        return next;
      },
      run: async ({ id, path, content, ext }) => {
        const doc = current;
        if (path !== doc?.path) throw new Error(`Not the open document: ${path}`);
        await runner.run(id, path, content, doc.kind === "local", ext);
      },
      runAll: async ({ id, path, blocks }) => {
        const doc = current;
        if (path !== doc?.path) throw new Error(`Not the open document: ${path}`);
        await runner.runAll(id, path, blocks, doc.kind === "local");
      },
      checkForUpdates: ({ manual }) => appUpdater.check({ manual: !!manual }),
      installUpdate: () => appUpdater.install(),
      reloadSnips: () => refreshSnips(true),
      openSnips: async ({ source = "local", keep = false }) => {
        const now = await loadState();
        const kb = await loadKeybindings();
        if (!snipsState) snipsState = await loadLocalSnipsOnly(now.settings);
        let opened: Opened;
        if (source === "local") {
          const file = localSnipsPath(now.settings.local.workingDirectory, home);
          await ensureLocalSnipsFile(file);
          const raw = await openDoc(file);
          opened = {
            ...now,
            doc: { ...raw, kind: "snips" },
            cloud: await cloudState(),
            keybindings: kb.keybindings,
            ...(kb.error && { keybindingsError: kb.error }),
          };
        } else {
          const location = resolveCloudLocation(now.settings, source);
          if (!location) throw new Error("Cloud storage isn't set up: add cloud to settings.json.");
          await syncProviders();
          const store = cloudFilesFor(source);
          if (!store) throw new Error(missingProviderMessage(source));
          if (source === "gdrive" && !(await auth?.connected().catch(() => false))) {
            throw new Error("Google Drive isn't signed in yet: sign in first.");
          }
          const targetLocation = { ...location, defaultFilename: SNIPS_FILENAME };
          const targetPath = cloudPath(targetLocation);
          const {
            doc: rawDoc,
            changed,
            md5,
          } = await withCloud(() => store.open(targetLocation, keep ? targetPath : undefined));
          let doc: Doc = { ...rawDoc, kind: "snips" };
          if (!doc.content.trim() && !keep) {
            const seeded = seedSnips();
            await withCloud(() => store.save(doc.path, seeded, true));
            doc = { ...doc, content: seeded };
          }
          const cloudChange = changed ? { path: doc.path, md5, content: doc.content } : undefined;
          opened = {
            ...now,
            doc,
            cloud: await cloudState(),
            keybindings: kb.keybindings,
            ...(kb.error && { keybindingsError: kb.error }),
            ...(changed && { notice: cloudChangedNotice(doc.path) }),
            ...(cloudChange && { cloudChange }),
          };
        }
        current = { path: opened.doc.path, kind: opened.doc.kind };
        openedDocuments.set(current.path, current);
        setTitle();
        return {
          ...opened,
          ...(snipsState && { snips: snipsState.snips }),
          ...(snipsState?.error && { snipsError: snipsState.error }),
        };
      },
    },
    messages: {
      retainDocuments: ({ paths }) => {
        const keep = new Set(paths);
        if (current) keep.add(current.path);
        for (const path of openedDocuments.keys())
          if (!keep.has(path)) openedDocuments.delete(path);
        for (const store of Object.values(cloudStores)) store?.retain(keep);
      },
      log: ({ level, message }) =>
        (level === "error" ? console.error : console.log)(`[view] ${message}`),
      dirty: ({ dirty }) => setTitle(dirty),
      openOptionsReference: () => {
        if (!Utils.openExternal(EDITOR_OPTIONS_URL)) {
          console.error(`could not open ${EDITOR_OPTIONS_URL}`);
        }
      },
      openExternal: ({ url }) => {
        if (!/^https?:\/\//i.test(url)) return;
        if (!Utils.openExternal(url)) console.error(`could not open ${url}`);
      },
      toggleFloat: () => {
        alwaysOnTop = !alwaysOnTop;
        win.setAlwaysOnTop(alwaysOnTop);
      },
      connectCloud: ({ provider }) => void connectCloud(provider),
      checkCloud: () => void checkCloud(),
      cloudLoaded: ({ path, md5 }) => {
        cloudFilesFor(cloudProviderFromPath(path))?.loaded(path, md5);
        if (fileName(path).toLowerCase() === SNIPS_FILENAME) void refreshSnips(true);
      },
      stopRun: () => runner.stop(),
      hideWindow: () => {
        hideWindow();
      },
      windowHidden: ({ hidden }) => languageServer.setHidden(hidden),
      lspSend: ({ message: text }) => {
        if (!languageServerOn) return;
        if (logLsp) console.log(`lsp -> ${text.slice(0, 300)}`);
        try {
          languageServer.send(text);
        } catch (error) {
          console.error(`language server: ${message(error)}`);
        }
      },
    },
  },
});

const isAppVisible = () =>
  withPool(() => {
    const app = send.id(cls("NSApplication"), sel("sharedApplication"));
    if (!app) return false;
    return !send.bool(app, sel("isHidden")) && win.isVisible() && !win.isMinimized();
  });

// Poll cloud changes while panqe is visible on a cloud file; summoning panqe checks immediately via window focus.
setInterval(() => {
  if (current && isCloudPath(current.path) && isAppVisible()) void checkCloud();
}, CLOUD_POLL_MS);

const MENU_ACTION_MAP: Record<MenuAction, true> = {
  "close-file": true,
  "open-palette": true,
  "open-commands": true,
  "open-symbols": true,
  "open-themes": true,
  "open-keybindings": true,
  "open-snips": true,
  "open-tasks": true,
  "toggle-tasks": true,
  "toggle-sketch": true,
  "toggle-explorer": true,
  "toggle-cloud": true,
  "toggle-preview": true,
  "toggle-word-wrap": true,
  "run-code": true,
  "run-all-blocks": true,
  "copy-all": true,
  format: true,
  "check-code": true,
  "wrap-fence": true,
  "next-placeholder": true,
  "zoom-in": true,
  "zoom-out": true,
  "zoom-reset": true,
  "check-updates": true,
};
const MENU_ACTIONS = new Set<string>(Object.keys(MENU_ACTION_MAP));

const applyApplicationMenu = (kb: Keybindings) => {
  const usedAccelerators = new Set<string>();
  const menuItem = (label: string, action: string, shortcut?: string) => {
    const accelerator = shortcut ? toMenuAccelerator(shortcut) : undefined;
    if (accelerator && !usedAccelerators.has(accelerator.toLowerCase())) {
      usedAccelerators.add(accelerator.toLowerCase());
      return { label, action, accelerator };
    }
    return { label, action };
  };
  ApplicationMenu.setApplicationMenu([
    {
      label: "panqe",
      submenu: [
        { role: "about", label: "about panqe" },
        menuItem("check for updates…", "check-updates", kb["app.checkUpdates"]),
        { type: "separator" },
        menuItem("settings…", "open-settings", kb["settings.open"]),
        menuItem("keybindings…", "open-keybindings", kb["settings.keybindings"]),
        menuItem("snippets…", "open-snips", kb["snips.open"]),
        { label: "disconnect Google Drive", action: "disconnect-cloud" },
        { type: "separator" },
        { role: "hide", label: "hide panqe", accelerator: "Cmd+H" },
        { role: "hideOthers", label: "hide others", accelerator: "Alt+Cmd+H" },
        { role: "showAll", label: "show all" },
        { type: "separator" },
        { role: "quit", label: "quit panqe", accelerator: "Cmd+Q" },
      ],
    },
    {
      label: "file",
      submenu: [
        menuItem("switch file…", "open-palette", kb["file.switch"]),
        menuItem("toggle files explorer", "toggle-explorer", kb["view.toggleExplorer"]),
        menuItem("toggle tasks", "toggle-tasks", kb["view.toggleTasks"]),
        menuItem("toggle sketch", "toggle-sketch", kb["view.toggleSketch"]),
        menuItem("tasks…", "open-tasks", kb["tasks.open"]),
        menuItem("command palette…", "open-commands", kb["palette.commands"]),
        menuItem("go to symbol…", "open-symbols", kb["palette.symbols"]),
        { type: "separator" },
        menuItem("switch local / cloud", "toggle-cloud", kb["workspace.toggleCloud"]),
      ],
    },
    {
      label: "edit",
      submenu: [
        { role: "undo", label: "undo" },
        { role: "redo", label: "redo" },
        { type: "separator" },
        { role: "cut", label: "cut" },
        { role: "copy", label: "copy" },
        { role: "paste", label: "paste" },
        { role: "selectAll", label: "select all" },
        { type: "separator" },
        menuItem("copy all", "copy-all", kb["file.copyAll"]),
        menuItem("wrap in code block", "wrap-fence", kb["edit.wrapCodeBlock"]),
        menuItem("format document", "format", kb["run.format"]),
        menuItem("check code", "check-code", kb["run.check"]),
        menuItem("run code or send HTTP request", "run-code", kb["run.code"]),
        menuItem("run all code blocks", "run-all-blocks", kb["run.allBlocks"]),
        menuItem("next template placeholder", "next-placeholder", kb["edit.nextPlaceholder"]),
      ],
    },
    {
      label: "window",
      submenu: [
        menuItem("toggle markdown preview", "toggle-preview", kb["view.markdownPreview"]),
        menuItem("toggle word wrap", "toggle-word-wrap", kb["view.toggleWordWrap"]),
        menuItem("switch theme…", "open-themes", kb["settings.theme"]),
        { type: "separator" },
        menuItem("zoom in", "zoom-in", kb["view.zoomIn"]),
        menuItem("zoom out", "zoom-out", kb["view.zoomOut"]),
        menuItem("reset zoom", "zoom-reset", kb["view.zoomReset"]),
        { type: "separator" },
        menuItem("toggle float on top", "toggle-float", kb["view.toggleFloat"]),
        { type: "separator" },
        { role: "minimize", label: "minimize", accelerator: "Cmd+M" },
        { role: "zoom", label: "zoom" },
        menuItem("close", "close-file", kb["file.close"]),
      ],
    },
  ]);
};

applyApplicationMenu(DEFAULT_KEYBINDINGS);

ApplicationMenu.on("application-menu-clicked", (event) => {
  const { action } = (event as { data: { action: string } }).data;
  if (action === "open-settings") rpc.send.toggleSettings({});
  else if (action === "toggle-float") {
    alwaysOnTop = !alwaysOnTop;
    win.setAlwaysOnTop(alwaysOnTop);
  } else if (action === "disconnect-cloud") {
    signingIn?.abort();
    signingIn = undefined;
    void (auth?.disconnect() ?? Promise.resolve())
      .catch((error: unknown) => console.error(`disconnect: ${message(error)}`))
      .then(() => sendCloud(undefined, "gdrive"));
  } else if (MENU_ACTIONS.has(action as MenuAction)) {
    rpc.send.menuAction({ action: action as MenuAction });
  }
});

const win = new BrowserWindow({
  title: "panqe",
  url: "views://mainview/index.html",
  frame: loadWindowFrame(windowStateFile),
  rpc,
});

let frameSaveTimer: ReturnType<typeof setTimeout> | undefined;
const persistWindowFrame = () => {
  clearTimeout(frameSaveTimer);
  frameSaveTimer = undefined;
  try {
    saveWindowFrame(windowStateFile, win.getFrame());
  } catch {
    // Window may already be closing.
  }
};
const scheduleFrameSave = () => {
  clearTimeout(frameSaveTimer);
  frameSaveTimer = setTimeout(persistWindowFrame, 250);
};
win.on("resize", scheduleFrameSave);
win.on("move", scheduleFrameSave);

const prepareForClose = async (): Promise<boolean> => {
  // Allow immediate close if the webview hasn't finished booting yet.
  if (!webviewReady) {
    await runner.shutdown();
    return true;
  }
  const allow = await new Promise<boolean>((resolve, reject) => {
    let settled = false;
    touchCloseActivity();
    const watchdog = setInterval(() => {
      if (settled) return;
      if (activeClosePrompts > 0 || inFlightSaves > 0) {
        touchCloseActivity();
        return;
      }
      if (Date.now() - lastCloseActivity < 5000) return;
      settled = true;
      clearInterval(watchdog);
      // Webview did not respond or start saving/prompting within 5s (frozen/crashed).
      resolve(true);
    }, 500);
    rpc.request
      .prepareClose({}, { maxRequestTime: Infinity })
      .then((result) => {
        if (settled) return;
        settled = true;
        clearInterval(watchdog);
        resolve(result);
      })
      .catch((err) => {
        if (settled) return;
        settled = true;
        clearInterval(watchdog);
        reject(err);
      });
  });
  if (allow) await runner.shutdown();
  return allow;
};

const closeGuard = createCloseGuard({
  prepare: prepareForClose,
  close: () => {
    persistWindowFrame();
    runner.stop();
    Utils.quit();
  },
  onError: (error) => {
    console.error(`Could not close safely: ${message(error)}`);
    void Utils.showMessageBox({
      type: "error",
      title: "could not close safely",
      message: "your window has been kept open.",
      detail: message(error),
    });
  },
});

const appUpdater = createAppUpdater(Updater, {
  onState: (next) => {
    if (webviewReady) rpc.send.update(next);
  },
  prepareApply: async () => {
    const allow = await prepareForClose();
    if (allow) persistWindowFrame();
    return allow;
  },
  approveQuit: (approved) => {
    if (approved) closeGuard.approve();
    else {
      closeGuard.reset();
      runner.resume();
    }
  },
});
process.on("exit", () => appUpdater.stop());
type QuitEvent = ReturnType<typeof Electrobun.events.events.app.beforeQuit>;
type CloseEvent = ReturnType<typeof Electrobun.events.events.window.willClose>;
Electrobun.events.on("before-quit", (event: QuitEvent) => {
  event.response = { allow: closeGuard.request() };
});
Electrobun.events.on("will-close", (event: CloseEvent) => {
  if (event.data.id === win.id) event.response = { allow: closeGuard.request() };
});

// The `panqe` command line (src/cli/panqe.ts) talks to this process over a unix socket.

const cliTarget = (provider?: CliProvider): CliTarget =>
  provider === undefined
    ? activeWorkspace
    : provider === "local"
      ? { kind: "local" }
      : { kind: "cloud", provider };

/** Full (absolute or virtual /cloud/...) path of a workspace-relative path. */
const cliFullPath = async (settings: Settings, target: CliTarget, rel: string) => {
  if (target.kind === "local") {
    const root = resolve(expandHome(settings.local.workingDirectory, home));
    return rel ? localRelativePath(settings.local.workingDirectory, home, rel) : root;
  }
  const { location } = await getCloudStoreForTask(settings, target.provider);
  const root = cloudWorkspaceRoot(location.provider, location.workingDirectory);
  return rel ? `${root}/${rel}` : root;
};

class MissingFolder extends Error {}

const listIn = async (settings: Settings, target: CliTarget, rel: string) => {
  if (target.kind === "local") {
    return listLocalDir(settings.local.workingDirectory, home, rel).catch((error: unknown) => {
      if ((error as { code?: string }).code === "ENOENT") {
        throw new MissingFolder(`${rel || "the workspace"} doesn't exist.`);
      }
      if ((error as { code?: string }).code === "ENOTDIR") throw new Error(`${rel} is a file.`);
      throw error;
    });
  }
  const { location, store } = await getCloudStoreForTask(settings, target.provider);
  return withCloud(() => store.listDir(location.workingDirectory, rel));
};

/** The entry at `rel` in its parent folder, if any. */
const entryIn = async (settings: Settings, target: CliTarget, rel: string) => {
  const parent = rel.includes("/") ? rel.slice(0, rel.lastIndexOf("/")) : "";
  const name = basename(rel);
  // A missing parent folder means no entry; any other failure (e.g. the provider's) is reported.
  const entries = await listIn(settings, target, parent).catch((error: unknown) => {
    if (error instanceof MissingFolder) return [];
    throw error;
  });
  return entries.find((entry) => entry.name === name);
};

const handleCli = async (request: CliRequest): Promise<CliResponse> => {
  await webviewReadyNow;
  const { settings } = await loadState();
  const localRoot = resolve(expandHome(settings.local.workingDirectory, home));
  let target = cliTarget(request.provider);
  /** Show the window and run `action` there; a cloud target must be set up first. */
  const tell = async (action: Parameters<typeof rpc.request.cli>[0]) => {
    if (target.kind === "cloud") await getCloudStoreForTask(settings, target.provider);
    showWindow();
    const { error } = await rpc.request.cli(action, { maxRequestTime: 120_000 });
    if (error) throw new Error(error);
  };
  const changed = async (removed: string[], updated?: { path: string; content: string }[]) =>
    rpc.send.workspaceChanged({
      ...target,
      root: await cliFullPath(settings, target, ""),
      removed,
      ...(updated && { updated }),
    });

  switch (request.cmd) {
    case "show":
      if (!request.provider) showWindow();
      else await tell({ action: "workspace", ...target });
      return { ok: true };
    case "tasks":
      await tell({ action: "tasks", ...target });
      return { ok: true };
    case "open": {
      const resolved = cliPath(request, target, localRoot, home);
      target = resolved.target;
      if (target.kind === "local" && (resolved.localPath || resolved.rel)) {
        const path = resolved.localPath ?? join(localRoot, resolved.rel);
        await localFileInfo(path);
        // Use the normal config editors so saves take effect and rename stays disabled.
        const actual = realPath(path);
        const configs = {
          settings: settingsFile,
          keybindings: keybindingsFile,
          snips: localSnipsPath(settings.local.workingDirectory, home),
        };
        for (const kind of ["settings", "keybindings", "snips"] as const) {
          if (actual === realPath(configs[kind])) {
            await tell({ action: "config", kind, path: configs[kind] });
            return { ok: true };
          }
        }
      }
      if (resolved.localPath) {
        pendingLocalOpens.add(resolved);
        try {
          await tell({ action: "open", kind: "local", path: resolved.localPath });
        } finally {
          pendingLocalOpens.delete(resolved);
        }
        return { ok: true };
      }
      if (!resolved.rel) throw new Error("give a file to open.");
      // Signed out of Google Drive: the window's open starts the sign-in.
      const signedOut =
        target.kind === "cloud" &&
        target.provider === "gdrive" &&
        !(await auth?.connected().catch(() => false));
      const entry =
        target.kind === "cloud" && !signedOut
          ? await entryIn(settings, target, resolved.rel)
          : undefined;
      if (entry?.dir) throw new Error(`${resolved.rel} is a folder.`);
      await tell({ action: "open", ...target, path: resolved.rel });
      return { ok: true };
    }
    case "ls": {
      const resolved = cliPath(request, target, localRoot, home);
      target = resolved.target;
      if (target.kind === "cloud" && resolved.rel) {
        // Cloud listings of a missing folder (or a file) are just empty.
        const entry = await entryIn(settings, target, resolved.rel);
        if (!entry) throw new Error(`${resolved.rel} doesn't exist.`);
        if (!entry.dir) throw new Error(`${resolved.rel} is a file.`);
      }
      const entries = await listIn(settings, target, resolved.rel);
      return {
        ok: true,
        output: entries.map((entry) => (entry.dir ? `${entry.name}/` : entry.name)).join("\n"),
      };
    }
    case "mkdir": {
      const resolved = cliPath(request, target, localRoot, home);
      target = resolved.target;
      if (!resolved.rel) throw new Error("give a folder name.");
      if (target.kind === "local") {
        await makeLocalDir(settings.local.workingDirectory, home, resolved.rel);
      } else {
        if (await entryIn(settings, target, resolved.rel))
          throw new Error(`${resolved.rel} already exists.`);
        // Cloud folders are created on the way, even next to a file of the same name.
        const parts = resolved.rel.split("/");
        for (let i = 1; i < parts.length; i++) {
          const ancestor = parts.slice(0, i).join("/");
          if ((await entryIn(settings, target, ancestor))?.dir === false) {
            throw new Error(`${ancestor} is a file.`);
          }
        }
        const { location, store } = await getCloudStoreForTask(settings, target.provider);
        await withCloud(() => store.mkdir(location.workingDirectory, resolved.rel));
      }
      await changed([]);
      return { ok: true };
    }
    case "rm": {
      const resolved = cliPath(request, target, localRoot, home);
      target = resolved.target;
      if (!resolved.rel) throw new Error("refusing to remove the whole workspace.");
      const full = await cliFullPath(settings, target, resolved.rel);
      if (target.kind === "local") {
        await removeLocalPath(
          settings.local.workingDirectory,
          home,
          resolved.rel,
          request.recursive,
        );
        purgePathPrefix(full, "local");
      } else {
        const entry = await entryIn(settings, target, resolved.rel);
        if (!entry) throw new Error(`${resolved.rel} doesn't exist.`);
        if (entry.dir && !request.recursive) {
          throw new Error(
            `${resolved.rel} is a folder: use rm -r to remove it and everything in it.`,
          );
        }
        const { location, store } = await getCloudStoreForTask(settings, target.provider);
        await withCloud(() => store.deletePath(location.workingDirectory, resolved.rel, entry.dir));
        purgePathPrefix(full, "cloud");
      }
      // A removed snippets layer drops out of the merged snippets.
      if (resolved.rel.toLowerCase() === SNIPS_FILENAME) void refreshSnips();
      await changed([full]);
      return { ok: true };
    }
    case "tasks-ls": {
      if (target.kind === "cloud") await getCloudStoreForTask(settings, target.provider);
      const lists = await listTasksIn(settings, target.kind, target.provider);
      if (lists.length === 0)
        return { ok: true, output: `no task lists in ${targetLabel(target)}` };
      return { ok: true, output: formatTaskListing(lists) };
    }
    case "tasks-rm": {
      if (target.kind === "cloud") await getCloudStoreForTask(settings, target.provider);
      const lists = await listTasksIn(settings, target.kind, target.provider);
      const found = taskAtIndex(lists, request.index);
      if (!found) {
        throw new Error(
          `no task ${request.index}: \`panqe tasks ls\` numbers the tasks in ${targetLabel(target)}.`,
        );
      }
      const rel = `${TASKS_DIR}/${found.list}/${found.task}`;
      const full = await cliFullPath(settings, target, rel);
      // Unsaved edits to the list's Markdown are saved first, as the sidebar's delete does.
      const listMain = await cliFullPath(settings, target, taskListMainRelPath(found.list));
      const flushed = await rpc.request
        .cli({ action: "flush", paths: [listMain] }, { maxRequestTime: 5_000 })
        // A window that doesn't answer (suspended while hidden) isn't editing it.
        .catch(() => ({ error: undefined }));
      if (flushed.error) throw new Error(flushed.error);
      const { listMainPath, listMainContent } = await removeTaskPathIn(
        settings,
        target.kind,
        target.provider,
        rel,
        true,
      );
      await changed(
        [full],
        listMainPath && listMainContent !== undefined
          ? [{ path: listMainPath, content: listMainContent }]
          : undefined,
      );
      return { ok: true, output: `removed ${found.list}/${found.task}` };
    }
  }
};

/** Install the `panqe` command in ~/.local/bin (stable builds only) and listen for it. */
const startCommandLine = async () => {
  const { channel } = await Updater.getLocalInfo();
  const socket = cliSocketPath(Utils.paths.userData, process.getuid?.() ?? 0, channel);
  const server = await startCliServer(socket, handleCli);
  process.on("exit", () => server.stop());
  if (channel !== "stable") return;
  const macos = dirname(process.execPath);
  const app = resolve(macos, "../..");
  const script = resolve(macos, "../Resources/app/cli/panqe.ts");
  if (!app.endsWith(".app") || !(await Bun.file(script).exists())) return;
  const target = join(home, ".local/bin/panqe");
  const installed = await installCliShim(
    target,
    cliShim({ bun: process.execPath, script, socket, app }),
  );
  if (!installed)
    console.error(`panqe command: ${target} belongs to something else; not replaced.`);
};
void startCommandLine().catch((error: unknown) =>
  console.error(`panqe command line: ${message(error)}`),
);

// Register window.toggle hotkey & menu accelerators from keybindings.json at launch.
void loadKeybindings().then(({ keybindings }) => {
  applyToggleShortcut(keybindings["window.toggle"]);
  applyApplicationMenu(keybindings);
});
