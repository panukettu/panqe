import { TableView, PromptForm, type TableInput } from "./document-tools";
import { applyCloudChange } from "./cloud-change";
import { saveClipboardImage } from "./pasted-image";
import type { Text as EditorText } from "@codemirror/state";
import { type CSSProperties, useEffect, useMemo, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { APP_ICONS } from "../shared/app-icons";
import {
  CLOUD_ROOT,
  cloudChangedNotice,
  cloudLabel,
  cloudProviderFromPath,
  cloudShortLabel,
  fileName,
  isCloudPath,
  isListedLocalFile,
} from "../shared/cloud";
import { isConfigDocKind, resolveCloseAction } from "../shared/close-action";
import { findRunnableFences, type RunnableFence, resolveRunnableTarget } from "../shared/fences";
import { resolveFormatterRule } from "../shared/formatter";
import { DEFAULT_KEYBINDINGS } from "../shared/keybindings";
import { isFormattable, languageForPath, RUNNABLE_EXTENSIONS } from "../shared/languages";
import { formatShortcutDisplay, matchesKeybinding } from "../shared/shortcut";
import { SNIPS_FILENAME } from "../shared/snips";
import { extractSymbols } from "../shared/symbols";
import { formatStats, findPlaceholders } from "../shared/templates";
import { formatTimeAgo } from "../shared/time";
import {
  addSubtaskInMarkdown,
  isValidRelativePath,
  naturalCompare,
  parseTaskSubtasks,
  taskEdit,
  parseTaskContext,
  sortScopedFiles,
  taskListMainRelPath,
  TASKS_DIR,
  toggleSubtaskLineInMarkdown,
  toggleTaskCheckboxInMarkdown,
  type TaskList,
  type Subtask,
  type Task,
} from "../shared/tasks";
import type {
  AppearanceChange,
  AppIcon,
  AutoSave,
  CliAction,
  CloudChange,
  CloudProvider,
  CloudStatus,
  DocKind,
  EditorOptions,
  Keybindings,
  MenuAction,
  Opened,
  Settings,
  SnipsLayerSource,
  SnipsMap,
  UpdateState,
  Workspace,
  WorkspaceChange,
} from "../shared/types";
import { clipboardImage, copyText } from "./clipboard";
import { createEditor, EDITOR_COMMANDS, type JumpStatus, type ScratchEditor } from "./editor";
import { previewStyle } from "./preview-style";
import { createBlockResults } from "./block-results";
import { MarkdownPreview } from "./markdown-preview";
import { Output, useRuns } from "./output";
import { Palette, type PaletteCommand, type PaletteInitialMode } from "./palette";
import {
  errorMessage,
  onBlockResult,
  onCloud,
  onCli,
  onCloudChanged,
  onKeybindings,
  onMenuAction,
  onPrepareClose,
  onRunExit,
  onSettings,
  onSnips,
  onToggleSettings,
  onUpdate,
  onWorkspaceChanged,
  rpc,
} from "./rpc";
import {
  languageServerFor,
  onLanguageServerChange,
  forgetLanguageExtensions,
  configureLanguageServer,
} from "./lsp";
import { createSaver } from "./saver";
import { ThemePalette } from "./theme-palette";
import {
  adjacentTaskRow,
  emptyExpansion,
  isNavigableFile,
  navigableTaskLists,
  setExpanded,
  type TaskExpansion,
  type TaskRow,
} from "./task-navigation";
import { isHttp } from "../shared/http";
import { releaseTilesWhenHidden } from "./release-tiles";
import { summarizeHttp, type HttpSummary } from "../shared/http-file";
import { HttpPlayground, type HttpEntry } from "./http";
import { finishSketchInput, Sketch } from "./sketch";
import { isSketch, readSketch, type SketchDocument } from "../shared/sketch-format";
import { type SidebarTab, TaskSidebar } from "./task-sidebar";
import { addTemplateCheckbox, saveTemplateSources } from "./template-files";
import { TemplatePalette, type TemplateRequest } from "./task-templates";

/** Each autosave of a cloud file is an upload: not more often than this. */
const CLOUD_MIN_AUTOSAVE_MS = 2000;

const workspaceKey = (kind: Workspace, provider?: CloudProvider): string =>
  kind === "cloud" ? `cloud:${provider ?? ""}` : "local";

const workspaceCacheKey = (kind: Workspace, provider?: CloudProvider, root?: string): string =>
  `${workspaceKey(kind, provider)}:${root ?? ""}`;

const applyAppearance = (settings: Settings) => {
  const { style } = document.documentElement;
  style.setProperty("--ui-font-size", `${settings.uiFontSize}px`);
  style.setProperty("--font-smoothing", settings.editor.fontSmoothing);
  for (const [key, value] of Object.entries(previewStyle(settings))) style.setProperty(key, value);
};

const isConfigKind = isConfigDocKind;

function availableWithHiddenEditor({ id }: PaletteCommand) {
  if (id === "run:format") return false;
  if (id.startsWith("cm:")) return id === "cm:undo" || id === "cm:redo";
  return !id.startsWith("edit:") && !id.startsWith("editor:");
}

/** Keep a CLI file's full path if the workspace can't address it by relative name. */
const scratchFilePath = (path: string, root: string | undefined): string => {
  const prefix = root ? `${root.replace(/\/+$/, "")}/` : undefined;
  if (!prefix || !path.startsWith(prefix)) return path;
  const rel = path.slice(prefix.length);
  return isCloudPath(path) || (isValidRelativePath(rel) && rel === rel.trim()) ? rel : path;
};

const workspaceFileName = (path: string | undefined, root: string | undefined) => {
  if (!path || !root) return undefined;
  const name = fileName(path);
  if (!isCloudPath(path) && !isListedLocalFile(name)) return undefined;
  return path === `${root.replace(/\/+$/, "")}/${name}` ? name : undefined;
};

const snipsSourceForPath = (path?: string): SnipsLayerSource =>
  path ? (cloudProviderFromPath(path) ?? "local") : "local";

const isMarkdownDoc = (kind: DocKind, path?: string): boolean =>
  !isConfigKind(kind) && !!path && languageForPath(path) === "markdown";

const autoSaveFor = (
  { autoSave, autoSaveDelay }: Settings,
  kind: DocKind,
  path?: string,
): AutoSave => ({
  autoSave,
  autoSaveDelay:
    kind === "cloud" || (path ? isCloudPath(path) : false)
      ? Math.max(autoSaveDelay, CLOUD_MIN_AUTOSAVE_MS)
      : autoSaveDelay,
});

// Lucide "settings" icon (ISC license).
const CogIcon = () => (
  <svg
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    <path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z" />
    <circle cx="12" cy="12" r="3" />
  </svg>
);

// Lucide "circle-help" icon (ISC license).
const HelpIcon = () => (
  <svg
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    <circle cx="12" cy="12" r="10" />
    <path d="M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3" />
    <path d="M12 17h.01" />
  </svg>
);

// Lucide "cloud" icon (ISC license).
const CloudIcon = () => (
  <svg
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    <path d="M17.5 19H9a7 7 0 1 1 6.71-9h1.79a4.5 4.5 0 1 1 0 9Z" />
  </svg>
);

/** What the cloud button shows and says: the sign-in state, or once connected the workspace. */
const cloudButton = (
  status: CloudStatus,
  workspace: Workspace,
  syncing: boolean,
  provider?: CloudProvider,
  shortcut?: string,
) => {
  const name = cloudLabel(provider);
  const suffix = shortcut ? ` (${shortcut})` : "";
  if (status === "connecting") {
    return {
      state: "connecting",
      label: `signing in to ${name}: finish in the browser (click to start over)`,
    };
  }
  if (status !== "connected") return { state: "disconnected", label: `connect ${name}` };
  if (syncing) {
    return {
      state: workspace === "cloud" ? "cloud" : "local",
      label: `syncing with ${name}…`,
    };
  }
  return workspace === "cloud"
    ? { state: "cloud", label: `back to the local file${suffix}` }
    : { state: "local", label: `open the ${name} file${suffix}` };
};

const EMPTY_COMMANDS: PaletteCommand[] = [];
const EMPTY_SYMBOL_SNAPSHOT = { path: "", text: "" };

/** Self-contained relative save timestamp so its 15s tick doesn't re-render the whole App (and pauses when hidden). */
function SaveStatus({
  syncing,
  provider,
  lastSavedAt,
  dirty,
  withHelp,
}: {
  syncing: boolean;
  provider?: CloudProvider;
  lastSavedAt?: number;
  dirty: boolean;
  withHelp: boolean;
}) {
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    if (lastSavedAt === undefined) return;
    setNowMs(Date.now());
    let timer: ReturnType<typeof setInterval> | undefined;
    const start = () => {
      if (timer || document.hidden) return;
      timer = setInterval(() => setNowMs(Date.now()), 15_000);
    };
    const stop = () => {
      if (!timer) return;
      clearInterval(timer);
      timer = undefined;
    };
    const onVisibility = () => {
      if (document.hidden) stop();
      else {
        setNowMs(Date.now());
        start();
      }
    };
    start();
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      stop();
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [lastSavedAt]);

  const text = syncing
    ? "syncing…"
    : lastSavedAt !== undefined
      ? dirty
        ? `unsaved · ${formatTimeAgo(lastSavedAt, nowMs)}`
        : `saved ${formatTimeAgo(lastSavedAt, nowMs)}`
      : undefined;
  if (!text) return null;
  const title = syncing
    ? `syncing with ${cloudLabel(provider)}…`
    : lastSavedAt !== undefined
      ? `${dirty ? "unsaved edits — last" : "last"} saved ${new Date(lastSavedAt).toLocaleString()}`
      : undefined;

  return (
    <span
      className={syncing ? "save-status syncing" : dirty ? "save-status dirty" : "save-status"}
      data-with-help={withHelp ? "" : undefined}
      title={title}
    >
      {text}
    </span>
  );
}

function App() {
  const editorEl = useRef<HTMLDivElement>(null);
  const editor = useRef<ScratchEditor | null>(null);
  // The open document's kind and path, for handlers; `kind` and `shownFilePath` mirror them for rendering.
  const kindRef = useRef<DocKind>("local");
  const shownPath = useRef<string>(undefined);
  const [promptSource, setPromptSource] = useState<string>();
  const [tableSource, setTableSource] = useState<string>();
  const tableInput = useRef<TableInput>(null);
  const finishTableInput = () => tableInput.current?.commit() ?? true;
  const closeTable = () => {
    if (!finishTableInput()) return;
    setTableSource(undefined);
    requestAnimationFrame(() => editor.current?.focus());
  };
  const [shownFilePath, setShownFilePath] = useState<string>();
  const settingsRef = useRef<Settings>(undefined);
  const [appIcon, setAppIcon] = useState<AppIcon>("primary");
  const keybindingsRef = useRef<Keybindings>(DEFAULT_KEYBINDINGS);
  const [keybindings, setKeybindings] = useState<Keybindings>(DEFAULT_KEYBINDINGS);
  const snipsRef = useRef<SnipsMap>({});
  /** Where Cmd+, goes back to and what the cloud button switches away from. */
  const workspaceRef = useRef<Workspace>("local");
  /** Each workspace's file last shown, to keep it if it has unsaved edits. */
  const lastPath = useRef<Partial<Record<Workspace, string>>>({});
  const cloudRef = useRef<CloudStatus>("off");
  const cloudProviderRef = useRef<CloudProvider | undefined>(undefined);
  /** The cloud was clicked (or chosen in palette) while disconnected: open it once signed in. */
  const openCloudWhenConnected = useRef<CloudProvider | boolean>(false);
  const switching = useRef(false);
  const renaming = useRef(false);
  const switchPending = useRef<Promise<void>>(Promise.resolve());
  const queuedSwitchRef = useRef<
    | {
        next: DocKind;
        filename?: string;
        provider?: CloudProvider;
        path?: string;
        snipsSource?: SnipsLayerSource;
      }
    | undefined
  >(undefined);
  const closingRef = useRef(false);
  const hidingRef = useRef(false);
  const hidePending = useRef<Promise<void>>(Promise.resolve());
  const [closing, setClosing] = useState(false);
  const settingsPath = useRef<string>(undefined);
  const keybindingsFilePathRef = useRef<string>(undefined);
  const [kind, setKind] = useState<DocKind>("local");
  const [workspace, setWorkspace] = useState<Workspace>("local");
  const [cloud, setCloud] = useState<CloudStatus>("off");
  const [cloudProvider, setCloudProvider] = useState<CloudProvider>();
  const cloudOpsRef = useRef(0);
  const [cloudBusy, setCloudBusy] = useState(false);
  const [pendingCloudChange, setPendingCloudChange] = useState<CloudChange>();
  const lastSavedRef = useRef(new Map<string, number>());
  const [lastSavedAt, setLastSavedAt] = useState<number>();
  const [shownDirty, setShownDirty] = useState(false);
  const [error, setError] = useState<string>();
  const errorRef = useRef(error);
  errorRef.current = error;
  const [toast, setToast] = useState<string>();
  const [updateState, setUpdateState] = useState<UpdateState>();
  const updateStateRef = useRef<UpdateState | undefined>(undefined);
  updateStateRef.current = updateState;
  const [updateDismissed, setUpdateDismissed] = useState(false);
  const toastTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const [selectionStats, setSelectionStats] = useState<string>();
  const [jumpStatus, setJumpStatus] = useState<JumpStatus | null>(null);
  const [fatal, setFatal] = useState<string>();
  const [paletteMode, setPaletteMode] = useState<PaletteInitialMode | "template" | null>(null);
  const paletteModeRef = useRef<PaletteInitialMode | "template" | null>(null);
  paletteModeRef.current = paletteMode;
  const [themeOpen, setThemeOpen] = useState(false);
  const themeOpenRef = useRef(false);
  themeOpenRef.current = themeOpen;
  const [previewOpen, setPreviewOpen] = useState(false);
  const previewOpenRef = useRef(false);
  previewOpenRef.current = previewOpen;
  const [previewFull, setPreviewFull] = useState(true);
  const [sidebarWidth, setSidebarWidth] = useState<number>();
  const [previewWidthPct, setPreviewWidthPct] = useState(50);
  const [previewDocument, setPreviewDocument] = useState(0);
  const [symbolSnapshot, setSymbolSnapshot] = useState<{ path: string; text: string }>(
    EMPTY_SYMBOL_SNAPSHOT,
  );
  const zoomDeltaRef = useRef(0);
  const wordWrapOverrideRef = useRef<boolean | undefined>(undefined);
  const [wordWrapActive, setWordWrapActive] = useState(true);
  const checkSeqRef = useRef(0);
  const appearanceSeqRef = useRef(0);
  /** Last Markdown fence index run per document, for runOnSave while output is open. */
  const lastFenceIndexRef = useRef(new Map<string, number>());
  const [paletteFiles, setPaletteFiles] = useState<string[]>([]);
  const [taskToAdd, setTaskToAdd] = useState<string>();
  const [paletteLoading, setPaletteLoading] = useState(false);
  const [workspaceRoot, setWorkspaceRoot] = useState<string>();
  const workspaceRootRef = useRef<string | undefined>(undefined);
  const [taskLists, setTaskLists] = useState<TaskList[]>([]);
  const taskListsRef = useRef<TaskList[]>([]);
  taskListsRef.current = taskLists;
  const taskLoadedKeyRef = useRef<string | undefined>(undefined);
  const tasksSeqRef = useRef(0);
  const paletteFilesSeqRef = useRef(0);
  const toggleSeqRef = useRef(new Map<string, number>());
  const [taskLoading, setTaskLoading] = useState(false);
  const templateListWrites = useRef(new Set<Promise<void>>());
  const [templateRequest, setTemplateRequest] = useState<TemplateRequest>();
  const [taskTemplates, setTaskTemplates] = useState<string[]>();
  const [taskSidebarOpen, setTaskSidebarOpen] = useState(false);
  const taskSidebarOpenRef = useRef(false);
  taskSidebarOpenRef.current = taskSidebarOpen;
  const [httpSource, setHttpSource] = useState<string>();
  const [httpHistory, setHttpHistory] = useState<HttpEntry[]>([]);
  const httpSend = useRef<HTMLButtonElement>(null);
  const [sketchSource, setSketch] = useState<SketchDocument | EditorText>();
  const sketch = useMemo(() => {
    if (!sketchSource || "layers" in sketchSource) return sketchSource;
    return readSketch(sketchSource.toString());
  }, [sketchSource]);
  const [sketchGrid, setSketchGrid] = useState(true);
  const lastSketch = useRef(new Map<string, string>());
  const [sidebarTab, setSidebarTab] = useState<SidebarTab>("tasks");
  const sidebarTabRef = useRef<SidebarTab>("tasks");
  sidebarTabRef.current = sidebarTab;
  const [explorerFiles, setExplorerFiles] = useState<string[]>([]);
  const explorerFilesRef = useRef(explorerFiles);
  explorerFilesRef.current = explorerFiles;
  /** Requests listed under .http files in the explorer, by full path. */
  const [httpRequests, setHttpRequests] = useState<Record<string, HttpSummary[]>>({});
  const httpRequestsRef = useRef(httpRequests);
  httpRequestsRef.current = httpRequests;
  /** The explorer key whose requests are loaded. Hidden explorers don't download cloud files. */
  const httpLoadedKeyRef = useRef<string>(undefined);
  const [explorerLoading, setExplorerLoading] = useState(false);
  const explorerLoadedKeyRef = useRef<string | undefined>(undefined);
  const explorerSeqRef = useRef(0);
  // The key listener is installed once. Keep its snapshot in sync even for repeated keystrokes.
  const [expansion, setExpansion] = useState(emptyExpansion);
  const expansionRef = useRef(expansion);
  const treeWorkspace = useRef<string>(undefined);
  const updateExpansion = (next: TaskExpansion) => {
    expansionRef.current = next;
    setExpansion(next);
  };
  const pendingRow = useRef<TaskRow>(undefined);
  const [cursorLine, setCursorLine] = useState<number>();
  const cursorLineRef = useRef<number>(undefined);
  const selectTaskLine = (line?: number) => {
    cursorLineRef.current = line;
    setCursorLine(line);
  };
  const subtaskToggleSeqRef = useRef(new Map<string, number>());
  // Sidebar sub-task writes in flight per task: their optimistic state may still be undone.
  const subtaskWrites = useRef(new Map<string, number>());
  const creatingListsRef = useRef(new Set<string>());
  const queuedSwitchWaitersRef = useRef<Array<() => void>>([]);
  const sidebarUserToggledRef = useRef<boolean | null>(null);
  const [selectedSidebarList, setSelectedSidebarList] = useState<string>();
  const selectedSidebarListRef = useRef<string | undefined>(undefined);
  selectedSidebarListRef.current = selectedSidebarList;
  const taskFileAtListRootRef = useRef(false);
  const pendingFileListRef = useRef<TaskList | undefined>(undefined);
  const pendingFileTaskRef = useRef<Task | undefined>(undefined);
  const activeTaskListRef = useRef<TaskList | undefined>(undefined);
  const activeTaskRef = useRef<Task | undefined>(undefined);
  const taskContextRef = useRef<ReturnType<typeof parseTaskContext>>(undefined);
  const sidebarListRef = useRef<TaskList | undefined>(undefined);
  const lastTaskRelPathRef = useRef(new Map<string, string>());
  /** Per workspace, the last non-task file shown, absolute for external files. */
  const lastScratchFileRef = useRef(new Map<string, string>());
  const [outputHeight, setOutputHeight] = useState<number>();
  const runs = useRuns();
  const runsRef = useRef(runs);
  runsRef.current = runs;
  /** For handlers made in the first render: what kind/path the output panel currently shows. */
  const outputViewRef = useRef<{ kind: "run" | "check"; path: string } | undefined>(undefined);
  outputViewRef.current = runs.run ? { kind: runs.run.kind, path: runs.run.path } : undefined;

  /** Results of named Markdown blocks, for this window's lifetime. */
  const [blockResults] = useState(createBlockResults);
  useEffect(() => {
    const stopResults = onBlockResult(blockResults.settle);
    const stopExits = onRunExit(({ id }) => blockResults.finish(id));
    return () => {
      stopResults();
      stopExits();
    };
  }, [blockResults]);

  /** Run fences of the open document in order, collecting the named ones' results. */
  const runFences = (path: string, fences: readonly RunnableFence[], useCache = false) => {
    const { problem, due } = blockResults.plan(path, fences, useCache);
    setError(problem);
    if (problem) return;
    if (!due.length) return flash("all blocks are cached · run one to refresh it");
    const blocks = due.map(({ code, ext, lang, startLine, block }) => ({
      code,
      ext,
      lang,
      startLine,
      ...(block && { name: block.name }),
    }));
    let runId = 0;
    void runsRef.current
      .startAll(path, blocks, (id) => blockResults.begin(path, (runId = id), blocks))
      .then((started) => {
        if (!started) blockResults.finish(runId);
      });
  };

  /** Run one named block, whatever its cache says. */
  const runNamedBlock = (name: string) => {
    const path = shownPath.current;
    if (closingRef.current || !path || !editor.current) return;
    const named = findRunnableFences(editor.current.text()).filter((f) => f.block?.name === name);
    if (named.length) runFences(path, named);
    else setError(`#${name} can't run inside a list or quote: move it to the top level.`);
  };

  const flash = (message: string) => {
    setToast(message);
    clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(undefined), 1600);
  };

  const copyWithFeedback = (text: string) => {
    void copyText(text).then((ok) => {
      if (ok) flash(`copied · ${formatStats(text)}`);
      else setError("could not copy to clipboard.");
    });
  };

  const previewActions = useMemo(
    () => ({
      openLink: (url: string) => rpc.send.openExternal({ url }),
      copyCode: copyWithFeedback,
      loadImage: (name: string) =>
        rpc.request.loadPastedImage({ path: shownPath.current!, name }, { maxRequestTime: 60000 }),
      runCode: (code: string, ext: string, lang: string) => {
        const path = shownPath.current;
        if (!path) return;
        setError(undefined);
        void runsRef.current.start(path, code, { ext, name: `${fileName(path)} (${lang})` });
      },
      dynamic: {
        get: (name: string) =>
          shownPath.current ? blockResults.get(shownPath.current, name) : undefined,
        subscribe: blockResults.subscribe,
        run: runNamedBlock,
        openLink: (url: string) => rpc.send.openExternal({ url }),
      },
    }),
    [],
  );

  const closePreview = () => {
    previewOpenRef.current = false;
    setPreviewOpen(false);
  };

  const effectiveOptions = (base: EditorOptions): EditorOptions => {
    const wordWrap = wordWrapOverrideRef.current ?? base.wordWrap;
    if (!zoomDeltaRef.current) return wordWrap === base.wordWrap ? base : { ...base, wordWrap };
    const min = Math.min(8, base.fontSize);
    const max = Math.max(48, base.fontSize);
    const fontSize = Math.max(
      min,
      Math.min(max, Math.round((base.fontSize + zoomDeltaRef.current) * 10) / 10),
    );
    const lineHeight = Math.max(8, Math.round(base.lineHeight * (fontSize / base.fontSize)));
    return { ...base, fontSize, lineHeight, wordWrap };
  };

  const toggleWordWrap = () => {
    const base = settingsRef.current?.editor;
    if (!base || !editor.current) return;
    const current = wordWrapOverrideRef.current ?? base.wordWrap;
    const nextWrap = !current;
    wordWrapOverrideRef.current = nextWrap;
    setWordWrapActive(nextWrap);
    void editor.current.setOptions(effectiveOptions(base));
    flash(nextWrap ? "word wrap on" : "word wrap off");
  };

  const applyZoom = (delta: number | "reset") => {
    const base = settingsRef.current?.editor;
    if (!base || !editor.current) return;
    const min = Math.min(8, base.fontSize);
    const max = Math.max(48, base.fontSize);
    const nextSize =
      delta === "reset"
        ? base.fontSize
        : Math.max(
            min,
            Math.min(max, Math.round((base.fontSize + zoomDeltaRef.current + delta) * 10) / 10),
          );
    zoomDeltaRef.current = Math.round((nextSize - base.fontSize) * 10) / 10;
    const next = effectiveOptions(base);
    void editor.current.setOptions(next);
    flash(
      delta === "reset" ? `font size reset (${next.fontSize} px)` : `font size ${next.fontSize} px`,
    );
  };

  /** settings.runOnSave: run the text just written (including Markdown embeds). */
  const runAfterSave = (path: string, content: string, cursor: number) => {
    if (closingRef.current) return;
    const when = settingsRef.current?.runOnSave;
    if (!when) return;
    if (
      when === "outputOpen" &&
      (outputViewRef.current?.kind !== "run" || outputViewRef.current.path !== path)
    ) {
      return;
    }
    if (path !== shownPath.current || isConfigKind(kindRef.current)) {
      return;
    }
    const target = resolveRunnableTarget(
      path,
      content,
      cursor,
      lastFenceIndexRef.current.get(path),
    );
    // Named blocks only run when asked to.
    if (!target || target.block) return;
    if (target.fenceIndex !== undefined) lastFenceIndexRef.current.set(path, target.fenceIndex);
    void runs.start(
      path,
      target.code,
      target.ext ? { ext: target.ext, name: `${fileName(path)} (${target.lang})` } : undefined,
    );
  };

  const withCloudOp = <T,>(isCloud: boolean, fn: () => Promise<T>): Promise<T> => {
    if (!isCloud) return fn();
    cloudOpsRef.current += 1;
    setCloudBusy(true);
    return fn().finally(() => {
      cloudOpsRef.current = Math.max(0, cloudOpsRef.current - 1);
      if (cloudOpsRef.current === 0) setCloudBusy(false);
    });
  };

  const [saver] = useState(() =>
    createSaver({
      write: async (path, content, manual) => {
        const isCloud = isCloudPath(path);
        const cursorAtSave = path === shownPath.current ? (editor.current?.cursorOffset() ?? 0) : 0;
        const { saved } = await withCloudOp(isCloud, () =>
          rpc.request.save({ path, content, manual }),
        );
        if (saved) {
          const savedAt = Date.now();
          lastSavedRef.current.set(path, savedAt);
          if (path === shownPath.current) setLastSavedAt(savedAt);
          // Written over the cloud change: its notice is done.
          setError((shown) => (shown === cloudChangedNotice(path) ? undefined : shown));
          setPendingCloudChange((pending) => (pending?.path === path ? undefined : pending));
          runAfterSave(path, content, cursorAtSave);
        }
        return saved;
      },
      onDirty: (dirty) => {
        setShownDirty(dirty);
        rpc.send.dirty({ dirty });
      },
      onError: (message) => {
        rpc.send.log({ level: "error", message });
        setError(message);
      },
    }),
  );

  const saveShown = () => {
    if (closingRef.current || hidingRef.current || !finishTableInput()) return;
    finishSketchInput();
    void saver.save(true);
  };

  const runEditorCommand = (id: string) => {
    if (finishTableInput()) editor.current?.runCommand(id);
  };

  const setCloudStatus = (status: CloudStatus) => {
    cloudRef.current = status;
    setCloud(status);
  };

  const setActiveCloudProvider = (provider?: CloudProvider) => {
    cloudProviderRef.current = provider;
    setCloudProvider(provider);
  };

  const retainDocuments = () => {
    // Also retain the CLI file while viewing tasks so the backend can reopen it.
    const localScratch = lastScratchFileRef.current.get("local");
    // The saver also preserves dirty documents and pending saves.
    const paths = [
      shownPath.current,
      ...Object.values(lastPath.current),
      localScratch?.startsWith("/") ? localScratch : undefined,
    ].filter((path): path is string => path !== undefined);
    const retained = saver.retain(paths);
    const kept = new Set(retained);
    if (shownPath.current) blockResults.visit(shownPath.current);
    for (const path of lastFenceIndexRef.current.keys()) {
      if (!kept.has(path)) lastFenceIndexRef.current.delete(path);
    }
    for (const path of lastSavedRef.current.keys()) {
      if (!kept.has(path)) lastSavedRef.current.delete(path);
    }
    editor.current?.retain([...retained, ...lastSketch.current.values()]);
    forgetLanguageExtensions((path) => !kept.has(path));
    rpc.send.retainDocuments({ paths: retained });
  };

  const overlayDirtyTaskState = (lists: TaskList[]): TaskList[] => {
    const activePath = shownPath.current;
    if (!activePath || !editor.current || !saver.isDirty(activePath)) return lists;
    const ctx = parseTaskContext(activePath, workspaceRootRef.current);
    return ctx ? (taskEdit(ctx, editor.current.text, lists)?.(lists) ?? lists) : lists;
  };

  const refreshTasks = async (
    target: Workspace = workspaceRef.current,
    provider: CloudProvider | undefined = target === "cloud" ? cloudProviderRef.current : undefined,
  ): Promise<TaskList[]> => {
    const seq = ++tasksSeqRef.current;
    const targetKey = workspaceCacheKey(target, provider, workspaceRootRef.current);
    setTaskLoading(true);
    try {
      const { lists: stored } = await withCloudOp(target === "cloud", () =>
        rpc.request.listTasks({
          kind: target,
          ...(provider && { provider }),
        }),
      );
      const lists = navigableTaskLists(stored);
      const currentKey = workspaceCacheKey(
        workspaceRef.current,
        workspaceRef.current === "cloud" ? cloudProviderRef.current : undefined,
        workspaceRootRef.current,
      );
      if (seq !== tasksSeqRef.current || targetKey !== currentKey) return lists;
      const merged = overlayDirtyTaskState(lists);
      taskLoadedKeyRef.current = targetKey;
      taskListsRef.current = merged;
      setTaskLists(merged);
      return merged;
    } catch {
      if (seq === tasksSeqRef.current && taskLoadedKeyRef.current !== targetKey) {
        taskListsRef.current = [];
        setTaskLists([]);
      }
      return [];
    } finally {
      if (seq === tasksSeqRef.current) setTaskLoading(false);
    }
  };

  /** Show the text of the open .http file in the playground and its requests in the explorer. */
  const showHttp = (path: string) => {
    const source = isHttp(path) ? editor.current?.text() : undefined;
    setHttpSource(source);
    // Keep the last valid list during an incomplete edit.
    const requests = source === undefined ? undefined : summarizeHttp(source);
    if (requests) setHttpRequests((old) => ({ ...old, [path]: requests }));
  };

  /** Load after the file list, which shouldn't wait for cloud downloads. */
  const loadHttpRequests = async (
    names: string[],
    kind: Workspace,
    provider: CloudProvider | undefined,
  ) => {
    const files = names.filter(isHttp);
    const root = workspaceRootRef.current?.replace(/\/+$/, "");
    const seq = explorerSeqRef.current;
    const before = httpRequestsRef.current;
    httpLoadedKeyRef.current = workspaceCacheKey(kind, provider, workspaceRootRef.current);
    if (!files.length || !root) return;
    try {
      const { requests } = await rpc.request.listHttpRequests(
        { kind, files, ...(provider && { provider }) },
        { maxRequestTime: 60_000 },
      );
      if (seq !== explorerSeqRef.current) return;
      setHttpRequests((old) => {
        const next = { ...old };
        for (const [name, found] of Object.entries(requests)) {
          const path = `${root}/${name}`;
          // An open or unsaved buffer, or one edited during this load, is newer than what was read.
          const newer =
            path === shownPath.current || saver.isDirty(path) || old[path] !== before[path];
          if (!newer || !old[path]) next[path] = found;
        }
        return next;
      });
    } catch {
      // The files stay listed without their requests. Try again when the tab is next selected.
      if (seq === explorerSeqRef.current) httpLoadedKeyRef.current = undefined;
    }
  };

  const refreshExplorerFiles = async (
    target: Workspace = workspaceRef.current,
    provider: CloudProvider | undefined = target === "cloud" ? cloudProviderRef.current : undefined,
  ): Promise<string[]> => {
    const seq = ++explorerSeqRef.current;
    const targetKey = workspaceCacheKey(target, provider, workspaceRootRef.current);
    setExplorerLoading(true);
    try {
      const { files: stored } = await withCloudOp(target === "cloud", () =>
        rpc.request.listFiles({
          kind: target,
          ...(provider && { provider }),
        }),
      );
      const files = stored.filter(isNavigableFile);
      const currentKey = workspaceCacheKey(
        workspaceRef.current,
        workspaceRef.current === "cloud" ? cloudProviderRef.current : undefined,
        workspaceRootRef.current,
      );
      if (seq !== explorerSeqRef.current || targetKey !== currentKey) return files;
      explorerLoadedKeyRef.current = targetKey;
      const current = workspaceFileName(shownPath.current, workspaceRootRef.current);
      const listed =
        current && isSketch(current) && !files.includes(current) ? [current, ...files] : files;
      setExplorerFiles(listed);
      httpLoadedKeyRef.current = undefined;
      if (
        taskSidebarOpenRef.current &&
        (sidebarTabRef.current === "files" || isConfigKind(kindRef.current))
      )
        void loadHttpRequests(files, target, provider);
      return listed;
    } catch {
      if (seq === explorerSeqRef.current && explorerLoadedKeyRef.current !== targetKey) {
        setExplorerFiles([]);
      }
      return [];
    } finally {
      if (seq === explorerSeqRef.current) setExplorerLoading(false);
    }
  };

  const rememberFile = (
    path: string,
    root: string | undefined,
    target: Workspace,
    provider?: CloudProvider,
  ) => {
    const rel = scratchFilePath(path, root);
    if (!isSketch(rel)) lastScratchFileRef.current.set(workspaceKey(target, provider), rel);
    else if (!rel.includes("/"))
      lastSketch.current.set(workspaceCacheKey(target, provider, root), path);
  };

  const show = async ({
    doc,
    workspaceRoot: nextRoot,
    settings,
    keybindings: nextKb,
    keybindingsError,
    snips: nextSnips,
    snipsError,
    error,
    notice,
    cloud,
    cloudChange,
  }: Opened) => {
    if (doc.kind === "settings") {
      settingsPath.current = doc.path;
    } else if (doc.kind === "keybindings") {
      keybindingsFilePathRef.current = doc.path;
    }
    setPromptSource(undefined);
    setTableSource(undefined);
    kindRef.current = doc.kind;
    setKind(doc.kind);
    shownPath.current = doc.path;
    setShownFilePath(doc.path);
    if (nextRoot) {
      workspaceRootRef.current = nextRoot;
      setWorkspaceRoot(nextRoot);
    }
    settingsRef.current = settings;
    setAppIcon(settings.appIcon);
    configureLanguageServer(settings.editor);
    applyAppearance(settings);
    keybindingsRef.current = nextKb;
    setKeybindings(nextKb);
    if (nextSnips) snipsRef.current = nextSnips;
    setWordWrapActive(wordWrapOverrideRef.current ?? settings.editor.wordWrap);
    if (doc.kind === "local" || doc.kind === "cloud") {
      workspaceRef.current = doc.kind;
      setWorkspace(doc.kind);
      lastPath.current[doc.kind] = doc.path;
    }
    const preserveCloud =
      isConfigKind(doc.kind) &&
      cloudProviderRef.current !== undefined &&
      cloudProviderRef.current !== cloud.provider;
    const nextProvider =
      doc.kind === "cloud"
        ? (cloudProviderFromPath(doc.path) ?? cloud.provider)
        : preserveCloud
          ? cloudProviderRef.current
          : cloud.provider;
    if (!preserveCloud) setCloudStatus(cloud.status);
    setActiveCloudProvider(nextProvider);
    setError(notice ?? error ?? keybindingsError ?? snipsError ?? cloud.error);
    setPendingCloudChange(cloudChange);
    saver.configure(autoSaveFor(settings, doc.kind, doc.path));
    // Unsaved text from before a switch wins over the file's.
    const content = saver.show(doc.path, doc.content);
    if (
      doc.lastModifiedMs !== undefined &&
      (!lastSavedRef.current.has(doc.path) || !saver.isDirty(doc.path))
    ) {
      lastSavedRef.current.set(doc.path, doc.lastModifiedMs);
    }
    setLastSavedAt(lastSavedRef.current.get(doc.path));
    if (editor.current) {
      editor.current.open(doc.path, content, doc.kind);
      editor.current.setKeybindings(nextKb);
      if (nextSnips) editor.current.setSnips(nextSnips);
    } else {
      if (!editorEl.current) return;
      editor.current = await createEditor(
        editorEl.current,
        { path: doc.path, content, kind: doc.kind },
        effectiveOptions(settings.editor),
        settings.theme,
        nextKb,
        {
          languageServer: languageServerFor,
          change: (changedPath, src, next) => {
            saver.change(changedPath, src);
            if (changedPath === shownPath.current && /\.(json|csv)$/i.test(changedPath)) {
              setTableSource((old) => (old === undefined ? undefined : src.text()));
            }
            if (changedPath === shownPath.current && isHttp(changedPath)) showHttp(changedPath);
            if (changedPath === shownPath.current && isSketch(changedPath)) setSketch(next);
            // Live-sync `- [ ]` / `- [x]` checkboxes when editing `<list>.md` or `<task>.md` directly.
            const ctx = parseTaskContext(changedPath, workspaceRootRef.current);
            const update = ctx && taskEdit(ctx, src.text, taskListsRef.current);
            if (update) setTaskLists(update);
          },
          save: saveShown,
          selection: (selected) => {
            setSelectionStats(selected ? formatStats(selected, true) : undefined);
          },
          cursorLine: (line) => {
            const ctx = parseTaskContext(shownPath.current, workspaceRootRef.current);
            if (ctx?.taskName) selectTaskLine(line);
          },
          formatError: (message) => setError(message),
          jumpStatus: (status) => setJumpStatus(status),
          openLink: (url) => rpc.send.openExternal({ url }),
        },
        undefined,
        snipsRef.current,
      );
    }
    // Settings saved while the editor was being created: apply the latest.
    const latest = settingsRef.current;
    if (latest && latest !== settings) {
      editor.current.setTheme(latest.theme);
      void editor.current.setOptions(effectiveOptions(latest.editor));
    }
    saver.track(doc.path, editor.current.source());
    showHttp(doc.path);
    setSketch(isSketch(doc.path) ? readSketch(content) : undefined);
    if (previewOpenRef.current) setPreviewDocument((n) => n + 1);
    if (doc.kind === "local" || doc.kind === "cloud") {
      const wsProvider = doc.kind === "cloud" ? nextProvider : undefined;
      const resolvedRoot = nextRoot ?? workspaceRootRef.current;
      const wsKey = workspaceKey(doc.kind, wsProvider);
      const cacheKey = workspaceCacheKey(doc.kind, wsProvider, resolvedRoot);
      if (taskLoadedKeyRef.current !== undefined && taskLoadedKeyRef.current !== cacheKey) {
        taskLoadedKeyRef.current = undefined;
        taskListsRef.current = [];
        setTaskLists([]);
      }
      if (explorerLoadedKeyRef.current !== undefined && explorerLoadedKeyRef.current !== cacheKey) {
        explorerLoadedKeyRef.current = undefined;
        setExplorerFiles([]);
      }
      if (treeWorkspace.current !== cacheKey) {
        treeWorkspace.current = cacheKey;
        updateExpansion(emptyExpansion());
      }
      const taskCtx = parseTaskContext(doc.path, resolvedRoot);
      if (taskCtx) {
        lastTaskRelPathRef.current.set(wsKey, taskCtx.relPath);
        setSelectedSidebarList(taskCtx.listName);
        // Opening a file directly reveals it. Stepping through the tree must preserve its folds.
        if (!pendingRow.current) {
          selectTaskLine();
          let next = setExpanded(expansionRef.current, "lists", taskCtx.listName, true);
          if (taskCtx.taskName)
            next = setExpanded(next, "tasks", `${taskCtx.listName}/${taskCtx.taskName}`, true);
          else if (
            taskCtx.relPath !==
            (taskListsRef.current.find((l) => l.name === taskCtx.listName)?.mainFile ??
              taskListMainRelPath(taskCtx.listName))
          )
            next = setExpanded(next, "files", taskCtx.listName, true);
          updateExpansion(next);
        }
        if (sidebarUserToggledRef.current === null) {
          setSidebarTab("tasks");
          setTaskSidebarOpen(true);
        }
        // Only re-fetch task lists when switching workspace/provider or opening an unknown list.
        if (
          taskLoadedKeyRef.current !== cacheKey ||
          !taskListsRef.current.some((l) => l.name === taskCtx.listName)
        ) {
          void refreshTasks(doc.kind, wsProvider);
        }
        if (
          taskSidebarOpenRef.current &&
          sidebarTabRef.current !== "tasks" &&
          explorerLoadedKeyRef.current !== cacheKey
        ) {
          void refreshExplorerFiles(doc.kind, wsProvider);
        }
      } else {
        const openedName = fileName(doc.path);
        const openedRel = scratchFilePath(doc.path, resolvedRoot);
        rememberFile(doc.path, resolvedRoot, doc.kind, wsProvider);
        // The explorer lists the workspace root only.
        setExplorerFiles((prev) =>
          explorerLoadedKeyRef.current === cacheKey &&
          openedRel === openedName &&
          !openedName.startsWith(".") &&
          isNavigableFile(openedName) &&
          !prev.includes(openedName)
            ? [openedName, ...prev]
            : prev,
        );
        if (
          taskSidebarOpenRef.current &&
          sidebarTabRef.current === "tasks" &&
          taskLoadedKeyRef.current !== cacheKey
        ) {
          void refreshTasks(doc.kind, wsProvider);
        }
        if (
          taskSidebarOpenRef.current &&
          sidebarTabRef.current !== "tasks" &&
          explorerLoadedKeyRef.current !== cacheKey
        ) {
          void refreshExplorerFiles(doc.kind, wsProvider);
        }
      }
    }
    retainDocuments();
  };

  const dismissPalette = () => {
    paletteModeRef.current = null;
    setPaletteMode(null);
    setTaskToAdd(undefined);
    setSymbolSnapshot(EMPTY_SYMBOL_SNAPSHOT);
  };

  const closePalette = () => {
    pendingFileListRef.current = undefined;
    pendingFileTaskRef.current = undefined;
    taskFileAtListRootRef.current = false;
    dismissPalette();
  };

  const prepareOpen = async () => {
    await saver.autoSaveNow();
    // A closed list must finish its checkbox write before it can become an editor buffer.
    await Promise.allSettled(templateListWrites.current);
  };

  /** Open a workspace's file, settings.json, keybindings.json, or snips.json; a failed switch stays put. */
  const switchTo = (
    next: DocKind,
    filename?: string,
    provider?: CloudProvider,
    path?: string,
    snipsSource?: SnipsLayerSource,
  ): Promise<void> => {
    if (closingRef.current || hidingRef.current) return switchPending.current;
    if (switching.current) {
      queuedSwitchRef.current = { next, filename, provider, path, snipsSource };
      return new Promise<void>((resolve) => {
        queuedSwitchWaitersRef.current.push(resolve);
      });
    }
    const task = async () => {
      if (!finishTableInput()) return;
      finishSketchInput();
      switching.current = true;
      try {
        // Autosave on: land pending edits (and so settings changes) first.
        // Autosave off: nothing is written; unsaved edits stay in the editor.
        await prepareOpen();
        if (next === "snips") {
          const source = snipsSource ?? "local";
          const keep =
            source !== "local" &&
            saver
              .dirtyPaths()
              .some(
                (path) =>
                  path.startsWith(`${CLOUD_ROOT}/${source}/`) &&
                  !path.includes(`/${TASKS_DIR}/`) &&
                  fileName(path).toLowerCase() === SNIPS_FILENAME,
              );
          const opened = await withCloudOp(source !== "local", () =>
            rpc.request.openSnips({ source, keep }),
          );
          await show(opened);
          return;
        }
        const previous = isConfigKind(next) ? undefined : lastPath.current[next];
        const keep = path
          ? next === "cloud" &&
            saver.dirtyPaths().some((dirty) => isCloudPath(dirty) && dirty.endsWith(`/${path}`))
          : filename
            ? next === "cloud" &&
              saver.dirtyPaths().some((path) => isCloudPath(path) && fileName(path) === filename)
            : !!previous && saver.isDirty(previous);
        const opened = await withCloudOp(next === "cloud", () =>
          rpc.request.open({
            kind: next,
            keep,
            ...(filename && { filename }),
            ...(path && (path.startsWith("/") ? { localPath: path } : { relativePath: path })),
            ...(provider && { provider }),
          }),
        );
        await show(opened);
      } catch (err) {
        if (next === "snips") {
          setError(`could not open snips.json (${snipsSource ?? "local"}): ${errorMessage(err)}`);
        } else {
          setError(errorMessage(err));
        }
      } finally {
        switching.current = false;
        runQueuedSwitch();
      }
    };
    switchPending.current = task();
    return switchPending.current;
  };

  /** After a switch (or startup) ends: run the switch asked for meanwhile, then wake its waiters. */
  const runQueuedSwitch = () => {
    const queued = queuedSwitchRef.current;
    queuedSwitchRef.current = undefined;
    const waiters = queuedSwitchWaitersRef.current;
    queuedSwitchWaitersRef.current = [];
    if (queued && !closingRef.current) {
      void switchTo(
        queued.next,
        queued.filename,
        queued.provider,
        queued.path,
        queued.snipsSource,
      ).finally(() => {
        for (const done of waiters) done();
      });
    } else {
      for (const done of waiters) done();
      editor.current?.focus();
    }
  };

  const returnToWorkspace = () =>
    switchTo(
      workspaceRef.current,
      undefined,
      workspaceRef.current === "cloud" ? cloudProviderRef.current : undefined,
    );

  const switchCloudProvider = (provider: CloudProvider) => {
    if (closingRef.current || hidingRef.current) return;
    closePalette();
    closeThemes(true);
    if (switching.current) {
      queuedSwitchRef.current = { next: "cloud", provider };
      return;
    }
    if (
      provider === "gdrive" &&
      (cloudProviderRef.current !== "gdrive" || cloudRef.current !== "connected")
    ) {
      const task = async () => {
        if (!finishTableInput()) return;
        finishSketchInput();
        switching.current = true;
        try {
          await prepareOpen();
          const opened = await withCloudOp(true, () =>
            rpc.request.open({ kind: "cloud", provider: "gdrive" }),
          );
          await show(opened);
        } catch (err) {
          const msg = errorMessage(err);
          if (msg.includes("isn't signed in")) {
            openCloudWhenConnected.current = "gdrive";
            rpc.send.connectCloud({ provider: "gdrive" });
          } else {
            setError(msg);
          }
        } finally {
          switching.current = false;
          runQueuedSwitch();
        }
      };
      switchPending.current = task();
      return;
    }
    void switchTo("cloud", undefined, provider);
  };

  const renameShown = async (newFilename: string) => {
    if (closingRef.current || switching.current || renaming.current || !editor.current) return;
    const oldPath = shownPath.current;
    if (!oldPath) return;
    if (isConfigKind(kindRef.current)) {
      setError(`${fileName(oldPath)} cannot be renamed.`);
      return;
    }
    const trimmed = newFilename.trim();
    if (trimmed === fileName(oldPath)) {
      editor.current.focus();
      return;
    }
    if (!finishTableInput()) return;
    const isCloud = isCloudPath(oldPath);
    renaming.current = true;
    try {
      // Wait for any in-flight write to `oldPath` to finish before renaming on disk/cloud.
      await saver.flush();
      if (closingRef.current || shownPath.current !== oldPath) return;
      const { doc } = await withCloudOp(isCloud, () =>
        rpc.request.renameFile({ path: oldPath, newFilename: trimmed }),
      );
      if (closingRef.current || shownPath.current !== oldPath) return;
      setTableSource(undefined);
      blockResults.rename(oldPath, doc.path);
      editor.current.rename(oldPath, doc.path);
      setHttpRequests(({ [oldPath]: requests, ...rest }) =>
        requests && isHttp(doc.path) ? { ...rest, [doc.path]: requests } : rest,
      );
      showHttp(doc.path);
      setSketch(isSketch(doc.path) ? readSketch(editor.current.text()) : undefined);
      saver.rename(oldPath, doc.path, doc.content);
      const prevSaved = lastSavedRef.current.get(oldPath);
      lastSavedRef.current.delete(oldPath);
      const nextSaved = doc.lastModifiedMs ?? prevSaved ?? Date.now();
      lastSavedRef.current.set(doc.path, nextSaved);
      setLastSavedAt(nextSaved);
      shownPath.current = doc.path;
      setShownFilePath(doc.path);
      if (doc.kind === "local" || doc.kind === "cloud") lastPath.current[doc.kind] = doc.path;
      retainDocuments();
      if (parseTaskContext(doc.path, workspaceRootRef.current)) {
        void refreshTasks();
      } else {
        if (doc.kind === "local" || doc.kind === "cloud") {
          const key = workspaceCacheKey(
            doc.kind,
            cloudProviderFromPath(doc.path),
            workspaceRootRef.current,
          );
          if (lastSketch.current.get(key) === oldPath) lastSketch.current.delete(key);
          rememberFile(
            doc.path,
            workspaceRootRef.current,
            doc.kind,
            cloudProviderFromPath(doc.path),
          );
        }
        if (taskSidebarOpenRef.current && sidebarTabRef.current !== "tasks") {
          void refreshExplorerFiles();
        } else {
          explorerLoadedKeyRef.current = undefined;
        }
      }
      setError(undefined);
      flash(`renamed to ${fileName(doc.path)}`);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      renaming.current = false;
      editor.current?.focus();
    }
  };

  const activeTaskProvider = (): CloudProvider | undefined =>
    workspaceRef.current === "cloud" ? cloudProviderRef.current : undefined;

  /** The last non-task file of a workspace, or its default file. */
  const openLastScratch = (target: Workspace, provider?: CloudProvider) => {
    const rel = lastScratchFileRef.current.get(workspaceKey(target, provider));
    // A root file opens by name: relative paths can't start with "." (e.g. .scratch.ts).
    return rel?.includes("/")
      ? switchTo(target, undefined, provider, rel)
      : switchTo(target, rel ?? defaultScratchFilename(target), provider);
  };

  const defaultScratchFilename = (target: Workspace): string | undefined =>
    target === "cloud"
      ? (settingsRef.current?.cloud?.defaultFilename ?? settingsRef.current?.local.defaultFilename)
      : settingsRef.current?.local.defaultFilename;

  const openTaskRelPath = (relPath: string) => {
    void switchTo(workspaceRef.current, undefined, activeTaskProvider(), relPath);
  };

  const toggleExpanded = () => {
    const ctx = parseTaskContext(shownPath.current, workspaceRootRef.current);
    const listName = ctx?.listName ?? sidebarListRef.current?.name;
    if (!listName) return;
    const open = expansionRef.current;
    const task = ctx?.taskName && open.lists.has(listName) ? ctx.taskName : undefined;
    const section = task ? "tasks" : "lists";
    const key = task ? `${listName}/${task}` : listName;
    updateExpansion(setExpanded(open, section, key, !open[section].has(key)));
    selectTaskLine();
  };

  const navigate = async (step: 1 | -1) => {
    if (closingRef.current || isConfigKind(kindRef.current)) return;
    closePalette();
    closeThemes(true);
    const root = workspaceRootRef.current;
    const pending = pendingRow.current;
    const ctx = parseTaskContext(
      pending && root ? `${root.replace(/\/+$/, "")}/${pending.path}` : shownPath.current,
      root,
    );
    const browsing = taskSidebarOpenRef.current && sidebarTabRef.current === "tasks";
    if (ctx || browsing) {
      const current =
        ctx ??
        (sidebarListRef.current && {
          listName: sidebarListRef.current.name,
          relPath: sidebarListRef.current.mainFile,
        });
      if (!current) return;
      const next = adjacentTaskRow(
        taskListsRef.current,
        expansionRef.current,
        current,
        pending ? pending.line : cursorLineRef.current,
        step,
      );
      if (!next) return;
      pendingRow.current = next;
      if (pending || parseTaskContext(shownPath.current, root)?.relPath !== next.path) {
        await switchTo(workspaceRef.current, undefined, activeTaskProvider(), next.path);
      }
      if (pendingRow.current !== next) return;
      pendingRow.current = undefined;
      if (parseTaskContext(shownPath.current, workspaceRootRef.current)?.relPath !== next.path)
        return;
      // A task heading and its first checkbox may share both the file and line 1.
      if (next.line !== undefined) editor.current?.gotoLine(next.line);
      else if (next.path === current.relPath) editor.current?.gotoLine(1);
      selectTaskLine(next.line);
      return;
    }
    const target = workspaceRef.current;
    const provider = activeTaskProvider();
    const files =
      explorerLoadedKeyRef.current === workspaceCacheKey(target, provider, workspaceRootRef.current)
        ? explorerFilesRef.current
        : await refreshExplorerFiles(target, provider);
    const current = workspaceFileName(shownPath.current, workspaceRootRef.current);
    const index = current ? files.indexOf(current) : -1;
    const next = index === -1 ? files[0] : files[index + step];
    if (next && next !== current) openWorkspaceFile(next);
  };

  const openWorkspaceFile = (filename: string) => {
    const target = workspaceRef.current;
    const provider = activeTaskProvider();
    if (filename.toLowerCase() === SNIPS_FILENAME) {
      const source: SnipsLayerSource = target === "cloud" ? (provider ?? "r2") : "local";
      void switchTo("snips", undefined, undefined, undefined, source);
      return;
    }
    void switchTo(target, filename, provider);
  };

  const ensureSidebarData = (tab: SidebarTab) => {
    const target = workspaceRef.current;
    const provider = activeTaskProvider();
    const cacheKey = workspaceCacheKey(target, provider, workspaceRootRef.current);
    if (tab === "tasks") {
      if (taskLoadedKeyRef.current !== cacheKey) {
        void refreshTasks(target, provider);
      }
      return;
    }
    if (explorerLoadedKeyRef.current !== cacheKey) {
      void refreshExplorerFiles(target, provider);
    } else if (httpLoadedKeyRef.current !== cacheKey) {
      void loadHttpRequests(explorerFilesRef.current, target, provider);
    }
    // Load local tasks cheaply for the `tasks/ N` footer link; avoid eager cloud task scans when browsing Files.
    if (target === "local" && taskLoadedKeyRef.current !== cacheKey) {
      void refreshTasks(target, provider);
    }
  };

  const selectSidebarTab = (tab: SidebarTab) => {
    setSidebarTab(tab);
    sidebarTabRef.current = tab;
    ensureSidebarData(tab);
  };

  /**
   * view.toggleTasks: in a task file with the tasks sidebar open, close both
   * and return to scratch; otherwise open the tasks sidebar and the last task
   * file (or the selected/first list, or the task switcher when there is none).
   */
  const toggleTasks = async () => {
    if (closingRef.current) return;
    closePalette();
    closeThemes(true);
    const inTask =
      !isConfigKind(kindRef.current) &&
      !!parseTaskContext(shownPath.current, workspaceRootRef.current);
    if (inTask && taskSidebarOpenRef.current && sidebarTabRef.current === "tasks") {
      sidebarUserToggledRef.current = false;
      setTaskSidebarOpen(false);
      exitTaskView();
      return;
    }
    await openTasks();
  };

  /** Open the tasks sidebar and the last task file (or the selected/first list, or the switcher). */
  const openTasks = async () => {
    const inTask =
      !isConfigKind(kindRef.current) &&
      !!parseTaskContext(shownPath.current, workspaceRootRef.current);
    sidebarUserToggledRef.current = true;
    setSidebarTab("tasks");
    sidebarTabRef.current = "tasks";
    setTaskSidebarOpen(true);
    if (inTask) {
      ensureSidebarData("tasks");
      return;
    }
    const target = workspaceRef.current;
    const provider = activeTaskProvider();
    const wsKey = workspaceKey(target, provider);
    const lists =
      taskLoadedKeyRef.current === workspaceCacheKey(target, provider, workspaceRootRef.current)
        ? taskListsRef.current
        : await refreshTasks(target, provider);
    const lastRel = lastTaskRelPathRef.current.get(wsKey);
    const lastListName = lastRel?.split("/")[1];
    if (lastRel && lastListName && lists.some((l) => l.name === lastListName)) {
      await switchTo(target, undefined, provider, lastRel);
      return;
    }
    const preferred = lists.find((l) => l.name === selectedSidebarListRef.current) ?? lists[0];
    if (preferred) {
      await switchTo(target, undefined, provider, preferred.mainFile);
      return;
    }
    openPalette("tasks");
  };

  /** Carry out a `panqe` command in the window (see src/cli/panqe.ts). */
  const runCliAction = async (action: CliAction): Promise<{ error?: string }> => {
    if (action.action === "flush") {
      for (const path of action.paths) {
        if (saver.isDirty(path) && !(await saver.savePath(path, false))) {
          return { error: `couldn't save the unsaved edits to ${fileName(path)} first.` };
        }
      }
      return {};
    }
    // Startup (or another switch) first, so the workspace below is the current one.
    await switchPending.current;
    if (closingRef.current || hidingRef.current) return { error: "panqe is closing." };
    closePalette();
    closeThemes(true);
    setError(undefined);
    errorRef.current = undefined;
    // Let a failed switch's setError render before reading errorRef.
    const settled = () => new Promise((done) => setTimeout(done, 0));
    if (action.action === "config") {
      await switchTo(action.kind);
      await settled();
      return kindRef.current === action.kind && shownPath.current === action.path
        ? {}
        : { error: errorRef.current ?? `couldn't open ${action.path}.` };
    }
    const provider = action.kind === "cloud" ? action.provider : undefined;
    const inWorkspace = () =>
      !isConfigKind(kindRef.current) &&
      workspaceRef.current === action.kind &&
      (action.kind !== "cloud" || cloudProviderRef.current === provider);
    const failed = (fallback: string) => {
      const error = errorRef.current ?? fallback;
      if (provider === "gdrive" && error.includes("isn't signed in")) {
        // Sign in, then open Google Drive (as the provider switcher does).
        openCloudWhenConnected.current = "gdrive";
        rpc.send.connectCloud({ provider: "gdrive" });
        return {
          error:
            "Google Drive isn't signed in yet: finish signing in in panqe, then run this again.",
        };
      }
      return { error };
    };
    if (action.action === "open") {
      await switchTo(action.kind, undefined, provider, action.path);
      await settled();
      const opened = action.path.startsWith("/") ? action.path : fullPathForRel(action.path);
      return inWorkspace() && opened && shownPath.current === opened
        ? {}
        : failed(`couldn't open ${action.path}.`);
    }
    if (!inWorkspace()) {
      await switchTo(action.kind, undefined, provider);
      await settled();
      if (!inWorkspace()) return failed("couldn't switch the workspace.");
    }
    if (action.action === "tasks") await openTasks();
    return {};
  };

  const forgetEditorFiles = (match: (path: string) => boolean) => {
    editor.current?.forget(match);
    forgetLanguageExtensions(match);
    blockResults.forget(match);
  };

  /** Drop removed buffers, apply external edits and reload the workspace lists. */
  const applyWorkspaceChange = (change: WorkspaceChange) => {
    const removed = (p: string) =>
      change.removed.some((prefix) => p === prefix || p.startsWith(`${prefix}/`));
    const provider = change.kind === "cloud" ? change.provider : undefined;
    const wsKey = workspaceKey(change.kind, provider);
    const root = change.root.replace(/\/+$/, "");
    if (change.removed.length) {
      saver.forget(removed);
      forgetEditorFiles(removed);
      setHttpRequests((old) =>
        Object.fromEntries(Object.entries(old).filter(([path]) => !removed(path))),
      );
      setHttpHistory((old) => old.filter(({ path }) => !removed(path)));
      const previous = lastPath.current[change.kind];
      if (previous && removed(previous)) delete lastPath.current[change.kind];
      for (const p of lastSavedRef.current.keys()) if (removed(p)) lastSavedRef.current.delete(p);
      for (const p of lastFenceIndexRef.current.keys()) {
        if (removed(p)) lastFenceIndexRef.current.delete(p);
      }
      const lastTask = lastTaskRelPathRef.current.get(wsKey);
      if (lastTask && removed(`${root}/${lastTask}`)) lastTaskRelPathRef.current.delete(wsKey);
      const sketchKey = workspaceCacheKey(change.kind, provider, root);
      const drawing = lastSketch.current.get(sketchKey);
      if (drawing && removed(drawing)) lastSketch.current.delete(sketchKey);
      const lastScratch = lastScratchFileRef.current.get(wsKey);
      if (
        lastScratch &&
        removed(lastScratch.startsWith("/") ? lastScratch : `${root}/${lastScratch}`)
      )
        lastScratchFileRef.current.delete(wsKey);
    }
    for (const { path, content } of change.updated ?? []) {
      // panqe's own save, or no news.
      if (saver.isSaved(path, content)) continue;
      if (path === shownPath.current && isSketch(path)) finishSketchInput();
      if ((path === shownPath.current && !finishTableInput()) || saver.isDirty(path)) {
        setError(
          `${fileName(path)} changed on disk since your unsaved edits began. ⌘S overwrites it with your text.`,
        );
      } else if (path !== shownPath.current || editor.current?.text() !== content) {
        syncListMainBuffer(path, content);
      }
    }
    if (shownPath.current && removed(shownPath.current)) {
      // The shown file is gone (whatever its kind): open the last other file, or the default one.
      setShownDirty(false);
      void openLastScratch(change.kind, provider);
    }
    if (workspaceRef.current !== change.kind || activeTaskProvider() !== provider) return;
    void refreshTasks(change.kind, provider);
    void refreshExplorerFiles(change.kind, provider);
  };

  const exitSketch = () => {
    const target = workspaceRef.current;
    const provider = activeTaskProvider();
    const scratch =
      lastScratchFileRef.current.get(workspaceKey(target, provider)) ??
      defaultScratchFilename(target);
    if (scratch && scratch === workspaceFileName(shownPath.current, workspaceRootRef.current))
      return void hideCurrentView();
    void openLastScratch(target, provider);
  };

  const toggleSketch = () => {
    if (closingRef.current || hidingRef.current) return;
    closePalette();
    closeThemes(true);
    if (isSketch(shownPath.current)) return exitSketch();
    if (taskSidebarOpenRef.current) selectSidebarTab("files");
    const key = workspaceCacheKey(
      workspaceRef.current,
      activeTaskProvider(),
      workspaceRootRef.current,
    );
    openWorkspaceFile(fileName(lastSketch.current.get(key) ?? "scratch.sketch.svg"));
  };

  const toggleExplorerSidebar = () => {
    if (closingRef.current) return;
    closePalette();
    closeThemes(true);
    if (taskSidebarOpenRef.current && sidebarTabRef.current === "files") {
      sidebarUserToggledRef.current = false;
      setTaskSidebarOpen(false);
      return;
    }
    sidebarUserToggledRef.current = true;
    setTaskSidebarOpen(true);
    selectSidebarTab("files");
    // Files and tasks are separate views: leave a task file for the scratch file.
    if (
      !isConfigKind(kindRef.current) &&
      parseTaskContext(shownPath.current, workspaceRootRef.current)
    ) {
      exitTaskView();
    }
  };

  const handleOpenSubtask = async (task: Task, line: number) => {
    const targetFull = fullPathForRel(task.mainFile);
    if (!targetFull || shownPath.current !== targetFull) {
      await switchTo(workspaceRef.current, undefined, activeTaskProvider(), task.mainFile);
    }
    if (
      (targetFull && shownPath.current === targetFull) ||
      parseTaskContext(shownPath.current, workspaceRootRef.current)?.relPath === task.mainFile
    ) {
      editor.current?.gotoLine(line);
      selectTaskLine(line);
    }
  };

  const updateTaskSubtasksState = (listName: string, taskName: string, subtasks: Subtask[]) => {
    setTaskLists((prev) => {
      const next = prev.map((l) =>
        l.name !== listName
          ? l
          : {
              ...l,
              tasks: l.tasks.map((t) => (t.name !== taskName ? t : { ...t, subtasks })),
            },
      );
      taskListsRef.current = next;
      return next;
    });
  };

  const handleToggleSubtask = async (list: TaskList, task: Task, sub: Subtask) => {
    if (closingRef.current) return;
    const targetFull = fullPathForRel(task.mainFile);
    const applyInOpenEditor = () => {
      if (!editor.current || !targetFull) return false;
      const wasDirty = saver.isDirty(targetFull);
      const toggled = toggleSubtaskLineInMarkdown(editor.current.text(), sub.line, !sub.done);
      if (!toggled) {
        updateTaskSubtasksState(list.name, task.name, parseTaskSubtasks(editor.current.text()));
        return false;
      }
      editor.current.replace(toggled.content);
      if (!wasDirty) void saver.save(false);
      return true;
    };

    if (targetFull && shownPath.current === targetFull) {
      applyInOpenEditor();
      return;
    }
    // Preserve unsaved background edits by opening the dirty task file and editing in-memory.
    if (targetFull && saver.isDirty(targetFull)) {
      await switchTo(workspaceRef.current, undefined, activeTaskProvider(), task.mainFile);
      if (shownPath.current === targetFull) {
        applyInOpenEditor();
      }
      return;
    }

    const target = workspaceRef.current;
    const provider = activeTaskProvider();
    const expectedCacheKey = workspaceCacheKey(target, provider, workspaceRootRef.current);
    const key = `${expectedCacheKey}:${list.name}/${task.name}`;
    const seq = (subtaskToggleSeqRef.current.get(key) ?? 0) + 1;
    subtaskToggleSeqRef.current.set(key, seq);
    const optimistic = task.subtasks.map((item) =>
      item.line === sub.line ? { ...item, done: !sub.done } : item,
    );
    updateTaskSubtasksState(list.name, task.name, optimistic);

    subtaskWrites.current.set(key, (subtaskWrites.current.get(key) ?? 0) + 1);
    try {
      const result = await withCloudOp(target === "cloud", () =>
        rpc.request.toggleSubtask({
          kind: target,
          ...(provider && { provider }),
          relativePath: task.mainFile,
          line: sub.line,
          done: !sub.done,
        }),
      );
      const currentCacheKey = workspaceCacheKey(
        workspaceRef.current,
        activeTaskProvider(),
        workspaceRootRef.current,
      );
      if (currentCacheKey !== expectedCacheKey) return;
      syncListMainBuffer(result.path, result.content);
      if (subtaskToggleSeqRef.current.get(key) !== seq) return;
      updateTaskSubtasksState(list.name, task.name, result.subtasks);
    } catch (err) {
      const currentCacheKey = workspaceCacheKey(
        workspaceRef.current,
        activeTaskProvider(),
        workspaceRootRef.current,
      );
      if (currentCacheKey === expectedCacheKey && subtaskToggleSeqRef.current.get(key) === seq) {
        void refreshTasks(target, provider);
      }
      setError(errorMessage(err));
    } finally {
      const left = (subtaskWrites.current.get(key) ?? 1) - 1;
      if (left > 0) subtaskWrites.current.set(key, left);
      else subtaskWrites.current.delete(key);
    }
  };

  const handleQuickAddSubtask = async (list: TaskList, task: Task, text: string) => {
    if (closingRef.current) return;
    const clean = text.trim();
    if (!clean) return;
    const targetFull = fullPathForRel(task.mainFile);
    const applyInOpenEditor = () => {
      if (!editor.current || !targetFull) return false;
      const wasDirty = saver.isDirty(targetFull);
      const added = addSubtaskInMarkdown(editor.current.text(), clean);
      editor.current.replace(added.content);
      if (!wasDirty) void saver.save(false);
      return true;
    };

    if (targetFull && shownPath.current === targetFull) {
      applyInOpenEditor();
      return;
    }
    if (targetFull && saver.isDirty(targetFull)) {
      await switchTo(workspaceRef.current, undefined, activeTaskProvider(), task.mainFile);
      if (shownPath.current === targetFull) {
        applyInOpenEditor();
      }
      return;
    }

    const target = workspaceRef.current;
    const provider = activeTaskProvider();
    const expectedCacheKey = workspaceCacheKey(target, provider, workspaceRootRef.current);
    const key = `${expectedCacheKey}:${list.name}/${task.name}`;
    const seq = (subtaskToggleSeqRef.current.get(key) ?? 0) + 1;
    subtaskToggleSeqRef.current.set(key, seq);
    subtaskWrites.current.set(key, (subtaskWrites.current.get(key) ?? 0) + 1);
    try {
      const result = await withCloudOp(target === "cloud", () =>
        rpc.request.addSubtask({
          kind: target,
          ...(provider && { provider }),
          relativePath: task.mainFile,
          text: clean,
        }),
      );
      const currentCacheKey = workspaceCacheKey(
        workspaceRef.current,
        activeTaskProvider(),
        workspaceRootRef.current,
      );
      if (currentCacheKey !== expectedCacheKey) return;
      syncListMainBuffer(result.path, result.content);
      if (subtaskToggleSeqRef.current.get(key) !== seq) return;
      updateTaskSubtasksState(list.name, task.name, result.subtasks);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      const left = (subtaskWrites.current.get(key) ?? 1) - 1;
      if (left > 0) subtaskWrites.current.set(key, left);
      else subtaskWrites.current.delete(key);
    }
  };

  const fullPathForRel = (relPath: string): string | undefined =>
    workspaceRootRef.current
      ? `${workspaceRootRef.current.replace(/\/+$/, "")}/${relPath}`
      : undefined;

  /** Drop deleted/moved task paths from saver, editor, and metadata caches so they can never block quit. */
  const forgetTaskPrefix = (relPath: string) => {
    const full = fullPathForRel(relPath);
    if (!full) return;
    const match = (p: string) => p === full || p.startsWith(`${full}/`);
    saver.forget(match);
    forgetEditorFiles(match);
    for (const p of lastSavedRef.current.keys()) {
      if (match(p)) lastSavedRef.current.delete(p);
    }
    for (const p of lastFenceIndexRef.current.keys()) {
      if (match(p)) lastFenceIndexRef.current.delete(p);
    }
    if (shownPath.current && match(shownPath.current)) setShownDirty(false);
  };

  /** Sync an updated file from a backend task mutation into the open editor or clean saver cache. */
  const syncListMainBuffer = (listMainPath?: string, listMainContent?: string) => {
    if (!listMainPath || listMainContent === undefined) return;
    // Never overwrite unsaved user edits or drop a dirty EditorState out from under saver.
    if (saver.isDirty(listMainPath)) return;
    if (listMainPath === shownPath.current && editor.current) {
      editor.current.replace(listMainContent);
      saver.show(listMainPath, listMainContent);
      saver.track(listMainPath, editor.current.source());
      const now = Date.now();
      lastSavedRef.current.set(listMainPath, now);
      setLastSavedAt(now);
      setShownDirty(false);
    } else {
      saver.syncDisk(listMainPath, listMainContent);
      forgetEditorFiles((p) => p === listMainPath);
    }
  };

  /** Flush only `<list>.md` before a backend mutation modifies it; returns false if a conflict blocked save. */
  const flushListMainIfDirty = async (listName: string): Promise<boolean> => {
    const listMainFull = fullPathForRel(taskListMainRelPath(listName));
    if (!listMainFull || !saver.isDirty(listMainFull)) return true;
    return saver.savePath(listMainFull, false);
  };

  const handleCreateTaskList = async (name: string, openAfter = true) => {
    if (closingRef.current) return;
    const target = workspaceRef.current;
    const provider = activeTaskProvider();
    const cacheKey = workspaceCacheKey(target, provider, workspaceRootRef.current);
    const createKey = `${cacheKey}:${name.trim().toLowerCase()}`;
    if (creatingListsRef.current.has(createKey)) return;
    creatingListsRef.current.add(createKey);
    try {
      const { relativePath } = await withCloudOp(target === "cloud", () =>
        rpc.request.createTaskList({
          kind: target,
          ...(provider && { provider }),
          name,
        }),
      );
      const created: TaskList = {
        name,
        mainFile: relativePath,
        files: [relativePath],
        tasks: [],
      };
      taskLoadedKeyRef.current = cacheKey;
      setTaskLists((prev) => {
        if (prev.some((l) => l.name === name)) return prev;
        const next = [...prev, created].sort((a, b) => naturalCompare(a.name, b.name));
        taskListsRef.current = next;
        return next;
      });
      setSelectedSidebarList(name);
      updateExpansion(setExpanded(expansionRef.current, "lists", name, true));
      if (openAfter) {
        await switchTo(target, undefined, provider, relativePath);
      }
      flash(`created task list "${name}"`);
      return created;
    } catch (err) {
      setError(errorMessage(err));
      editor.current?.focus();
    } finally {
      creatingListsRef.current.delete(createKey);
    }
  };

  const handleCreateTask = async (taskName: string, explicitList?: TaskList, openAfter = true) => {
    if (closingRef.current) return;
    const list =
      explicitList ??
      activeTaskListRef.current ??
      (taskSidebarOpenRef.current ? sidebarListRef.current : undefined);
    if (!list) {
      setError("open a task list first before adding a task.");
      return;
    }
    const target = workspaceRef.current;
    const provider = activeTaskProvider();
    try {
      if (!(await flushListMainIfDirty(list.name))) return;
      const { relativePath, listMainPath, listMainContent } = await withCloudOp(
        target === "cloud",
        () =>
          rpc.request.createTask({
            kind: target,
            ...(provider && { provider }),
            listName: list.name,
            taskName,
          }),
      );
      syncListMainBuffer(listMainPath, listMainContent);
      setTaskLists((prev) => {
        const next = prev.map((l) => {
          if (l.name !== list.name) return l;
          if (l.tasks.some((t) => t.name === taskName)) return l;
          const added: Task = {
            name: taskName,
            done: false,
            mainFile: relativePath,
            files: [relativePath],
            subtasks: [],
          };
          return {
            ...l,
            tasks: [...l.tasks, added].sort((a, b) => naturalCompare(a.name, b.name)),
          };
        });
        taskListsRef.current = next;
        return next;
      });
      if (openAfter) {
        await switchTo(target, undefined, provider, relativePath);
      }
      flash(`created task "${taskName}"`);
    } catch (err) {
      setError(errorMessage(err));
      editor.current?.focus();
    }
  };

  const loadTemplates = async () => {
    const target = workspaceRef.current;
    const provider = activeTaskProvider();
    try {
      const { templates } = await withCloudOp(target === "cloud", () =>
        rpc.request.listTaskTemplates(
          { kind: target, ...(provider && { provider }) },
          { maxRequestTime: Infinity },
        ),
      );
      if (target === workspaceRef.current && provider === activeTaskProvider())
        setTaskTemplates(templates);
    } catch (err) {
      if (paletteModeRef.current === "template") closePalette();
      setError(errorMessage(err));
    }
  };

  const openTemplates = (request: TemplateRequest) => {
    if (closingRef.current) return;
    closeThemes(true);
    closePalette();
    setTemplateRequest(request);
    setTaskTemplates(undefined);
    paletteModeRef.current = "template";
    setPaletteMode("template");
    void loadTemplates();
  };

  const handleSaveTemplate = async (list: TaskList, task: Task, templateName: string) => {
    if (closingRef.current) return;
    const target = workspaceRef.current;
    const provider = activeTaskProvider();
    const folder = fullPathForRel(`${TASKS_DIR}/${list.name}/${task.name}`);
    try {
      // The template is copied from the saved files, so save this task's edits first.
      if (!finishTableInput()) return;
      finishSketchInput();
      if (!folder || !(await saveTemplateSources(saver, folder))) {
        setError((notice) => notice ?? "Save the task files before saving this template.");
        return;
      }
      const { files } = await withCloudOp(target === "cloud", () =>
        rpc.request.saveTaskTemplate(
          {
            kind: target,
            ...(provider && { provider }),
            listName: list.name,
            taskName: task.name,
            templateName,
          },
          { maxRequestTime: Infinity },
        ),
      );
      flash(`saved template "${templateName}" (${files} file${files === 1 ? "" : "s"})`);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      editor.current?.focus();
    }
  };

  const handleCreateFromTemplate = async (
    list: TaskList,
    templateName: string,
    taskName: string,
  ) => {
    if (closingRef.current) return;
    const target = workspaceRef.current;
    const provider = activeTaskProvider();
    const root = workspaceRootRef.current;
    // Every navigation replaces this promise, even a round trip back to the same workspace.
    const origin = switching.current ? undefined : switchPending.current;
    const sameWorkspace = () =>
      target === workspaceRef.current &&
      provider === activeTaskProvider() &&
      root === workspaceRootRef.current;
    const params = { kind: target, ...(provider && { provider }), listName: list.name, taskName };
    try {
      if (!(await flushListMainIfDirty(list.name))) return;
      const { relativePath, listMainPath } = await withCloudOp(target === "cloud", () =>
        rpc.request.createTaskFromTemplate(
          { ...params, templateName },
          { maxRequestTime: Infinity },
        ),
      );
      // Let any pending open register its buffer before choosing who edits the list.
      while (switching.current) await switchPending.current;
      let saved = false;
      try {
        saved = await addTemplateCheckbox(
          saver,
          listMainPath,
          list.name,
          taskName,
          (content) => editor.current!.replace(content),
          () => {
            const write = withCloudOp(target === "cloud", () =>
              rpc.request.updateTemplateList(
                { ...params, listMainPath },
                { maxRequestTime: Infinity },
              ),
            );
            templateListWrites.current.add(write);
            return write.finally(() => templateListWrites.current.delete(write));
          },
        );
      } catch (err) {
        setError(
          `created "${taskName}", but couldn't add it to ${list.name}.md: ${errorMessage(err)}`,
        );
      }
      if (!sameWorkspace()) return;
      if (!saved)
        setError((notice) => notice ?? `Created "${taskName}", but ${list.name}.md is unsaved.`);
      await refreshTasks(target, provider);
      if (
        !saved ||
        !sameWorkspace() ||
        origin !== switchPending.current ||
        saver.isDirty(listMainPath) ||
        listMainPath !== fullPathForRel(taskListMainRelPath(list.name))
      )
        return;
      await switchTo(target, undefined, provider, relativePath);
      flash(`created task "${taskName}" from "${templateName}"`);
    } catch (err) {
      setError(errorMessage(err));
      editor.current?.focus();
    }
  };

  const handleDeleteTemplate = async (templateName: string) => {
    const target = workspaceRef.current;
    const provider = activeTaskProvider();
    const root = workspaceRootRef.current ?? "";
    try {
      const result = await withCloudOp(target === "cloud", () =>
        rpc.request.deleteTaskTemplate(
          { kind: target, ...(provider && { provider }), templateName },
          { maxRequestTime: Infinity },
        ),
      );
      if (!result.deleted) return;
      applyWorkspaceChange({
        kind: target,
        provider,
        root,
        removed: [result.path],
      });
      flash(`deleted template "${templateName}"`);
      await loadTemplates();
    } catch (err) {
      setError(errorMessage(err));
    }
  };

  const handleCreateTaskFile = async (filename: string) => {
    if (closingRef.current) return;
    const list =
      pendingFileListRef.current ??
      activeTaskListRef.current ??
      (taskSidebarOpenRef.current ? sidebarListRef.current : undefined);
    const explicitTask = pendingFileTaskRef.current;
    pendingFileListRef.current = undefined;
    pendingFileTaskRef.current = undefined;
    if (!list) {
      taskFileAtListRootRef.current = false;
      setError("open a task list first.");
      return;
    }
    const task = taskFileAtListRootRef.current
      ? undefined
      : (explicitTask ?? activeTaskRef.current);
    taskFileAtListRootRef.current = false;
    const target = workspaceRef.current;
    const provider = activeTaskProvider();
    try {
      const { relativePath } = await withCloudOp(target === "cloud", () =>
        rpc.request.createTaskFile({
          kind: target,
          ...(provider && { provider }),
          listName: list.name,
          ...(task && { taskName: task.name }),
          filename,
        }),
      );
      setTaskLists((prev) => {
        const next = prev.map((l) => {
          if (l.name !== list.name) return l;
          if (task) {
            return {
              ...l,
              tasks: l.tasks.map((t) =>
                t.name !== task.name || t.files.includes(relativePath)
                  ? t
                  : { ...t, files: sortScopedFiles([...t.files, relativePath], t.mainFile) },
              ),
            };
          }
          if (l.files.includes(relativePath)) return l;
          return { ...l, files: sortScopedFiles([...l.files, relativePath], l.mainFile) };
        });
        taskListsRef.current = next;
        return next;
      });
      await switchTo(target, undefined, provider, relativePath);
      flash(`created ${filename}`);
    } catch (err) {
      setError(errorMessage(err));
      editor.current?.focus();
    }
  };

  const handleToggleTaskDone = async (
    task: Task,
    explicitList?: TaskList,
    explicitDone?: boolean,
  ) => {
    if (closingRef.current || task.done === explicitDone) return;
    const list = explicitList ?? activeTaskListRef.current ?? sidebarListRef.current;
    if (!list) return;
    const target = workspaceRef.current;
    const provider = activeTaskProvider();
    const listMainRel = taskListMainRelPath(list.name);
    const currentCtx = parseTaskContext(shownPath.current, workspaceRootRef.current);

    const setTaskDone = (done: boolean) => {
      setTaskLists((prev) => {
        const next = prev.map((l) =>
          l.name !== list.name
            ? l
            : {
                ...l,
                tasks: l.tasks.map((t) => (t.name === task.name ? { ...t, done } : t)),
              },
        );
        taskListsRef.current = next;
        return next;
      });
    };

    // If `<list>.md` is open in the editor right now, update it in place as an undoable edit!
    if (currentCtx && currentCtx.relPath === listMainRel && editor.current) {
      const { content, done } = toggleTaskCheckboxInMarkdown(
        editor.current.text(),
        task.name,
        explicitDone,
      );
      editor.current.replace(content);
      setTaskDone(done);
      void saver.save(false);
      flash(done ? `done · ${task.name}` : `undone · ${task.name}`);
      return;
    }

    // Optimistic flip with per-task sequence guard so rapid clicks never revert newer state.
    const previousDone = task.done;
    const optimisticDone = explicitDone ?? !previousDone;
    const taskKey = `${list.name}/${task.name}`;
    const seq = (toggleSeqRef.current.get(taskKey) ?? 0) + 1;
    toggleSeqRef.current.set(taskKey, seq);
    setTaskDone(optimisticDone);
    flash(optimisticDone ? `done · ${task.name}` : `undone · ${task.name}`);

    try {
      // Flush only `<list>.md` if dirty in background so toggling on disk/cloud won't overwrite it.
      if (!(await flushListMainIfDirty(list.name))) {
        if (toggleSeqRef.current.get(taskKey) === seq) setTaskDone(previousDone);
        return;
      }
      const res = await withCloudOp(target === "cloud", () =>
        rpc.request.toggleTaskDone({
          kind: target,
          ...(provider && { provider }),
          listName: list.name,
          taskName: task.name,
          done: optimisticDone,
        }),
      );
      syncListMainBuffer(res.mainFilePath, res.content);
      if (toggleSeqRef.current.get(taskKey) === seq && res.done !== optimisticDone) {
        setTaskDone(res.done);
      }
    } catch (err) {
      if (toggleSeqRef.current.get(taskKey) === seq) setTaskDone(previousDone);
      setError(errorMessage(err));
    }
  };

  // Whether each task's sub-tasks were all done when last looked at: a task follows its
  // sub-tasks to done (or back to undone) when that flips.
  const subtasksDoneRef = useRef(new Map<string, boolean>());
  const followSubtasksTimerRef = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => {
    const workspace = workspaceCacheKey(
      workspaceRef.current,
      activeTaskProvider(),
      workspaceRootRef.current,
    );
    const tasks = new Map<string, { list: TaskList; task: Task; allDone: boolean }>();
    for (const list of taskLists) {
      for (const task of list.tasks) {
        if (task.subtasks.length === 0) continue;
        const allDone = task.subtasks.every((sub) => sub.done);
        tasks.set(`${workspace}:${list.name}/${task.name}`, { list, task, allDone });
      }
    }
    // Starting points are taken right away, so the first change after loading counts too.
    const seen = subtasksDoneRef.current;
    for (const key of seen.keys()) if (!tasks.has(key)) seen.delete(key);
    for (const [key, { allDone }] of tasks) if (!seen.has(key)) seen.set(key, allDone);
    clearTimeout(followSubtasksTimerRef.current);
    followSubtasksTimerRef.current = setTimeout(() => {
      for (const [key, { list, task, allDone }] of tasks) {
        if (subtaskWrites.current.has(key) || seen.get(key) === allDone) continue;
        seen.set(key, allDone);
        void handleToggleTaskDone(task, list, allDone);
      }
    }, 400);
    return () => clearTimeout(followSubtasksTimerRef.current);
  }, [taskLists]);

  const handleRenameTaskList = async (newName: string) => {
    if (closingRef.current || !finishTableInput()) return;
    const list = activeTaskListRef.current;
    if (!list) return;
    const target = workspaceRef.current;
    const provider = activeTaskProvider();
    try {
      if (!(await saver.saveAll())) {
        setError("save pending changes before renaming this task list.");
        return;
      }
      const { mainFile } = await withCloudOp(target === "cloud", () =>
        rpc.request.renameTaskList({
          kind: target,
          ...(provider && { provider }),
          oldName: list.name,
          newName,
        }),
      );
      forgetTaskPrefix(`${TASKS_DIR}/${list.name}`);
      await refreshTasks(target, provider);
      await switchTo(target, undefined, provider, mainFile);
      flash(`renamed task list to "${newName}"`);
    } catch (err) {
      setError(errorMessage(err));
      editor.current?.focus();
    }
  };

  /** Move a task list (all tasks and files) to local, r2, or gdrive, then open it there. */
  const handleMoveTaskList = async (
    list: TaskList,
    toKind: Workspace,
    toProvider?: CloudProvider,
  ) => {
    if (closingRef.current || !finishTableInput()) return;
    const target = workspaceRef.current;
    const provider = activeTaskProvider();
    const dest = toKind === "cloud" ? cloudShortLabel(toProvider) : "local";
    const listRel = `${TASKS_DIR}/${list.name}`;
    try {
      if (!(await saver.saveAll())) {
        setError("save pending changes before moving this task list.");
        return;
      }
      flash(`moving task list "${list.name}" to ${dest}…`);
      const { mainFile, moved } = await withCloudOp(true, () =>
        rpc.request.moveTaskList(
          {
            kind: target,
            ...(provider && { provider }),
            name: list.name,
            toKind,
            ...(toProvider && { toProvider }),
          },
          { maxRequestTime: Infinity },
        ),
      );
      forgetTaskPrefix(listRel);
      setTaskLists((prev) => {
        const next = prev.filter((l) => l.name !== list.name);
        taskListsRef.current = next;
        return next;
      });
      const wsKey = workspaceKey(target, provider);
      if (lastTaskRelPathRef.current.get(wsKey)?.startsWith(`${listRel}/`)) {
        lastTaskRelPathRef.current.delete(wsKey);
      }
      await switchTo(toKind, undefined, toProvider, mainFile);
      flash(`moved task list "${list.name}" to ${dest} (${moved} file${moved === 1 ? "" : "s"})`);
    } catch (err) {
      setError(errorMessage(err));
      editor.current?.focus();
    }
  };

  const handleRenameTask = async (newName: string) => {
    if (closingRef.current || !finishTableInput()) return;
    const list = activeTaskListRef.current;
    const task = activeTaskRef.current;
    if (!list || !task) return;
    const target = workspaceRef.current;
    const provider = activeTaskProvider();
    try {
      if (!(await saver.saveAll())) {
        setError("save pending changes before renaming this task.");
        return;
      }
      const { mainFile } = await withCloudOp(target === "cloud", () =>
        rpc.request.renameTask({
          kind: target,
          ...(provider && { provider }),
          listName: list.name,
          oldName: task.name,
          newName,
        }),
      );
      forgetTaskPrefix(`${TASKS_DIR}/${list.name}/${task.name}`);
      await refreshTasks(target, provider);
      await switchTo(target, undefined, provider, mainFile);
      flash(`renamed task to "${newName}"`);
    } catch (err) {
      setError(errorMessage(err));
      editor.current?.focus();
    }
  };

  const handleDeleteTask = async (task: Task, explicitList?: TaskList) => {
    if (closingRef.current || !finishTableInput()) return;
    const list = explicitList ?? activeTaskListRef.current ?? sidebarListRef.current;
    if (!list) return;
    const target = workspaceRef.current;
    const provider = activeTaskProvider();
    const taskRel = `${TASKS_DIR}/${list.name}/${task.name}`;
    try {
      if (!(await flushListMainIfDirty(list.name))) return;
      const { deleted, listMainPath, listMainContent } = await withCloudOp(target === "cloud", () =>
        rpc.request.deleteTaskPath({
          kind: target,
          ...(provider && { provider }),
          relativePath: taskRel,
          recursive: true,
          label: `task "${task.name}"`,
        }),
      );
      if (!deleted) {
        editor.current?.focus();
        return;
      }
      forgetTaskPrefix(taskRel);
      syncListMainBuffer(listMainPath, listMainContent);
      setTaskLists((prev) => {
        const next = prev.map((l) =>
          l.name !== list.name ? l : { ...l, tasks: l.tasks.filter((t) => t.name !== task.name) },
        );
        taskListsRef.current = next;
        return next;
      });
      if (
        activeTaskListRef.current?.name === list.name &&
        activeTaskRef.current?.name === task.name
      ) {
        await switchTo(target, undefined, provider, list.mainFile);
      }
      flash(`deleted task "${task.name}"`);
    } catch (err) {
      setError(errorMessage(err));
      editor.current?.focus();
    }
  };

  const handleDeleteTaskList = async (list: TaskList) => {
    if (closingRef.current || !finishTableInput()) return;
    const target = workspaceRef.current;
    const provider = activeTaskProvider();
    const listRel = `${TASKS_DIR}/${list.name}`;
    try {
      const { deleted } = await withCloudOp(target === "cloud", () =>
        rpc.request.deleteTaskPath({
          kind: target,
          ...(provider && { provider }),
          relativePath: listRel,
          recursive: true,
          label: `task list "${list.name}"`,
        }),
      );
      if (!deleted) {
        editor.current?.focus();
        return;
      }
      forgetTaskPrefix(listRel);
      setTaskLists((prev) => {
        const next = prev.filter((l) => l.name !== list.name);
        taskListsRef.current = next;
        return next;
      });
      const wsKey = workspaceKey(target, provider);
      const lastRel = lastTaskRelPathRef.current.get(wsKey);
      if (lastRel?.startsWith(`${listRel}/`)) {
        lastTaskRelPathRef.current.delete(wsKey);
      }
      await openLastScratch(target, provider);
      flash(`deleted task list "${list.name}"`);
    } catch (err) {
      setError(errorMessage(err));
      editor.current?.focus();
    }
  };

  const handleDeleteTaskFile = async (relPath: string, explicitList?: TaskList) => {
    if (closingRef.current || !finishTableInput()) return;
    const list = explicitList ?? activeTaskListRef.current ?? sidebarListRef.current;
    if (!list) return;
    const target = workspaceRef.current;
    const provider = activeTaskProvider();
    const name = fileName(relPath);
    try {
      const { deleted } = await withCloudOp(target === "cloud", () =>
        rpc.request.deleteTaskPath({
          kind: target,
          ...(provider && { provider }),
          relativePath: relPath,
          recursive: false,
          label: `file "${name}"`,
        }),
      );
      if (!deleted) {
        editor.current?.focus();
        return;
      }
      forgetTaskPrefix(relPath);
      setTaskLists((prev) => {
        const next = prev.map((l) =>
          l.name !== list.name
            ? l
            : {
                ...l,
                files: l.files.filter((f) => f !== relPath),
                tasks: l.tasks.map((t) => ({
                  ...t,
                  files: t.files.filter((f) => f !== relPath),
                })),
              },
        );
        taskListsRef.current = next;
        return next;
      });
      const currentCtx = parseTaskContext(shownPath.current, workspaceRootRef.current);
      if (currentCtx?.relPath === relPath) {
        const fallback = activeTaskRef.current?.mainFile ?? list.mainFile;
        await switchTo(target, undefined, provider, fallback);
      }
      flash(`deleted ${name}`);
    } catch (err) {
      setError(errorMessage(err));
      editor.current?.focus();
    }
  };

  const exitTaskView = () => {
    const target = workspaceRef.current;
    const provider = activeTaskProvider();
    void openLastScratch(target, provider);
  };

  /** Hide the window like the global toggle hotkey, autosaving or prompting if dirty. */
  const hideCurrentView = (): Promise<void> => {
    if (closingRef.current || hidingRef.current) return hidePending.current;
    const task = async () => {
      if (!finishTableInput()) return;
      finishSketchInput();
      hidingRef.current = true;
      try {
        await switchPending.current;
        if (closingRef.current) return;
        editor.current?.setLocked(true);
        await saver.autoSaveNow();
        await saver.flush();
        if (closingRef.current) return;
        const paths = saver.dirtyPaths();
        if (!paths.length) {
          rpc.send.hideWindow({});
          return;
        }
        const choice = await rpc.request.confirmHide({ paths }, { maxRequestTime: Infinity });
        if (closingRef.current) return;
        if (choice === "cancel") {
          editor.current?.focus();
          return;
        }
        if (choice === "save") {
          const savedAll = await saver.saveAll();
          if (closingRef.current) return;
          if (!savedAll) {
            setError((previous) =>
              [previous, "some changes could not be saved."].filter(Boolean).join(" "),
            );
            editor.current?.focus();
            return;
          }
        }
        rpc.send.hideWindow({});
      } catch (err) {
        if (!closingRef.current) setError(errorMessage(err));
      } finally {
        hidingRef.current = false;
        if (!closingRef.current) editor.current?.setLocked(false);
      }
    };
    const pending = task();
    hidePending.current = pending;
    return pending;
  };

  /**
   * Close the topmost transient view (palette, theme picker, output panel, markdown preview),
   * return from config (settings, keybindings, snips) or tasks back to scratch,
   * or hide panqe when already on scratch.
   */
  const closeCurrentView = () => {
    if (closingRef.current || hidingRef.current) return;
    if (tableInput.current && paletteModeRef.current === null && !themeOpenRef.current)
      return closeTable();
    const action = resolveCloseAction({
      overlayOpen: paletteModeRef.current !== null || themeOpenRef.current,
      outputOpen: !!runsRef.current.run,
      previewVisible:
        previewOpenRef.current &&
        !isConfigKind(kindRef.current) &&
        !!shownPath.current &&
        languageForPath(shownPath.current) === "markdown",
      kind: kindRef.current,
      inTask: !!parseTaskContext(shownPath.current, workspaceRootRef.current),
    });
    switch (action) {
      case "close-overlay":
        closePalette();
        closeThemes(true);
        editor.current?.focus();
        break;
      case "close-output":
        runsRef.current.close();
        editor.current?.focus();
        break;
      case "close-preview":
        closePreview();
        editor.current?.focus();
        break;
      case "return-from-config":
        void returnToWorkspace();
        break;
      case "exit-task":
        exitTaskView();
        break;
      case "hide-window":
        if (isSketch(shownPath.current)) return exitSketch();
        void hideCurrentView();
        break;
    }
  };

  /** Toggle cleanly between the active workspace's tasks and scratch file (Cmd+Shift+T). */
  /** The run shortcut: run the shown file's text, or a Markdown fenced TS/JS block at cursor. */
  const runShown = () => {
    if (closingRef.current) return;
    const path = shownPath.current;
    if (!path || !editor.current) return;
    if (isConfigKind(kindRef.current)) {
      setError(`${fileName(path)} doesn't run: only .${RUNNABLE_EXTENSIONS.join(", .")} files do.`);
      return;
    }
    if (isHttp(path)) {
      if (
        !switching.current &&
        !hidingRef.current &&
        paletteModeRef.current === null &&
        !themeOpenRef.current
      )
        httpSend.current?.click();
      return;
    }
    const text = editor.current.text();
    const target = resolveRunnableTarget(path, text, editor.current.cursorOffset());
    if (target) {
      setError(undefined);
      if (target.fenceIndex !== undefined) lastFenceIndexRef.current.set(path, target.fenceIndex);
      if (target.block) return runNamedBlock(target.block.name);
      void runs.start(
        path,
        target.code,
        target.ext ? { ext: target.ext, name: `${fileName(path)} (${target.lang})` } : undefined,
      );
      return;
    }
    if (languageForPath(path) === "markdown") {
      setError(
        "no runnable code block here: put the cursor inside a ```ts/js fence, or switch files (⌘P).",
      );
      return;
    }
    setError(`${fileName(path)} doesn't run: only .${RUNNABLE_EXTENSIONS.join(", .")} files do.`);
  };

  /** Run every runnable JS/TS fenced code block in the open Markdown document sequentially. */
  const runAllBlocksShown = () => {
    if (closingRef.current) return;
    const path = shownPath.current;
    if (!path || !editor.current) return;
    if (isConfigKind(kindRef.current) || languageForPath(path) !== "markdown") {
      setError("run all code blocks is only available in Markdown (.md / .mdx) files.");
      return;
    }
    const fences = findRunnableFences(editor.current.text());
    if (!fences.length) {
      setError("no runnable JS/TS code blocks in this Markdown file.");
      return;
    }
    runFences(path, fences, true);
  };

  const closeThemes = (revert = true) => {
    if (!themeOpenRef.current) return;
    themeOpenRef.current = false;
    setThemeOpen(false);
    if (revert && settingsRef.current) editor.current?.setTheme(settingsRef.current.theme);
  };

  const openThemes = () => {
    if (closingRef.current) return;
    closePalette();
    if (themeOpenRef.current) {
      closeThemes(true);
      editor.current?.focus();
      return;
    }
    themeOpenRef.current = true;
    setThemeOpen(true);
  };

  const selectAppearance = async (change: AppearanceChange) => {
    closeThemes(false);
    const currentSettings = settingsRef.current;
    if (!currentSettings) {
      editor.current?.focus();
      return;
    }
    const isTheme = "theme" in change;
    if (
      isTheme ? change.theme === currentSettings.theme : change.appIcon === currentSettings.appIcon
    ) {
      editor.current?.setTheme(currentSettings.theme);
      editor.current?.focus();
      return;
    }
    if (settingsPath.current && saver.isDirty(settingsPath.current)) {
      editor.current?.setTheme(currentSettings.theme);
      setError("save settings.json (⌘S) before changing the theme or app icon.");
      editor.current?.focus();
      return;
    }
    const seq = ++appearanceSeqRef.current;
    try {
      const result = await rpc.request.setAppearance(change);
      if (closingRef.current || seq !== appearanceSeqRef.current) return;
      if (result.error) {
        editor.current?.setTheme(currentSettings.theme);
        setError(result.error);
      } else {
        settingsRef.current = result.settings;
        setAppIcon(result.settings.appIcon);
        editor.current?.setTheme(result.settings.theme);
        if (
          result.settingsContent &&
          settingsPath.current &&
          shownPath.current === settingsPath.current &&
          !saver.isDirty(settingsPath.current) &&
          editor.current
        ) {
          saver.show(settingsPath.current, result.settingsContent);
          editor.current.replace(result.settingsContent);
          saver.track(settingsPath.current, editor.current.source());
          const savedAt = Date.now();
          lastSavedRef.current.set(settingsPath.current, savedAt);
          setLastSavedAt(savedAt);
          setShownDirty(false);
        }
        setError(undefined);
        flash(isTheme ? `theme · ${change.theme}` : `app icon · ${change.appIcon}`);
      }
    } catch (err) {
      if (closingRef.current || seq !== appearanceSeqRef.current) return;
      editor.current?.setTheme(currentSettings.theme);
      setError(errorMessage(err));
    } finally {
      if (!closingRef.current) editor.current?.focus();
    }
  };

  const formatShown = async () => {
    if (closingRef.current || !editor.current || editorEl.current?.hidden) return;
    const path = shownPath.current;
    const ed = settingsRef.current?.editor;
    if (!path || !ed) return;
    const isJsonFile = isConfigKind(kindRef.current) || /\.json$/i.test(path);
    const useJsonPretty =
      !isFormattable(path) ||
      (isJsonFile &&
        Object.keys(resolveFormatterRule(path, settingsRef.current?.formatter)).length === 0);
    const selected = editor.current.selectionText();
    if (selected) {
      if (useJsonPretty) {
        const result = editor.current.formatJson();
        if (result.ok) {
          setError(undefined);
          flash("formatted JSON");
        }
        return;
      }
      try {
        const res = await rpc.request.format({
          path,
          content: selected,
          tabSize: ed.tabSize,
          insertSpaces: ed.insertSpaces,
        });
        if (
          closingRef.current ||
          tableInput.current ||
          shownPath.current !== path ||
          editor.current.selectionText() !== selected
        ) {
          return;
        }
        if (!res.ok) {
          setError(res.error);
          return;
        }
        const formatted =
          !selected.endsWith("\n") && res.formatted.endsWith("\n")
            ? res.formatted.slice(0, -1)
            : res.formatted;
        if (formatted === selected) {
          setError(undefined);
          flash("already formatted");
          return;
        }
        editor.current.replaceSelection(formatted);
        setError(undefined);
        flash("formatted selection");
      } catch (err) {
        if (!closingRef.current && shownPath.current === path) setError(errorMessage(err));
      }
      return;
    }

    if (useJsonPretty) {
      const result = editor.current.formatJson();
      if (result.ok) {
        setError(undefined);
        flash("formatted JSON");
      }
      return;
    }

    const text = editor.current.text();
    try {
      const res = await rpc.request.format({
        path,
        content: text,
        tabSize: ed.tabSize,
        insertSpaces: ed.insertSpaces,
      });
      if (
        closingRef.current ||
        tableInput.current ||
        shownPath.current !== path ||
        editor.current.text() !== text
      ) {
        return;
      }
      if (!res.ok) {
        setError(res.error);
        return;
      }
      if (res.formatted === text) {
        setError(undefined);
        flash("already formatted");
        return;
      }
      editor.current.replace(res.formatted);
      setError(undefined);
      flash("formatted");
    } catch (err) {
      if (!closingRef.current && shownPath.current === path) setError(errorMessage(err));
    }
  };

  const checkShown = async () => {
    if (closingRef.current || !editor.current) return;
    const path = shownPath.current;
    if (!path) return;
    if (isConfigKind(kindRef.current)) {
      setError(`${fileName(path)} is checked automatically on save.`);
      return;
    }
    const seq = ++checkSeqRef.current;
    const text = editor.current.text();
    const cursorOffset = editor.current.cursorOffset();
    try {
      const res = await rpc.request.check({ path, content: text, cursorOffset });
      if (closingRef.current || seq !== checkSeqRef.current || shownPath.current !== path) return;
      setError(undefined);
      if (res.ok) {
        if (outputViewRef.current?.kind === "check") runs.showCheck(path, res);
        flash(`check passed · 0 errors (${res.ms} ms)`);
      } else {
        runs.showCheck(path, res);
      }
    } catch (err) {
      if (!closingRef.current && seq === checkSeqRef.current && shownPath.current === path) {
        setError(errorMessage(err));
      }
    }
  };

  const toggleSettings = () => {
    closePalette();
    closeThemes(true);
    return kindRef.current === "settings" ? returnToWorkspace() : switchTo("settings");
  };

  const toggleKeybindings = () => {
    closePalette();
    closeThemes(true);
    return kindRef.current === "keybindings" ? returnToWorkspace() : switchTo("keybindings");
  };

  const toggleSnips = (source: SnipsLayerSource = "local") => {
    closePalette();
    closeThemes(true);
    if (kindRef.current === "snips" && snipsSourceForPath(shownPath.current) === source) {
      return returnToWorkspace();
    }
    return switchTo("snips", undefined, undefined, undefined, source);
  };

  const toggleTable = () => {
    closePalette();
    if (tableInput.current) return closeTable();
    if (!isConfigKind(kindRef.current) && /\.(csv|json)$/i.test(shownPath.current ?? ""))
      setTableSource(editor.current?.text());
    else flash("Open a CSV or JSON file to view a table");
  };

  const fillPrompt = () => {
    closePalette();
    const text = editor.current?.text();
    if (!text || !findPlaceholders(text).length) {
      flash("Add a {{placeholder}} to fill a prompt");
      editor.current?.focus();
    } else setPromptSource(text);
  };

  const togglePreview = () => {
    if (closingRef.current) return;
    const path = shownPath.current;
    if (!isMarkdownDoc(kindRef.current, path)) {
      flash("Markdown preview is available for .md / .mdx files");
      return;
    }
    const next = !previewOpenRef.current;
    if (next) setPreviewFull(true);
    previewOpenRef.current = next;
    setPreviewOpen(next);
  };

  const pressCloud = () => {
    if (closingRef.current) return;
    closePalette();
    closeThemes(true);
    if (cloudRef.current === "connected") {
      void switchTo(workspaceRef.current === "cloud" ? "local" : "cloud");
      return;
    }
    if (cloudRef.current === "off") return;
    openCloudWhenConnected.current = true;
    rpc.send.connectCloud({});
  };

  const captureSymbols = () => {
    const currentPath = shownPath.current;
    if (!editor.current || !currentPath) return;
    const currentText = editor.current.text();
    setSymbolSnapshot((prev) =>
      prev.path === currentPath && prev.text === currentText
        ? prev
        : { path: currentPath, text: currentText },
    );
  };

  const openPalette = (mode: PaletteInitialMode = "files", taskName?: string) => {
    if (closingRef.current) return;
    closeThemes(true);
    if (paletteModeRef.current === mode) {
      closePalette();
      editor.current?.focus();
      return;
    }
    // A keyboard shortcut can replace a file prompt aimed at a different list.
    if (paletteModeRef.current === "create-task-file") closePalette();
    if (mode === "symbols") captureSymbols();
    const target = workspaceRef.current;
    const activeProvider = target === "cloud" ? cloudProviderRef.current : undefined;
    const cacheKey = workspaceCacheKey(target, activeProvider, workspaceRootRef.current);
    paletteModeRef.current = mode;
    setPaletteMode(mode);
    setTaskToAdd(taskName);
    if (mode === "tasks") {
      setPaletteLoading(taskLoadedKeyRef.current !== cacheKey);
      void refreshTasks(target, activeProvider).finally(() => setPaletteLoading(false));
      return;
    }
    if (mode === "files" || mode === "commands") {
      const seq = ++paletteFilesSeqRef.current;
      setPaletteLoading(mode === "files");
      if (mode === "commands" && taskLoadedKeyRef.current !== cacheKey) {
        void refreshTasks(target, activeProvider);
      }
      void withCloudOp(target === "cloud", () =>
        rpc.request.listFiles({
          kind: target,
          ...(activeProvider && { provider: activeProvider }),
        }),
      )
        .then(({ files }) => {
          if (seq !== paletteFilesSeqRef.current) return;
          const currentName =
            kindRef.current === target
              ? workspaceFileName(shownPath.current, workspaceRootRef.current)
              : undefined;
          const merged =
            currentName && !files.includes(currentName) ? [currentName, ...files] : files;
          setPaletteFiles(merged.filter(isNavigableFile));
        })
        .catch((err: unknown) => {
          if (seq !== paletteFilesSeqRef.current) return;
          if (mode === "files") {
            closePalette();
            setError(errorMessage(err));
          }
        })
        .finally(() => {
          if (seq === paletteFilesSeqRef.current) setPaletteLoading(false);
        });
    } else {
      setPaletteLoading(false);
    }
  };

  const copyAll = () => {
    if (closingRef.current || !editor.current) return;
    const text = editor.current.text();
    copyWithFeedback(text);
  };

  const runMenuAction = (action: MenuAction) => {
    if (document.querySelector(".prompt-form")) {
      if (action === "close-file") setPromptSource(undefined);
      return;
    }
    if (closingRef.current || hidingRef.current) return;
    switch (action) {
      case "close-file":
        closeCurrentView();
        break;
      case "open-palette":
        openPalette("files");
        break;
      case "open-commands":
        openPalette("commands");
        break;
      case "open-symbols":
        openPalette("symbols");
        break;
      case "open-themes":
        openThemes();
        break;
      case "open-keybindings":
        void toggleKeybindings();
        break;
      case "open-snips":
        void toggleSnips("local");
        break;
      case "open-tasks":
        openPalette("tasks");
        break;
      case "toggle-tasks":
        void toggleTasks();
        break;
      case "toggle-sketch":
        toggleSketch();
        break;
      case "toggle-explorer":
        toggleExplorerSidebar();
        break;
      case "toggle-cloud":
        pressCloud();
        break;
      case "toggle-preview":
        togglePreview();
        break;
      case "toggle-word-wrap":
        toggleWordWrap();
        break;
      case "run-code":
        runShown();
        break;
      case "run-all-blocks":
        runAllBlocksShown();
        break;
      case "copy-all":
        copyAll();
        break;
      case "format":
        void formatShown();
        break;
      case "check-code":
        void checkShown();
        break;
      case "wrap-fence":
        if (editorEl.current?.hidden) return;
        editor.current?.wrapCodeBlock();
        editor.current?.focus();
        break;
      case "next-placeholder":
        if (!editor.current?.jumpPlaceholder(true)) flash("no {{placeholders}} in file");
        editor.current?.focus();
        break;
      case "zoom-in":
        applyZoom(1);
        break;
      case "zoom-out":
        applyZoom(-1);
        break;
      case "zoom-reset":
        applyZoom("reset");
        break;
      case "check-updates":
        void checkForAppUpdates();
        break;
    }
  };

  const checkForAppUpdates = async () => {
    try {
      const next = await rpc.request.checkForUpdates(
        { manual: true },
        { maxRequestTime: Infinity },
      );
      setUpdateState(next);
      if (next.phase === "ready") setUpdateDismissed(false);
    } catch (err) {
      setError(errorMessage(err));
    }
  };

  const resumeEditing = () => {
    closingRef.current = false;
    setClosing(false);
    editor.current?.setLocked(false);
    saver.pause(false);
  };

  const installAppUpdate = async () => {
    if (closingRef.current) return;
    try {
      const res = await rpc.request.installUpdate({}, { maxRequestTime: Infinity });
      if (!res.applied && res.error) {
        resumeEditing();
        setError(res.error);
      }
    } catch (err) {
      resumeEditing();
      setError(errorMessage(err));
    }
  };

  const reloadSnipsNow = async () => {
    try {
      const state = await rpc.request.reloadSnips({});
      snipsRef.current = state.snips;
      editor.current?.setSnips(state.snips);
      if (state.error) setError(state.error);
      else {
        const count = Object.keys(state.snips).length;
        flash(`loaded ${count} ${count === 1 ? "snip" : "snips"}`);
      }
    } catch (err) {
      setError(`could not reload snips: ${errorMessage(err)}`);
    }
  };

  const reloadCloudChange = () => {
    const change = pendingCloudChange;
    if (!change || change.path !== shownPath.current || !editor.current) return;
    applyCloudChange(change, "reload", saver, editor.current, tableInput.current);
    const reloadedAt = Date.now();
    lastSavedRef.current.set(change.path, reloadedAt);
    setLastSavedAt(reloadedAt);
    setShownDirty(false);
    rpc.send.cloudLoaded({ path: change.path, md5: change.md5 });
    setPendingCloudChange(undefined);
    setError(undefined);
    flash(`reloaded from ${cloudLabel(cloudProviderFromPath(change.path))}`);
    editor.current.focus();
  };

  useEffect(() => {
    let mounted = true;
    const stopClose = onPrepareClose(async () => {
      if (!finishTableInput()) return false;
      finishSketchInput();
      closingRef.current = true;
      setClosing(true);
      closePalette();
      closeThemes(true);
      saver.pause(true);
      let allow = false;
      try {
        await switchPending.current;
        await hidePending.current;
        editor.current?.setLocked(true);
        await saver.flush();
        const paths = saver.dirtyPaths();
        if (!paths.length) return (allow = true);
        const choice = await rpc.request.confirmClose({ paths }, { maxRequestTime: Infinity });
        if (choice === "discard") return (allow = true);
        if (choice === "cancel") return false;
        allow = await saver.saveAll();
        if (!allow)
          setError((previous) =>
            [previous, "some changes could not be saved. The window has been kept open."]
              .filter(Boolean)
              .join(" "),
          );
        return allow;
      } finally {
        if (!allow) resumeEditing();
      }
    });
    switching.current = true;
    const startup = rpc.request
      .open({ kind: "local" })
      .then(show)
      .catch(async (err: unknown) => {
        // Most likely a bad working directory: open settings.json so it can be fixed.
        rpc.send.log({ level: "error", message: `startup failed: ${errorMessage(err)}` });
        try {
          await show(await rpc.request.open({ kind: "settings" }));
          setError(errorMessage(err));
        } catch (settingsErr) {
          setFatal(errorMessage(settingsErr));
        }
      });

    void startup.finally(() => {
      switching.current = false;
      if (!mounted) {
        saver.dispose();
        editor.current?.dispose();
        editor.current = null;
        return;
      }
      if (queuedSwitchRef.current || queuedSwitchWaitersRef.current.length) runQueuedSwitch();
    });
    switchPending.current = startup;

    // App-level shortcuts read dynamically from keybindings.json before CodeMirror or WKWebView handles them.
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.closest?.(".prompt-form")) return;
      if (closingRef.current || hidingRef.current) return;
      const kb = keybindingsRef.current;
      const hit = (action: () => void) => {
        e.preventDefault();
        e.stopPropagation();
        action();
      };
      if (matchesKeybinding(kb["file.close"], e)) return hit(() => closeCurrentView());
      if (matchesKeybinding(kb["file.create"], e)) return hit(() => openPalette("create"));
      if (matchesKeybinding(kb["file.rename"], e)) {
        return hit(() => {
          if (isConfigKind(kindRef.current) || !shownPath.current) {
            setError("open a local or cloud file to rename it.");
            return;
          }
          openPalette("rename");
        });
      }
      if (matchesKeybinding(kb["settings.open"], e)) return hit(() => void toggleSettings());
      if (matchesKeybinding(kb["settings.keybindings"], e)) {
        return hit(() => void toggleKeybindings());
      }
      if (matchesKeybinding(kb["file.switch"], e)) return hit(() => openPalette("files"));
      if (matchesKeybinding(kb["palette.commands"], e)) return hit(() => openPalette("commands"));
      if (matchesKeybinding(kb["palette.symbols"], e)) return hit(() => openPalette("symbols"));
      if (matchesKeybinding(kb["tasks.open"], e)) return hit(() => openPalette("tasks"));
      if (matchesKeybinding(kb["tasks.createList"], e)) {
        return hit(() => openPalette("create-task-list"));
      }
      if (matchesKeybinding(kb["tasks.newTask"], e)) return hit(() => openPalette("create-task"));
      if (matchesKeybinding(kb["tasks.createFile"], e)) {
        const hasTargetList =
          !!activeTaskListRef.current || (taskSidebarOpenRef.current && !!sidebarListRef.current);
        return hit(() => {
          if (!hasTargetList) {
            setError("open a task list or task first to create a file inside it.");
            return;
          }
          openPalette("create-task-file");
        });
      }
      if (matchesKeybinding(kb["tasks.overview"], e)) {
        if (activeTaskListRef.current) {
          return hit(() => openTaskRelPath(activeTaskListRef.current!.mainFile));
        }
      }
      if (matchesKeybinding(kb["tasks.renameList"], e)) {
        if (activeTaskListRef.current) return hit(() => openPalette("rename-task-list"));
      }
      if (matchesKeybinding(kb["tasks.renameTask"], e)) {
        if (activeTaskRef.current) return hit(() => openPalette("rename-task"));
      }
      if (matchesKeybinding(kb["tasks.deleteTask"], e)) {
        if (activeTaskRef.current) {
          return hit(() => void handleDeleteTask(activeTaskRef.current!));
        }
      }
      if (matchesKeybinding(kb["tasks.deleteFile"], e)) {
        const ctx = taskContextRef.current;
        const list = activeTaskListRef.current;
        if (ctx && list && ctx.relPath !== (activeTaskRef.current?.mainFile ?? list.mainFile)) {
          return hit(() => void handleDeleteTaskFile(ctx.relPath));
        }
      }
      if (matchesKeybinding(kb["tasks.deleteList"], e)) {
        if (activeTaskListRef.current) {
          return hit(() => void handleDeleteTaskList(activeTaskListRef.current!));
        }
      }
      if (matchesKeybinding(kb["tasks.toggleDone"], e)) {
        const activePath = shownPath.current;
        const lang = activePath ? languageForPath(activePath) : undefined;
        const inMarkdownEditor =
          paletteModeRef.current === null &&
          !themeOpenRef.current &&
          !isConfigKind(kindRef.current) &&
          (lang === "markdown" || lang === "plaintext") &&
          !!document.activeElement?.closest(".cm-content");
        // If the user explicitly bound `edit.toggleCheckbox` to this same shortcut, let it run in the editor.
        if (inMarkdownEditor && matchesKeybinding(kb["edit.toggleCheckbox"], e)) {
          return;
        }
        if (activeTaskRef.current) {
          return hit(() => void handleToggleTaskDone(activeTaskRef.current!));
        }
        if (inMarkdownEditor) {
          return hit(() => {
            editor.current?.toggleCheckbox();
          });
        }
      }
      if (matchesKeybinding(kb["view.toggleTasks"], e)) {
        return hit(() => void toggleTasks());
      }
      if (matchesKeybinding(kb["view.toggleSketch"], e)) return hit(toggleSketch);
      if (matchesKeybinding(kb["view.toggleExplorer"], e)) {
        return hit(() => toggleExplorerSidebar());
      }
      if (matchesKeybinding(kb["view.dataTable"], e)) return hit(toggleTable);
      if (
        matchesKeybinding(kb["prompt.fill"], e) &&
        !isConfigKind(kindRef.current) &&
        !editorEl.current?.hidden
      )
        return hit(fillPrompt);
      if (matchesKeybinding(kb["view.markdownPreview"], e)) return hit(() => togglePreview());
      if (matchesKeybinding(kb["view.toggleWordWrap"], e)) return hit(() => toggleWordWrap());
      if (matchesKeybinding(kb["view.toggleFloat"], e)) {
        return hit(() => {
          rpc.send.toggleFloat({});
          flash("toggled float on top");
        });
      }
      if (matchesKeybinding(kb["workspace.local"], e)) {
        return hit(() => {
          closePalette();
          closeThemes(true);
          void switchTo("local");
        });
      }
      if (matchesKeybinding(kb["workspace.r2"], e)) {
        return hit(() => switchCloudProvider("r2"));
      }
      if (matchesKeybinding(kb["workspace.gdrive"], e)) {
        return hit(() => switchCloudProvider("gdrive"));
      }
      if (matchesKeybinding(kb["workspace.toggleCloud"], e)) {
        if (cloudRef.current !== "off") return hit(() => pressCloud());
      }
      if (matchesKeybinding(kb["file.copyAll"], e)) return hit(() => copyAll());
      if (matchesKeybinding(kb["settings.theme"], e)) return hit(() => openThemes());
      if (matchesKeybinding(kb["run.format"], e)) return hit(() => void formatShown());
      if (matchesKeybinding(kb["run.check"], e)) return hit(() => void checkShown());
      if (matchesKeybinding(kb["run.stop"], e)) {
        const activeRun = runsRef.current.run;
        if (activeRun && !activeRun.exit && !activeRun.failed) {
          return hit(() => runsRef.current.stop());
        }
      }
      if (matchesKeybinding(kb["app.checkUpdates"], e)) return hit(() => void checkForAppUpdates());
      if (matchesKeybinding(kb["app.installUpdate"], e)) {
        if (updateStateRef.current?.phase === "ready") return hit(() => void installAppUpdate());
      }
      if (matchesKeybinding(kb["snips.open"], e)) return hit(() => void toggleSnips("local"));
      if (matchesKeybinding(kb["snips.openR2"], e)) return hit(() => void toggleSnips("r2"));
      if (matchesKeybinding(kb["snips.openGdrive"], e)) {
        return hit(() => void toggleSnips("gdrive"));
      }
      if (matchesKeybinding(kb["snips.reload"], e)) return hit(() => void reloadSnipsNow());
      if (matchesKeybinding(kb["view.zoomIn"], e)) return hit(() => applyZoom(1));
      if (matchesKeybinding(kb["view.zoomOut"], e)) return hit(() => applyZoom(-1));
      if (matchesKeybinding(kb["view.zoomReset"], e)) return hit(() => applyZoom("reset"));
      if (paletteModeRef.current !== null || themeOpenRef.current) return;
      if (editorEl.current?.hidden) {
        if (matchesKeybinding(kb["file.save"], e)) return hit(saveShown);
        if (
          !(e.target instanceof HTMLTextAreaElement) &&
          (!(e.target instanceof HTMLInputElement) ||
            e.target.type === "color" ||
            e.target.type === "range")
        ) {
          if (matchesKeybinding(kb["edit.undo"], e)) return hit(() => runEditorCommand("cm:undo"));
          if (matchesKeybinding(kb["edit.redo"], e)) return hit(() => runEditorCommand("cm:redo"));
        }
      }
      if (
        matchesKeybinding(kb["tasks.toggleExpanded"], e) &&
        !isConfigKind(kindRef.current) &&
        (taskContextRef.current ||
          (taskSidebarOpenRef.current &&
            sidebarTabRef.current === "tasks" &&
            sidebarListRef.current))
      ) {
        return hit(() => {
          if (!e.repeat) toggleExpanded();
        });
      }
      if (matchesKeybinding(kb["nav.next"], e)) return hit(() => void navigate(1));
      if (matchesKeybinding(kb["nav.previous"], e)) return hit(() => void navigate(-1));
      // Cmd+1..Cmd+9 switch directly to task #1..#9 when a task list is open.
      if (
        activeTaskListRef.current &&
        e.metaKey &&
        !e.ctrlKey &&
        !e.altKey &&
        !e.shiftKey &&
        /^[1-9]$/.test(e.key)
      ) {
        const task = activeTaskListRef.current.tasks[Number(e.key) - 1];
        if (task) return hit(() => openTaskRelPath(task.mainFile));
      }
      // Before the editor sees it: Cmd+Enter or Opt+R would otherwise insert characters.
      if (matchesKeybinding(kb["run.allBlocks"], e)) return hit(() => runAllBlocksShown());
      if (matchesKeybinding(kb["run.code"], e))
        return hit(() => {
          if (!e.repeat || !isHttp(shownPath.current)) runShown();
        });
    };
    const autoSave = (event: Event) => {
      // Hiding the window blurs it. Leave the open cell editable until the user returns.
      if (event.type === "blur" || finishTableInput()) void saver.autoSaveNow();
    };
    const onFocus = () => {
      if (shownPath.current && isCloudPath(shownPath.current)) rpc.send.checkCloud({});
      // Summoning panqe with window.toggle should let the user type immediately.
      if (paletteModeRef.current !== null || themeOpenRef.current) return;
      const active = document.activeElement;
      if (
        !active ||
        active === document.body ||
        !active.closest(
          ".editor, .sketch, .http-playground, .palette, .prompt-form, .data-grid, .cm-panels, .output, .preview, .config-bar, .task-sidebar",
        )
      ) {
        editor.current?.focus();
      }
    };
    const stopToggle = onToggleSettings(() => void toggleSettings());
    const stopMenu = onMenuAction(runMenuAction);
    const stopSettings = onSettings(({ settings, error }) => {
      setError(error);
      // On error the settings are the ones already applied.
      if (error) return;
      if (settingsRef.current?.editor.fontSize !== settings.editor.fontSize) {
        zoomDeltaRef.current = 0;
      }
      if (settingsRef.current?.editor.wordWrap !== settings.editor.wordWrap) {
        wordWrapOverrideRef.current = undefined;
      }
      if (
        settingsRef.current?.local.workingDirectory !== settings.local.workingDirectory ||
        settingsRef.current?.cloud?.workingDirectory !== settings.cloud?.workingDirectory
      ) {
        taskLoadedKeyRef.current = undefined;
        explorerLoadedKeyRef.current = undefined;
      }
      settingsRef.current = settings;
      setAppIcon(settings.appIcon);
      configureLanguageServer(settings.editor);
      applyAppearance(settings);
      setWordWrapActive(wordWrapOverrideRef.current ?? settings.editor.wordWrap);
      saver.configure(autoSaveFor(settings, kindRef.current, shownPath.current));
      editor.current?.setTheme(settings.theme);
      void editor.current?.setOptions(effectiveOptions(settings.editor));
    });
    const stopKeybindings = onKeybindings(({ keybindings: nextKb, error }) => {
      setError(error);
      if (error) return;
      keybindingsRef.current = nextKb;
      setKeybindings(nextKb);
      editor.current?.setKeybindings(nextKb);
    });
    const stopSnips = onSnips(({ snips: nextSnips, error }) => {
      snipsRef.current = nextSnips;
      editor.current?.setSnips(nextSnips);
      if (error) setError(error);
      else setError((shown) => (shown?.startsWith(`${SNIPS_FILENAME} (`) ? undefined : shown));
    });
    const stopCloud = onCloud(({ status, provider, error }) => {
      const requested = openCloudWhenConnected.current;
      const open = !!requested && status === "connected";
      const matchesActiveProvider =
        !provider || !cloudProviderRef.current || provider === cloudProviderRef.current;
      const matchesConfiguredProvider =
        workspaceRef.current !== "cloud" && provider === settingsRef.current?.cloud?.provider;
      if (matchesActiveProvider || matchesConfiguredProvider || open || status === "connecting") {
        setCloudStatus(status);
        setActiveCloudProvider(provider);
      }
      if (error) setError(error);
      if (status === "connecting") return;
      openCloudWhenConnected.current = false;
      if (open) {
        void switchTo("cloud", undefined, typeof requested === "string" ? requested : undefined);
      } else if (status !== "connected") {
        const viewingDisconnectedSnips =
          kindRef.current === "snips" &&
          shownPath.current !== undefined &&
          isCloudPath(shownPath.current) &&
          (!provider || cloudProviderFromPath(shownPath.current) === provider);
        if (workspaceRef.current === "cloud" && matchesActiveProvider) {
          // Cloud turned off or signed out: back to the local file.
          workspaceRef.current = "local";
          setWorkspace("local");
          if (kindRef.current === "cloud" || viewingDisconnectedSnips) void switchTo("local");
        } else if (viewingDisconnectedSnips) {
          void returnToWorkspace();
        }
      }
    });
    const stopLspReset = onLanguageServerChange(() => editor.current?.refreshLanguageServer());
    const stopCli = onCli(runCliAction);
    const stopWorkspaceChanged = onWorkspaceChanged(applyWorkspaceChange);
    const stopCloudChanged = onCloudChanged((change) => {
      const { path, md5 } = change;
      if (path !== shownPath.current || !editor.current) {
        if (saver.isDirty(path)) setError(cloudChangedNotice(path));
        return;
      }
      if (isSketch(path)) finishSketchInput();
      if (!applyCloudChange(change, "auto", saver, editor.current, tableInput.current)) {
        setPendingCloudChange(change);
        setError(cloudChangedNotice(path));
        return;
      }
      const syncedAt = Date.now();
      lastSavedRef.current.set(path, syncedAt);
      setLastSavedAt(syncedAt);
      setShownDirty(false);
      setPendingCloudChange(undefined);
      rpc.send.cloudLoaded({ path, md5 });
    });
    const stopUpdate = onUpdate((next) => {
      setUpdateState(next);
      if (next.phase === "ready") {
        setUpdateDismissed(false);
        return;
      }
      if (next.phase === "applying") {
        flash(next.message ?? "restarting to install update…");
        return;
      }
      if (next.manual) {
        if (next.phase === "error" && next.error) setError(next.error);
        else if (next.message) flash(next.message);
      }
    });
    const pasteImage = (event: ClipboardEvent) => {
      const path = shownPath.current;
      const ed = editor.current;
      if (
        !path ||
        !ed ||
        closingRef.current ||
        hidingRef.current ||
        languageForPath(path) !== "markdown" ||
        !(event.target instanceof Element) ||
        !event.target.closest(".cm-content")
      )
        return;
      const image = clipboardImage(event.clipboardData);
      if (!image) return;
      event.preventDefault();
      event.stopPropagation();
      const version = ed.source().version(),
        cursor = ed.cursorOffset(),
        selection = ed.selectionText();
      void saveClipboardImage(path, image)
        .then((link) => {
          if (!mounted) return;
          if (
            path !== shownPath.current ||
            closingRef.current ||
            hidingRef.current ||
            version !== ed.source().version() ||
            cursor !== ed.cursorOffset() ||
            selection !== ed.selectionText()
          ) {
            setError("Selection changed. Saved beside " + fileName(path) + ": " + link);
            return;
          }
          ed.replaceSelection(link, "paste");
        })
        .catch((e) => setError(errorMessage(e)));
    };
    window.addEventListener("paste", pasteImage, true);
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("blur", autoSave);
    window.addEventListener("pagehide", autoSave);
    window.addEventListener("focus", onFocus);
    const stopReleasingTiles = releaseTilesWhenHidden();
    const onVisibility = () => rpc.send.windowHidden({ hidden: document.hidden });
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      mounted = false;
      stopReleasingTiles();
      document.removeEventListener("visibilitychange", onVisibility);
      clearTimeout(toastTimer.current);
      stopClose();
      saver.dispose();
      editor.current?.dispose();
      editor.current = null;
      stopToggle();
      stopMenu();
      stopSettings();
      stopKeybindings();
      stopSnips();
      stopCloud();
      stopCloudChanged();
      stopCli();
      stopLspReset();
      stopWorkspaceChanged();
      stopUpdate();
      window.removeEventListener("paste", pasteImage, true);
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("blur", autoSave);
      window.removeEventListener("pagehide", autoSave);
      window.removeEventListener("focus", onFocus);
    };
  }, []);

  const inSettings = kind === "settings";
  const inKeybindings = kind === "keybindings";
  const inSnips = kind === "snips";
  const inConfig = isConfigKind(kind);
  const snipsSource = inSnips ? snipsSourceForPath(shownFilePath) : undefined;
  const activeConfigPath = inConfig ? shownFilePath : undefined;
  const isMarkdownFile =
    !inConfig && !!shownFilePath && languageForPath(shownFilePath) === "markdown";
  const isMdxFile = isMarkdownFile && !!shownFilePath && /\.mdx$/i.test(shownFilePath);
  const previewVisible = previewOpen && isMarkdownFile;

  const taskContext = !inConfig ? parseTaskContext(shownFilePath, workspaceRoot) : undefined;
  const activeTaskList: TaskList | undefined = taskContext
    ? (taskLists.find((l) => l.name === taskContext.listName) ?? {
        name: taskContext.listName,
        mainFile: taskListMainRelPath(taskContext.listName),
        files: taskContext.taskName ? [] : [taskContext.relPath],
        tasks: taskContext.taskName
          ? [
              {
                name: taskContext.taskName,
                done: false,
                mainFile: taskContext.relPath,
                files: [taskContext.relPath],
                subtasks: [],
              },
            ]
          : [],
      })
    : undefined;
  const activeTask =
    activeTaskList && taskContext?.taskName
      ? activeTaskList.tasks.find((t) => t.name === taskContext.taskName)
      : undefined;
  const sidebarList: TaskList | undefined =
    taskLists.find((l) => l.name === selectedSidebarList) ?? activeTaskList ?? taskLists[0];
  activeTaskListRef.current = activeTaskList;
  activeTaskRef.current = activeTask;
  taskContextRef.current = taskContext;
  sidebarListRef.current = sidebarList;

  const dirtyRelPaths = new Set(
    workspaceRoot
      ? saver
          .dirtyPaths()
          .filter((p) => p.startsWith(`${workspaceRoot.replace(/\/+$/, "")}/`))
          .map((p) => p.slice(workspaceRoot.replace(/\/+$/, "").length + 1))
      : [],
  );
  const kbBadge = (id: keyof Keybindings) => formatShortcutDisplay(keybindings[id]) || undefined;
  const cloudShown = cloudButton(
    cloud,
    workspace,
    cloudBusy,
    cloudProvider,
    kbBadge("workspace.toggleCloud"),
  );
  const canReloadCloud =
    !!pendingCloudChange && pendingCloudChange.path === shownPath.current && !closing;
  const dirtyNames = new Set(
    saver
      .dirtyPaths()
      .filter((path) => {
        if (parseTaskContext(path, workspaceRoot)) return false;
        if (workspaceRoot) {
          const rootPrefix = `${workspaceRoot.replace(/\/+$/, "")}/`;
          return path.startsWith(rootPrefix) && !path.slice(rootPrefix.length).includes("/");
        }
        return workspace === "cloud"
          ? cloudProvider
            ? path.startsWith(`${CLOUD_ROOT}/${cloudProvider}/`)
            : path.startsWith(`${CLOUD_ROOT}/`)
          : !path.startsWith(`${CLOUD_ROOT}/`) &&
              path !== settingsPath.current &&
              path !== keybindingsFilePathRef.current;
      })
      .map(fileName),
  );

  const symbols = useMemo(
    () => (symbolSnapshot.path ? extractSymbols(symbolSnapshot.path, symbolSnapshot.text) : []),
    [symbolSnapshot],
  );

  const isRunning = !!runs.run && !runs.run.exit && !runs.run.failed;

  const paletteCommands: PaletteCommand[] =
    paletteMode === null
      ? EMPTY_COMMANDS
      : [
          {
            id: "settings:theme",
            label: "settings: change theme",
            keywords: "theme color overload appearance",
            shortcut: kbBadge("settings.theme"),
            run: () => openThemes(),
          },
          {
            id: "settings:open",
            label: "settings: open",
            keywords: "config preferences json",
            shortcut: kbBadge("settings.open"),
            current: inSettings,
            currentLabel: "open",
            run: () => {
              closePalette();
              void toggleSettings();
            },
          },
          {
            id: "settings:keybindings",
            label: "settings: open keybindings",
            keywords: "shortcuts hotkeys keymap json",
            shortcut: kbBadge("settings.keybindings"),
            current: inKeybindings,
            currentLabel: "open",
            run: () => {
              closePalette();
              void toggleKeybindings();
            },
          },
          {
            id: "snips:open-local",
            label: "snips: open (local)",
            keywords: "snippets expand template json local disk",
            shortcut: kbBadge("snips.open"),
            current: inSnips && snipsSource === "local",
            currentLabel: "open",
            run: () => {
              closePalette();
              void toggleSnips("local");
            },
          },
          {
            id: "snips:open-r2",
            label: "snips: open (r2)",
            keywords: "snippets expand template json cloudflare cloud r2",
            shortcut: kbBadge("snips.openR2"),
            current: inSnips && snipsSource === "r2",
            currentLabel: "open",
            run: () => {
              closePalette();
              void toggleSnips("r2");
            },
          },
          {
            id: "snips:open-gdrive",
            label: "snips: open (gdrive)",
            keywords: "snippets expand template json google drive cloud gdrive",
            shortcut: kbBadge("snips.openGdrive"),
            current: inSnips && snipsSource === "gdrive",
            currentLabel: "open",
            run: () => {
              closePalette();
              void toggleSnips("gdrive");
            },
          },
          {
            id: "snips:reload",
            label: "snips: reload",
            keywords: "snippets refresh cloud local gdrive r2",
            shortcut: kbBadge("snips.reload"),
            run: () => {
              closePalette();
              void reloadSnipsNow();
              editor.current?.focus();
            },
          },
          {
            id: "http:open",
            label: "http: open scratch.http",
            keywords: "playground request rest curl",
            run: () => {
              closePalette();
              openWorkspaceFile("scratch.http");
            },
          },
          {
            id: "run:code",
            label: isHttp(shownFilePath) ? "http: send request" : "run: code",
            keywords: isHttp(shownFilePath) ? "run http request send" : "execute bun script test",
            shortcut: kbBadge("run.code"),
            run: () => {
              closePalette();
              runShown();
              editor.current?.focus();
            },
          },
          {
            id: "run:all-blocks",
            label: "run: all code blocks",
            keywords: "execute markdown md mdx embed fences test",
            shortcut: kbBadge("run.allBlocks"),
            run: () => {
              closePalette();
              runAllBlocksShown();
              editor.current?.focus();
            },
          },
          {
            id: "run:format",
            label: "run: format",
            keywords: "bun fmt pretty print json markdown",
            shortcut: kbBadge("run.format"),
            run: () => {
              closePalette();
              void formatShown();
              editor.current?.focus();
            },
          },
          {
            id: "run:check",
            label: "run: check",
            keywords: "typecheck typescript diagnostics bun check",
            shortcut: kbBadge("run.check"),
            run: () => {
              closePalette();
              void checkShown();
              editor.current?.focus();
            },
          },
          ...(isRunning
            ? [
                {
                  id: "run:stop",
                  label: "run: stop",
                  keywords: "kill cancel script",
                  shortcut: kbBadge("run.stop"),
                  run: () => {
                    closePalette();
                    runs.stop();
                    editor.current?.focus();
                  },
                } satisfies PaletteCommand,
              ]
            : []),
          {
            id: "file:create",
            label: "file: new",
            create: "file",
            keywords: "create scratch file",
            shortcut: kbBadge("file.create"),
            run: () => {},
          },
          {
            id: "sketch:new",
            label: "sketch: new",
            create: "sketch",
            keywords: "create drawing canvas svg",
            run: () => {},
          },
          {
            id: "http:new",
            label: "http: new",
            create: "http",
            keywords: "create playground request rest",
            run: () => {},
          },
          {
            id: "file:rename",
            label: "file: rename",
            keywords: "move filename",
            shortcut: kbBadge("file.rename"),
            run: () => {
              closePalette();
              setError("open a local or cloud file to rename it.");
              editor.current?.focus();
            },
          },
          {
            id: "file:switch",
            label: "file: switch",
            keywords: "open quick file",
            shortcut: kbBadge("file.switch"),
            run: () => {},
          },
          {
            id: "file:save",
            label: "file: save",
            keywords: "write disk upload",
            shortcut: kbBadge("file.save"),
            run: () => {
              closePalette();
              saveShown();
              editor.current?.focus();
            },
          },
          ...(inConfig || activeTaskList || sketch
            ? [
                {
                  id: "file:close",
                  label: "file: close (back to scratch)",
                  keywords: "exit return settings keybindings snips snippets tasks",
                  shortcut: kbBadge("file.close"),
                  run: () => {
                    closePalette();
                    if (isConfigKind(kindRef.current)) void returnToWorkspace();
                    else if (sketch) exitSketch();
                    else exitTaskView();
                  },
                } satisfies PaletteCommand,
              ]
            : []),
          {
            id: "file:copy-all",
            label: "file: copy all",
            keywords: "clipboard document",
            shortcut: kbBadge("file.copyAll"),
            run: () => {
              closePalette();
              copyAll();
              editor.current?.focus();
            },
          },
          {
            id: "view:toggle-tasks",
            label: "view: toggle tasks",
            keywords: "task list checklist panel sidebar scratch switch back",
            shortcut: kbBadge("view.toggleTasks"),
            current: !!activeTaskList && taskSidebarOpen && sidebarTab === "tasks",
            currentLabel: "open",
            run: () => void toggleTasks(),
          },
          {
            id: "view:toggle-sketch",
            label: "view: toggle sketch",
            keywords: "draw brainstorm whiteboard canvas svg",
            shortcut: kbBadge("view.toggleSketch"),
            current: !!sketch,
            currentLabel: "open",
            run: toggleSketch,
          },
          {
            id: "nav:next",
            label: "nav: open next file or task",
            keywords: "below down navigate task",
            shortcut: kbBadge("nav.next"),
            run: () => void navigate(1),
          },
          {
            id: "nav:previous",
            label: "nav: open previous file or task",
            keywords: "above up navigate task",
            shortcut: kbBadge("nav.previous"),
            run: () => void navigate(-1),
          },
          {
            id: "view:toggle-explorer",
            label: "view: toggle files explorer",
            keywords: "sidebar files tree workspace browser",
            shortcut: kbBadge("view.toggleExplorer"),
            current: taskSidebarOpen && sidebarTab === "files",
            currentLabel: "open",
            run: () => {
              closePalette();
              toggleExplorerSidebar();
              editor.current?.focus();
            },
          },
          {
            id: "tasks:open",
            label: "tasks: open",
            keywords: "task lists tasks sprint",
            shortcut: kbBadge("tasks.open"),
            current: !!activeTaskList,
            currentLabel: activeTaskList?.name,
            run: () => {},
          },
          {
            id: "tasks:create-list",
            label: "tasks: new list",
            keywords: "create task list sprint folder",
            shortcut: kbBadge("tasks.createList"),
            run: () => {},
          },
          {
            id: "tasks:create-task",
            label: "tasks: new",
            keywords: "create task item subtask",
            shortcut: kbBadge("tasks.newTask"),
            run: () => {},
          },
          {
            id: "tasks:create-from-template",
            label: "tasks: new from template",
            keywords: "create task from template reuse copy",
            run: () => {
              const list = activeTaskList ?? (taskSidebarOpen ? sidebarList : undefined);
              if (list) return openTemplates({ list });
              closePalette();
              setError("open a task list first to create a task.");
              editor.current?.focus();
            },
          },
          {
            id: "tasks:create-file",
            label: "tasks: new file",
            keywords: "create file add sibling json ts notes in task",
            shortcut: kbBadge("tasks.createFile"),
            run: () => {
              closePalette();
              setError("open a task list or task first to create a file inside it.");
              editor.current?.focus();
            },
          },
          ...(activeTaskList
            ? [
                {
                  id: "tasks:toggle-expanded",
                  label: activeTask
                    ? "tasks: collapse or expand task"
                    : "tasks: collapse or expand list",
                  keywords: "toggle fold unfold checklist",
                  shortcut: kbBadge("tasks.toggleExpanded"),
                  run: () => {
                    closePalette();
                    toggleExpanded();
                    editor.current?.focus();
                  },
                } satisfies PaletteCommand,
                {
                  id: "tasks:overview",
                  label: "tasks: list overview",
                  keywords: "main task list notes",
                  shortcut: kbBadge("tasks.overview"),
                  run: () => {
                    closePalette();
                    openTaskRelPath(activeTaskList.mainFile);
                  },
                } satisfies PaletteCommand,
                {
                  id: "tasks:rename-list",
                  label: "tasks: rename list",
                  keywords: "edit task list name",
                  shortcut: kbBadge("tasks.renameList"),
                  run: () => {},
                } satisfies PaletteCommand,
                ...(activeTask
                  ? [
                      {
                        id: "tasks:toggle-done",
                        label: activeTask.done
                          ? "tasks: mark task undone"
                          : "tasks: mark task done",
                        keywords: "complete check finish checkbox",
                        shortcut: kbBadge("tasks.toggleDone"),
                        current: activeTask.done,
                        currentLabel: "done",
                        run: () => {
                          closePalette();
                          void handleToggleTaskDone(activeTask);
                          editor.current?.focus();
                        },
                      } satisfies PaletteCommand,
                      {
                        id: "tasks:rename-task",
                        label: "tasks: rename task",
                        keywords: "edit task name",
                        shortcut: kbBadge("tasks.renameTask"),
                        run: () => {},
                      } satisfies PaletteCommand,
                      {
                        id: "tasks:save-template",
                        label: "tasks: save task as template",
                        keywords: "reuse copy new template",
                        run: () => openTemplates({ list: activeTaskList, task: activeTask }),
                      } satisfies PaletteCommand,
                      {
                        id: "tasks:delete-task",
                        label: "tasks: delete task",
                        keywords: "remove task",
                        shortcut: kbBadge("tasks.deleteTask"),
                        run: () => {
                          closePalette();
                          void handleDeleteTask(activeTask);
                        },
                      } satisfies PaletteCommand,
                    ]
                  : []),
                ...(taskContext &&
                taskContext.relPath !== (activeTask?.mainFile ?? activeTaskList.mainFile)
                  ? [
                      {
                        id: "tasks:delete-file",
                        label: "tasks: delete current file",
                        keywords: "remove sibling file",
                        shortcut: kbBadge("tasks.deleteFile"),
                        run: () => {
                          closePalette();
                          void handleDeleteTaskFile(taskContext.relPath);
                        },
                      } satisfies PaletteCommand,
                    ]
                  : []),
                ...(
                  [
                    ["local", undefined],
                    ["cloud", "r2"],
                    ["cloud", "gdrive"],
                  ] as const
                )
                  .filter(
                    ([kind, prov]) =>
                      kind !== workspace || (kind === "cloud" && prov !== cloudProvider),
                  )
                  .map(
                    ([kind, prov]) =>
                      ({
                        id: `tasks:move-list-${prov ?? kind}`,
                        label: `tasks: move list to ${prov ?? kind}`,
                        keywords: "transfer copy task list workspace cloud local r2 gdrive drive",
                        run: () => {
                          closePalette();
                          void handleMoveTaskList(activeTaskList, kind, prov);
                        },
                      }) satisfies PaletteCommand,
                  ),
                {
                  id: "tasks:delete-list",
                  label: "tasks: delete list",
                  keywords: "remove task list folder",
                  shortcut: kbBadge("tasks.deleteList"),
                  run: () => {
                    closePalette();
                    void handleDeleteTaskList(activeTaskList);
                  },
                } satisfies PaletteCommand,
              ]
            : []),
          {
            id: "workspace:local",
            label: "workspace: local",
            keywords: "disk folder scratch",
            shortcut: kbBadge("workspace.local"),
            current: !inConfig && workspace === "local",
            currentLabel: "open",
            run: () => {
              closePalette();
              void switchTo("local");
            },
          },
          {
            id: "workspace:r2",
            label: "workspace: r2",
            keywords: "cloudflare cloud s3 bucket",
            shortcut: kbBadge("workspace.r2"),
            current: !inConfig && workspace === "cloud" && cloudProvider === "r2",
            currentLabel: "open",
            run: () => switchCloudProvider("r2"),
          },
          {
            id: "workspace:gdrive",
            label: "workspace: gdrive",
            keywords: "google drive cloud",
            shortcut: kbBadge("workspace.gdrive"),
            current: !inConfig && workspace === "cloud" && cloudProvider === "gdrive",
            currentLabel: "open",
            run: () => switchCloudProvider("gdrive"),
          },
          ...(cloud !== "off"
            ? [
                {
                  id: "workspace:toggle-cloud",
                  label: "workspace: toggle local / cloud",
                  keywords: "switch remote",
                  shortcut: kbBadge("workspace.toggleCloud"),
                  run: () => pressCloud(),
                } satisfies PaletteCommand,
              ]
            : []),
          ...(!inConfig && shownFilePath && /\.(csv|json)$/i.test(shownFilePath)
            ? [
                {
                  id: "view:data-table",
                  label: "view: data table",
                  keywords: "grid spreadsheet csv json filter sort",
                  current: tableSource !== undefined,
                  shortcut: kbBadge("view.dataTable"),
                  run: toggleTable,
                },
              ]
            : []),
          ...(!inConfig && !sketch && tableSource === undefined
            ? [
                {
                  id: "edit:fill-prompt",
                  label: "edit: fill prompt template",
                  keywords: "placeholders form copy",
                  shortcut: kbBadge("prompt.fill"),
                  run: fillPrompt,
                },
              ]
            : []),
          {
            id: "view:markdown-preview",
            label: "view: markdown preview",
            keywords: "render md mdx split preview",
            shortcut: kbBadge("view.markdownPreview"),
            current: previewVisible,
            currentLabel: "open",
            run: () => {
              closePalette();
              togglePreview();
              editor.current?.focus();
            },
          },
          {
            id: "view:toggle-word-wrap",
            label: "view: toggle word wrap",
            keywords: "line wrap soft wrap nowrap",
            shortcut: kbBadge("view.toggleWordWrap"),
            current: wordWrapActive,
            currentLabel: "on",
            run: () => {
              closePalette();
              toggleWordWrap();
              editor.current?.focus();
            },
          },
          {
            id: "go:symbol",
            label: "go: symbol / outline",
            keywords: "heading function jump outline @",
            shortcut: kbBadge("palette.symbols"),
            run: () => {},
          },
          {
            id: "editor:jump-forward",
            label: "editor: jump to match (forward)",
            keywords: "vim t motion sneak leap flash find",
            shortcut: kbBadge("edit.jumpForward"),
            run: () => {
              closePalette();
              editor.current?.startJump("forward");
            },
          },
          {
            id: "editor:jump-backward",
            label: "editor: jump to match (backward)",
            keywords: "vim T motion sneak leap flash find",
            shortcut: kbBadge("edit.jumpBackward"),
            run: () => {
              closePalette();
              editor.current?.startJump("backward");
            },
          },
          {
            id: "view:zoom-in",
            label: "view: zoom in",
            keywords: "font size larger bigger",
            shortcut: kbBadge("view.zoomIn"),
            run: () => {
              closePalette();
              applyZoom(1);
              editor.current?.focus();
            },
          },
          {
            id: "view:zoom-out",
            label: "view: zoom out",
            keywords: "font size smaller",
            shortcut: kbBadge("view.zoomOut"),
            run: () => {
              closePalette();
              applyZoom(-1);
              editor.current?.focus();
            },
          },
          {
            id: "view:zoom-reset",
            label: "view: reset zoom",
            keywords: "font size default",
            shortcut: kbBadge("view.zoomReset"),
            run: () => {
              closePalette();
              applyZoom("reset");
              editor.current?.focus();
            },
          },
          {
            id: "view:toggle-float",
            label: "view: toggle float on top",
            keywords: "always on top pin window",
            shortcut: kbBadge("view.toggleFloat"),
            run: () => {
              closePalette();
              rpc.send.toggleFloat({});
              flash("toggled float on top");
              editor.current?.focus();
            },
          },
          ...(updateState?.phase === "ready"
            ? [
                {
                  id: "app:install-update",
                  label: updateState.version
                    ? `app: restart to update (v${updateState.version})`
                    : "app: restart to update",
                  keywords: "upgrade install release version",
                  shortcut: kbBadge("app.installUpdate"),
                  run: () => {
                    closePalette();
                    void installAppUpdate();
                  },
                },
              ]
            : []),
          {
            id: "app:check-updates",
            label: "app: check for updates",
            keywords: "upgrade release version download",
            shortcut: kbBadge("app.checkUpdates"),
            run: () => {
              closePalette();
              void checkForAppUpdates();
              editor.current?.focus();
            },
          },
          {
            id: "edit:sort-lines-asc",
            label: "edit: sort lines ascending",
            keywords: "order alphabetize a-z",
            shortcut: kbBadge("edit.sortLines"),
            run: () => {
              closePalette();
              const changed = editor.current?.sortLines("asc");
              flash(changed ? "sorted lines (A→Z)" : "lines already sorted");
              editor.current?.focus();
            },
          },
          {
            id: "edit:sort-lines-desc",
            label: "edit: sort lines descending",
            keywords: "order reverse z-a",
            shortcut: kbBadge("edit.sortLinesDesc"),
            run: () => {
              closePalette();
              const changed = editor.current?.sortLines("desc");
              flash(changed ? "sorted lines (Z→A)" : "lines already sorted");
              editor.current?.focus();
            },
          },
          {
            id: "edit:dedupe-lines",
            label: "edit: remove duplicate lines",
            keywords: "unique deduplicate uniq",
            shortcut: kbBadge("edit.deduplicateLines"),
            run: () => {
              closePalette();
              const removed = editor.current?.deduplicateLines() ?? 0;
              flash(
                removed > 0
                  ? `removed ${removed} duplicate ${removed === 1 ? "line" : "lines"}`
                  : "no duplicate lines",
              );
              editor.current?.focus();
            },
          },
          {
            id: "edit:wrap-fence",
            label: "edit: wrap in code block",
            keywords: "markdown fence backticks",
            shortcut: kbBadge("edit.wrapCodeBlock"),
            run: () => {
              closePalette();
              editor.current?.wrapCodeBlock();
              editor.current?.focus();
            },
          },
          ...(() => {
            const lang = shownFilePath ? languageForPath(shownFilePath) : undefined;
            if (isConfigKind(kind) || (lang !== "markdown" && lang !== "plaintext")) return [];
            return [
              {
                id: "edit:toggle-bold",
                label: "edit: toggle bold",
                keywords: "markdown strong format **",
                shortcut: kbBadge("edit.toggleBold"),
                run: () => {
                  closePalette();
                  editor.current?.toggleInlineFormat("**");
                  editor.current?.focus();
                },
              },
              {
                id: "edit:toggle-italic",
                label: "edit: toggle italic",
                keywords: "markdown emphasis format *",
                shortcut: kbBadge("edit.toggleItalic"),
                run: () => {
                  closePalette();
                  editor.current?.toggleInlineFormat("*");
                  editor.current?.focus();
                },
              },
              {
                id: "edit:toggle-strikethrough",
                label: "edit: toggle strikethrough",
                keywords: "markdown strike delete format ~~",
                shortcut: kbBadge("edit.toggleStrikethrough"),
                run: () => {
                  closePalette();
                  editor.current?.toggleInlineFormat("~~");
                  editor.current?.focus();
                },
              },
              {
                id: "edit:toggle-checkbox",
                label: "edit: toggle checkbox",
                keywords: "markdown task list task check uncheck [ ] [x]",
                shortcut:
                  kbBadge("edit.toggleCheckbox") ??
                  (!activeTask ? kbBadge("tasks.toggleDone") : undefined),
                run: () => {
                  closePalette();
                  editor.current?.toggleCheckbox();
                  editor.current?.focus();
                },
              },
            ] satisfies PaletteCommand[];
          })(),
          {
            id: "edit:next-placeholder",
            label: "edit: next template placeholder",
            keywords: "template jump variable",
            shortcut: kbBadge("edit.nextPlaceholder"),
            run: () => {
              closePalette();
              if (!editor.current?.jumpPlaceholder(true)) flash("no {{placeholders}} in file");
              editor.current?.focus();
            },
          },
          {
            id: "edit:prev-placeholder",
            label: "edit: previous template placeholder",
            keywords: "template jump variable",
            shortcut: kbBadge("edit.prevPlaceholder"),
            run: () => {
              closePalette();
              if (!editor.current?.jumpPlaceholder(false)) flash("no {{placeholders}} in file");
              editor.current?.focus();
            },
          },
          ...EDITOR_COMMANDS.map<PaletteCommand>((cmd) => ({
            id: cmd.id,
            label: cmd.label,
            keywords: "codemirror",
            shortcut: kbBadge(cmd.keybinding) ?? cmd.fallbackShortcut,
            run: () => {
              closePalette();
              runEditorCommand(cmd.id);
            },
          })),
        ];

  const startPreviewResize = (event: React.MouseEvent) => {
    event.preventDefault();
    const available = window.innerWidth - (editorEl.current?.getBoundingClientRect().left ?? 0);
    const move = (e: MouseEvent) => {
      const pct = ((window.innerWidth - e.clientX) / Math.max(1, available)) * 100;
      setPreviewWidthPct(Math.max(20, Math.min(80, pct)));
    };
    const up = () => {
      window.removeEventListener("mousemove", move);
      window.removeEventListener("mouseup", up);
    };
    window.addEventListener("mousemove", move);
    window.addEventListener("mouseup", up);
  };

  const copyConfigPath = () => {
    if (!activeConfigPath) return;
    void copyText(activeConfigPath).then((ok) => {
      if (ok) {
        flash(
          inKeybindings
            ? "copied keybindings path"
            : inSnips
              ? "copied snips path"
              : "copied config path",
        );
      }
    });
  };

  const appStyle = {
    ...(runs.run && outputHeight ? { "--output-h": `${outputHeight}px` } : {}),
    ...(sidebarWidth ? { "--sidebar-size": `${sidebarWidth}px` } : {}),
    ...(previewVisible && !previewFull
      ? { "--preview-w": `calc((100vw - var(--sidebar-w, 0px)) * ${previewWidthPct / 100})` }
      : {}),
  } as CSSProperties;

  const activeWorkspaceFile =
    kind === workspace ? workspaceFileName(shownFilePath, workspaceRoot) : undefined;
  const settingsShortcut = kbBadge("settings.open");

  const headerMode = inConfig && activeConfigPath ? "config" : undefined;
  const configBadgeLabel = inKeybindings
    ? "keybindings"
    : inSnips
      ? snipsSource === "local"
        ? "snips"
        : `snips · ${snipsSource}`
      : "config";
  const sidebarVisible = taskSidebarOpen && (sidebarTab === "files" || !inConfig);
  const activeTaskSubDone = activeTask ? activeTask.subtasks.filter((s) => s.done).length : 0;
  const activeTaskSubTotal = activeTask ? activeTask.subtasks.length : 0;
  const shownIsCloud = !!shownFilePath && isCloudPath(shownFilePath);
  const shownCloudProvider = shownFilePath
    ? (cloudProviderFromPath(shownFilePath) ?? cloudProvider)
    : cloudProvider;

  return (
    <div
      className="app"
      data-output={runs.run ? "" : undefined}
      data-header={headerMode}
      data-sidebar={sidebarVisible ? "" : undefined}
      data-preview={previewVisible ? (previewFull ? "full" : "split") : undefined}
      style={appStyle}
    >
      {cloudBusy && (
        <div
          className="cloud-progress"
          role="progressbar"
          aria-label={`syncing with ${cloudLabel(shownCloudProvider)}`}
        />
      )}
      {inConfig && activeConfigPath && (
        <div
          className={cloud !== "off" ? "config-bar has-cloud" : "config-bar"}
          role="region"
          aria-label="configuration file location"
        >
          <span className="config-label">{configBadgeLabel}</span>
          <button
            type="button"
            className="config-path"
            title={`click to copy path: ${activeConfigPath}`}
            onClick={copyConfigPath}
          >
            {activeConfigPath}
          </button>
          {inSettings && (
            <div className="app-icons" role="group" aria-label="App icon">
              App icon
              {APP_ICONS.map(({ id, name }) => (
                <button
                  type="button"
                  key={id}
                  title={`${name} (${id})`}
                  aria-label={`${name} (${id})`}
                  aria-pressed={id === appIcon}
                  disabled={closing}
                  onClick={() => void selectAppearance({ appIcon: id })}
                >
                  <img src={`icons/${id}.svg`} alt="" />
                </button>
              ))}
            </div>
          )}
          <button
            type="button"
            className="config-close"
            title={
              kbBadge("file.close")
                ? `close and return to scratch (${kbBadge("file.close")})`
                : "close and return to scratch"
            }
            aria-label="close configuration file"
            onClick={() => void returnToWorkspace()}
          >
            ×
          </button>
        </div>
      )}
      {sidebarVisible && (
        <TaskSidebar
          key={workspaceCacheKey(workspace, cloudProvider, workspaceRoot)}
          expansion={expansion}
          onExpansion={updateExpansion}
          toggleExpandedShortcut={kbBadge("tasks.toggleExpanded")}
          onResize={setSidebarWidth}
          tab={inConfig ? "files" : sidebarTab}
          onSelectTab={(nextTab) => {
            if (inConfig && nextTab === "tasks") {
              void returnToWorkspace().then(() => {
                if (!isConfigKind(kindRef.current)) selectSidebarTab("tasks");
              });
              return;
            }
            selectSidebarTab(nextTab);
          }}
          list={sidebarList}
          lists={taskLists}
          loading={taskLoading}
          inTaskView={!!activeTaskList}
          showShortcuts={!!activeTaskList && activeTaskList.name === sidebarList?.name}
          activeTask={activeTaskList?.name === sidebarList?.name ? activeTask : undefined}
          activeRelPath={taskContext?.relPath}
          activeLine={activeTask ? cursorLine : undefined}
          dirtyRelPaths={dirtyRelPaths}
          workspace={workspace}
          cloudProvider={cloudProvider}
          files={explorerFiles}
          httpRequests={(name) =>
            workspaceRoot ? httpRequests[`${workspaceRoot.replace(/\/+$/, "")}/${name}`] : undefined
          }
          filesLoading={explorerLoading}
          activeFileName={activeWorkspaceFile}
          activeConfigName={inConfig && shownFilePath ? fileName(shownFilePath) : undefined}
          dirtyFileNames={dirtyNames}
          exitShortcut={kbBadge("file.close")}
          sidebarShortcut={kbBadge("view.toggleTasks")}
          explorerShortcut={kbBadge("view.toggleExplorer")}
          openTasksShortcut={kbBadge("tasks.open")}
          toggleDoneShortcut={kbBadge("tasks.toggleDone")}
          onSelectList={(name) => {
            setSelectedSidebarList(name);
            if (activeTaskList && name !== activeTaskList.name) {
              const target = taskLists.find((l) => l.name === name);
              if (target) openTaskRelPath(target.mainFile);
            }
          }}
          onCreateList={(name) => void handleCreateTaskList(name, !!activeTaskList)}
          onOpenTaskSwitcher={() => openPalette("tasks")}
          onToggleTaskDone={(list, task) => void handleToggleTaskDone(task, list)}
          onToggleSubtask={(list, task, sub) => void handleToggleSubtask(list, task, sub)}
          onOpenSubtask={(task, line) => void handleOpenSubtask(task, line)}
          onQuickAddSubtask={(list, task, text) => void handleQuickAddSubtask(list, task, text)}
          onOpenRelPath={openTaskRelPath}
          onQuickAddTask={(list, name) => void handleCreateTask(name, list, !!activeTaskList)}
          onDeleteTask={(list, task) => void handleDeleteTask(task, list)}
          onSaveTemplate={(list, task) => openTemplates({ list, task })}
          onUseTemplate={(list) => openTemplates({ list })}
          onNewTaskFile={(list, task) => {
            pendingFileListRef.current = list;
            pendingFileTaskRef.current = task;
            taskFileAtListRootRef.current = false;
            openPalette("create-task-file");
          }}
          onNewListFile={(list) => {
            pendingFileListRef.current = list;
            pendingFileTaskRef.current = undefined;
            taskFileAtListRootRef.current = true;
            openPalette("create-task-file");
          }}
          onDeleteFile={(list, relPath) => void handleDeleteTaskFile(relPath, list)}
          onExitTask={exitTaskView}
          onOpenFile={openWorkspaceFile}
          onCreateFile={openWorkspaceFile}
          onNewTask={(name) => openPalette("tasks", name)}
          onRequestRename={async (name) => {
            const root = workspaceRootRef.current;
            const isTarget = () => workspaceFileName(shownPath.current, root) === name;
            if (!isTarget()) await switchTo(workspace, name, activeTaskProvider());
            if (isTarget() && !switching.current && !isConfigKind(kindRef.current))
              openPalette("rename");
          }}
          onFileError={(msg) => setError(msg)}
          onClose={() => {
            sidebarUserToggledRef.current = false;
            setTaskSidebarOpen(false);
            editor.current?.focus();
          }}
        />
      )}
      {promptSource !== undefined && (
        <PromptForm
          source={promptSource}
          close={(copied) => {
            setPromptSource(undefined);
            if (copied) flash("prompt copied");
            requestAnimationFrame(() => editor.current?.focus());
          }}
        />
      )}
      {tableSource !== undefined && shownFilePath && (
        <TableView
          ref={tableInput}
          source={tableSource}
          json={/\.json$/i.test(shownFilePath)}
          close={closeTable}
          canEdit={() =>
            !switching.current && !renaming.current && !closingRef.current && !hidingRef.current
          }
          replace={(text) => {
            if (
              closingRef.current ||
              hidingRef.current ||
              shownFilePath !== shownPath.current ||
              editor.current?.text() !== tableSource
            )
              return false;
            editor.current.replace(text);
            return true;
          }}
        />
      )}
      <div
        ref={editorEl}
        className="editor"
        hidden={!!sketch || tableSource !== undefined || httpSource !== undefined}
      />
      {httpSource !== undefined && shownFilePath && isHttp(shownFilePath) && (
        <HttpPlayground
          key={shownFilePath}
          path={shownFilePath}
          workspace={workspaceCacheKey(workspace, cloudProvider, workspaceRoot)}
          source={httpSource}
          shortcut={kbBadge("run.code")}
          sendRef={httpSend}
          history={httpHistory}
          setHistory={setHttpHistory}
          change={(source) => {
            if (shownFilePath === shownPath.current && !closingRef.current && !hidingRef.current)
              editor.current?.replace(source);
          }}
        />
      )}
      {sketch && (
        <Sketch
          key={shownFilePath}
          doc={sketch}
          onError={(error) => setError(errorMessage(error))}
          keybindings={keybindings}
          grid={sketchGrid}
          toggleGrid={() => setSketchGrid((value) => !value)}
          history={editor.current!.sketchHistory()}
          onHistory={(action) => editor.current?.runCommand(`cm:${action}`) ?? false}
          onChange={(doc, action) => {
            if (shownFilePath === shownPath.current && !closingRef.current && !hidingRef.current)
              editor.current?.replace({ doc, action });
          }}
          onExit={exitSketch}
        />
      )}
      {previewVisible && !previewFull && (
        <div
          className="preview-resize"
          role="separator"
          aria-orientation="vertical"
          aria-label="resize markdown preview"
          onMouseDown={startPreviewResize}
        />
      )}
      {previewVisible && shownFilePath && editor.current && (
        <MarkdownPreview
          filename={fileName(shownFilePath)}
          key={shownFilePath + ":" + previewDocument}
          editor={editor.current}
          isMdx={isMdxFile}
          full={previewFull}
          closeShortcut={kbBadge("view.markdownPreview")}
          runAllShortcut={kbBadge("run.allBlocks")}
          onRunAll={runAllBlocksShown}
          onToggleFull={() => setPreviewFull((f) => !f)}
          onClose={() => {
            closePreview();
            editor.current?.focus();
          }}
          actions={previewActions}
        />
      )}
      {fatal && <p className="fatal">{fatal}</p>}
      {error && (
        <div className="notice" role="status" title={error}>
          <span className="notice-text">{error}</span>
          {canReloadCloud && (
            <button type="button" className="notice-action" onClick={reloadCloudChange}>
              reload
            </button>
          )}
          <button
            type="button"
            className="notice-dismiss"
            aria-label="dismiss notice"
            onClick={() => setError(undefined)}
          >
            ×
          </button>
        </div>
      )}
      {!error && jumpStatus && (
        <p className="jump-pill" role="status">
          <span className="jump-dir">
            {jumpStatus.mode === "directional"
              ? jumpStatus.direction === "forward"
                ? "t ›"
                : "T ‹"
              : jumpStatus.scope === "full"
                ? "jump (file) ›"
                : "jump ›"}
          </span>
          <span className="jump-query">{jumpStatus.query || "type to jump…"}</span>
          {jumpStatus.query && (
            <span className={jumpStatus.count === 0 ? "jump-count none" : "jump-count"}>
              {jumpStatus.count === 0
                ? "no match"
                : `${jumpStatus.activeIndex + 1}/${jumpStatus.count}`}
            </span>
          )}
        </p>
      )}
      {!error && !jumpStatus && toast && (
        <p className="toast" role="status">
          {toast}
        </p>
      )}
      {!error && !jumpStatus && !toast && updateState?.phase === "ready" && !updateDismissed && (
        <div className="notice update-banner" role="status">
          <span className="notice-text">
            {updateState.version ? `update v${updateState.version} ready` : "update ready"}
          </span>
          <button type="button" className="notice-action" onClick={() => void installAppUpdate()}>
            restart to update
          </button>
          <button
            type="button"
            className="notice-dismiss"
            aria-label="dismiss update notice"
            onClick={() => setUpdateDismissed(true)}
          >
            ×
          </button>
        </div>
      )}
      {!error &&
        !jumpStatus &&
        !toast &&
        !(updateState?.phase === "ready" && !updateDismissed) &&
        selectionStats && <p className="stats">{selectionStats}</p>}
      {!error &&
        !jumpStatus &&
        !toast &&
        !(updateState?.phase === "ready" && !updateDismissed) &&
        !selectionStats &&
        !sidebarVisible &&
        !(previewVisible && previewFull) &&
        !inConfig &&
        shownFilePath && (
          <button
            type="button"
            className="file-pill"
            title={
              taskContext
                ? `${shownFilePath}${kbBadge("view.toggleTasks") ? ` — toggle tasks (${kbBadge("view.toggleTasks")})` : ""}`
                : `${shownFilePath}${kbBadge("view.toggleExplorer") ? ` — toggle files (${kbBadge("view.toggleExplorer")})` : ""}`
            }
            onClick={() => {
              if (taskContext) void toggleTasks();
              else toggleExplorerSidebar();
              editor.current?.focus();
            }}
          >
            {shownIsCloud && (
              <span className="file-pill-scope">{cloudShortLabel(shownCloudProvider ?? "r2")}</span>
            )}
            {shownDirty && <span className="task-tab-dirty" aria-hidden="true" />}
            <span className="file-pill-name">
              {taskContext
                ? taskContext.taskName
                  ? activeTask?.mainFile === taskContext.relPath
                    ? `${taskContext.listName} / ${taskContext.taskName}`
                    : `${taskContext.listName} / ${taskContext.taskName} / ${fileName(shownFilePath)}`
                  : `${taskContext.listName} / ${fileName(shownFilePath)}`
                : fileName(shownFilePath)}
            </span>
            {activeTaskSubTotal > 0 && (
              <span
                className={
                  activeTaskSubDone === activeTaskSubTotal
                    ? "file-pill-progress done"
                    : "file-pill-progress"
                }
              >
                {activeTaskSubDone}/{activeTaskSubTotal}
              </span>
            )}
          </button>
        )}
      {cloud !== "off" && (
        <button
          disabled={closing}
          type="button"
          className="icon-button cloud"
          data-state={cloudShown.state}
          data-syncing={cloudBusy ? "true" : undefined}
          aria-label={cloudShown.label}
          aria-pressed={cloud === "connected" ? workspace === "cloud" : undefined}
          title={cloudShown.label}
          onClick={pressCloud}
        >
          <CloudIcon />
        </button>
      )}
      {!error && (
        <SaveStatus
          syncing={cloudBusy && shownIsCloud}
          provider={shownCloudProvider}
          lastSavedAt={lastSavedAt}
          dirty={shownDirty}
          withHelp={inSettings}
        />
      )}
      {inSettings && (
        <button
          disabled={closing}
          type="button"
          className="icon-button help"
          aria-label="editor options reference"
          title="editor options reference (opens in browser)"
          onClick={() => rpc.send.openOptionsReference({})}
        >
          <HelpIcon />
        </button>
      )}
      <button
        disabled={closing}
        type="button"
        className="icon-button cog"
        aria-label={inSettings ? "back to file" : "settings"}
        aria-pressed={inSettings}
        title={
          inSettings
            ? `back to file${settingsShortcut ? ` (${settingsShortcut})` : ""}`
            : `settings${settingsShortcut ? ` (${settingsShortcut})` : ""}`
        }
        onClick={() => void toggleSettings()}
      >
        <CogIcon />
      </button>
      {paletteMode === "template" && templateRequest && (
        <TemplatePalette
          request={templateRequest}
          templates={taskTemplates}
          onSave={(list, task, name) => {
            closePalette();
            void handleSaveTemplate(list, task, name);
          }}
          onCreate={(list, template, name) => {
            closePalette();
            void handleCreateFromTemplate(list, template, name);
          }}
          onDelete={(name) => void handleDeleteTemplate(name)}
          onClose={() => {
            closePalette();
            editor.current?.focus();
          }}
        />
      )}
      {paletteMode !== null && paletteMode !== "template" && (
        <Palette
          key={taskToAdd ? "task-destination" : paletteMode}
          initialMode={paletteMode}
          workspace={workspace}
          cloudProvider={cloudProvider}
          files={paletteFiles}
          loading={paletteLoading}
          currentName={
            kind === workspace && shownFilePath && !taskContext
              ? fileName(shownFilePath)
              : undefined
          }
          activeWorkspaceFile={activeWorkspaceFile}
          dirtyNames={dirtyNames}
          commands={
            sketch || tableSource !== undefined || httpSource !== undefined
              ? paletteCommands.filter(availableWithHiddenEditor)
              : paletteCommands
          }
          symbols={symbols}
          taskLists={taskLists}
          taskToAdd={taskToAdd}
          activeTaskListName={
            pendingFileListRef.current?.name ??
            activeTaskList?.name ??
            (taskSidebarOpen ? sidebarList?.name : undefined)
          }
          activeTaskName={
            taskFileAtListRootRef.current
              ? undefined
              : (pendingFileTaskRef.current?.name ?? activeTask?.name)
          }
          onSelectFile={(filename) => {
            closePalette();
            openWorkspaceFile(filename);
          }}
          onRenameFile={(newFilename) => {
            closePalette();
            void renameShown(newFilename);
          }}
          onSelectSymbol={(line) => {
            closePalette();
            editor.current?.gotoLine(line);
          }}
          onOpenTaskList={(list) => {
            closePalette();
            if (taskToAdd) void handleCreateTask(taskToAdd, list);
            else openTaskRelPath(list.mainFile);
          }}
          onCreateTaskList={async (name) => {
            closePalette();
            const list = await handleCreateTaskList(name, !taskToAdd);
            if (taskToAdd && list && workspaceRoot === workspaceRootRef.current)
              await handleCreateTask(taskToAdd, list);
          }}
          onCreateTask={(name) => {
            closePalette();
            if (activeTaskList || (taskSidebarOpen && sidebarList)) void handleCreateTask(name);
            else openPalette("tasks", name);
          }}
          onCreateTaskFile={(filename) => {
            dismissPalette();
            void handleCreateTaskFile(filename);
          }}
          onRenameTaskList={(newName) => {
            closePalette();
            void handleRenameTaskList(newName);
          }}
          onRenameTask={(newName) => {
            closePalette();
            void handleRenameTask(newName);
          }}
          onEnterSymbols={captureSymbols}
          onClose={() => {
            closePalette();
            editor.current?.focus();
          }}
        />
      )}
      {themeOpen && settingsRef.current && (
        <ThemePalette
          currentTheme={settingsRef.current.theme}
          onPreview={(theme) => editor.current?.setTheme(theme)}
          onSelect={(theme) => void selectAppearance({ theme })}
          onClose={() => {
            closeThemes(true);
            editor.current?.focus();
          }}
        />
      )}
      {runs.run && (
        <Output
          run={runs.run}
          log={runs.log}
          runShortcut={kbBadge("run.code")}
          checkShortcut={kbBadge("run.check")}
          closeShortcut={kbBadge("file.close")}
          onStop={runs.stop}
          onClose={() => {
            runs.close();
            editor.current?.focus();
          }}
          onResize={setOutputHeight}
        />
      )}
    </div>
  );
}

const root = document.getElementById("root");
if (!root) throw new Error("no root set");

createRoot(root).render(<App />);
