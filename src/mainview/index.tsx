import { type CSSProperties, useEffect, useMemo, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import {
  CLOUD_ROOT,
  cloudChangedNotice,
  cloudLabel,
  cloudProviderFromPath,
  cloudShortLabel,
  fileName,
  isCloudPath,
} from "../shared/cloud";
import { isConfigDocKind, resolveCloseAction } from "../shared/close-action";
import { findRunnableFences, resolveRunnableTarget } from "../shared/fences";
import { resolveFormatterRule } from "../shared/formatter";
import { DEFAULT_KEYBINDINGS } from "../shared/keybindings";
import { isFormattable, languageForPath, RUNNABLE_EXTENSIONS } from "../shared/languages";
import { formatShortcutDisplay, matchesKeybinding } from "../shared/shortcut";
import { SNIPS_FILENAME } from "../shared/snips";
import { extractSymbols } from "../shared/symbols";
import { formatStats } from "../shared/templates";
import { formatTimeAgo } from "../shared/time";
import {
  addSubtodoInMarkdown,
  lookupChecklistDone,
  naturalCompare,
  parseTaskSubtodos,
  parseTodoChecklist,
  parseTodoContext,
  sortScopedFiles,
  todoListMainRelPath,
  TODOS_DIR,
  toggleSubtodoLineInMarkdown,
  toggleTodoCheckboxInMarkdown,
  type TodoList,
  type TodoSubItem,
  type TodoTask,
} from "../shared/todos";
import type {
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
  ThemeId,
  UpdateState,
  Workspace,
  WorkspaceChange,
} from "../shared/types";
import { copyText } from "./clipboard";
import { createEditor, EDITOR_COMMANDS, type JumpStatus, type ScratchEditor } from "./editor";
import { MarkdownPreview } from "./markdown-preview";
import { Output, useRuns } from "./output";
import { Palette, type PaletteCommand, type PaletteInitialMode } from "./palette";
import {
  errorMessage,
  onCloud,
  onCli,
  onCloudChanged,
  onKeybindings,
  onMenuAction,
  onPrepareClose,
  onSettings,
  onSnips,
  onToggleSettings,
  onUpdate,
  onWorkspaceChanged,
  rpc,
} from "./rpc";
import { languageServerFor, onLanguageServerChange, setLanguageServerEnabled } from "./lsp";
import { createSaver } from "./saver";
import { ThemePalette } from "./theme-palette";
import { type SidebarTab, TodoSidebar } from "./todo-sidebar";

/** Each autosave of a cloud file is an upload: not more often than this. */
const CLOUD_MIN_AUTOSAVE_MS = 2000;

const workspaceKey = (kind: Workspace, provider?: CloudProvider): string =>
  kind === "cloud" ? `cloud:${provider ?? ""}` : "local";

const workspaceCacheKey = (kind: Workspace, provider?: CloudProvider, root?: string): string =>
  `${workspaceKey(kind, provider)}:${root ?? ""}`;

const isConfigKind = isConfigDocKind;

/** `path` relative to the workspace `root` (its file name when outside it). */
const relativeToRoot = (path: string, root: string | undefined): string => {
  const prefix = root ? `${root.replace(/\/+$/, "")}/` : undefined;
  return prefix && path.startsWith(prefix) ? path.slice(prefix.length) : fileName(path);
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
  const [shownFilePath, setShownFilePath] = useState<string>();
  const settingsRef = useRef<Settings>(undefined);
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
  const switchPending = useRef<Promise<void>>(Promise.resolve());
  const queuedSwitchRef = useRef<
    | {
        next: DocKind;
        filename?: string;
        provider?: CloudProvider;
        relativePath?: string;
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
  const [paletteMode, setPaletteMode] = useState<PaletteInitialMode | null>(null);
  const paletteModeRef = useRef<PaletteInitialMode | null>(null);
  paletteModeRef.current = paletteMode;
  const [themeOpen, setThemeOpen] = useState(false);
  const themeOpenRef = useRef(false);
  themeOpenRef.current = themeOpen;
  const [previewOpen, setPreviewOpen] = useState(false);
  const previewOpenRef = useRef(false);
  previewOpenRef.current = previewOpen;
  const [previewFull, setPreviewFull] = useState(false);
  const [previewWidthPct, setPreviewWidthPct] = useState(50);
  const [previewText, setPreviewText] = useState("");
  const previewTimerRef = useRef<ReturnType<typeof setTimeout>>(undefined);
  const [symbolSnapshot, setSymbolSnapshot] = useState<{ path: string; text: string }>(
    EMPTY_SYMBOL_SNAPSHOT,
  );
  const zoomDeltaRef = useRef(0);
  const wordWrapOverrideRef = useRef<boolean | undefined>(undefined);
  const [wordWrapActive, setWordWrapActive] = useState(true);
  const checkSeqRef = useRef(0);
  const themeSeqRef = useRef(0);
  /** Last Markdown fence index run per document, for runOnSave while output is open. */
  const lastFenceIndexRef = useRef(new Map<string, number>());
  const [paletteFiles, setPaletteFiles] = useState<string[]>([]);
  const [paletteLoading, setPaletteLoading] = useState(false);
  const [workspaceRoot, setWorkspaceRoot] = useState<string>();
  const workspaceRootRef = useRef<string | undefined>(undefined);
  const [todoLists, setTodoLists] = useState<TodoList[]>([]);
  const todoListsRef = useRef<TodoList[]>([]);
  todoListsRef.current = todoLists;
  const todoLoadedKeyRef = useRef<string | undefined>(undefined);
  const todosSeqRef = useRef(0);
  const paletteFilesSeqRef = useRef(0);
  const toggleSeqRef = useRef(new Map<string, number>());
  const [todoLoading, setTodoLoading] = useState(false);
  const [todoSidebarOpen, setTodoSidebarOpen] = useState(false);
  const todoSidebarOpenRef = useRef(false);
  todoSidebarOpenRef.current = todoSidebarOpen;
  const [sidebarTab, setSidebarTab] = useState<SidebarTab>("todos");
  const sidebarTabRef = useRef<SidebarTab>("todos");
  sidebarTabRef.current = sidebarTab;
  const [explorerFiles, setExplorerFiles] = useState<string[]>([]);
  const explorerFilesRef = useRef(explorerFiles);
  explorerFilesRef.current = explorerFiles;
  const [explorerLoading, setExplorerLoading] = useState(false);
  const explorerLoadedKeyRef = useRef<string | undefined>(undefined);
  const explorerSeqRef = useRef(0);
  const [cursorLine, setCursorLine] = useState<number>(1);
  const subtaskToggleSeqRef = useRef(new Map<string, number>());
  const creatingListsRef = useRef(new Set<string>());
  const queuedSwitchWaitersRef = useRef<Array<() => void>>([]);
  const sidebarUserToggledRef = useRef<boolean | null>(null);
  const [selectedSidebarList, setSelectedSidebarList] = useState<string>();
  const selectedSidebarListRef = useRef<string | undefined>(undefined);
  selectedSidebarListRef.current = selectedSidebarList;
  const todoFileAtListRootRef = useRef(false);
  const pendingFileListRef = useRef<TodoList | undefined>(undefined);
  const pendingFileTaskRef = useRef<TodoTask | undefined>(undefined);
  const activeTodoListRef = useRef<TodoList | undefined>(undefined);
  const activeTodoTaskRef = useRef<TodoTask | undefined>(undefined);
  const todoContextRef = useRef<ReturnType<typeof parseTodoContext>>(undefined);
  const sidebarListRef = useRef<TodoList | undefined>(undefined);
  const lastTodoRelPathRef = useRef(new Map<string, string>());
  /** Per workspace, the last non-todo file shown: workspace-relative (it may be in a folder). */
  const lastScratchFileRef = useRef(new Map<string, string>());
  const [outputHeight, setOutputHeight] = useState<number>();
  const runs = useRuns();
  const runsRef = useRef(runs);
  runsRef.current = runs;
  /** For handlers made in the first render: what kind/path the output panel currently shows. */
  const outputViewRef = useRef<{ kind: "run" | "check"; path: string } | undefined>(undefined);
  outputViewRef.current = runs.run ? { kind: runs.run.kind, path: runs.run.path } : undefined;

  const flash = (message: string) => {
    setToast(message);
    clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(undefined), 1600);
  };

  const setPreviewContent = (text: string) => {
    clearTimeout(previewTimerRef.current);
    setPreviewText(text);
  };

  const closePreview = () => {
    previewOpenRef.current = false;
    setPreviewOpen(false);
    setPreviewContent("");
  };

  const syncPreviewSoon = (text: string) => {
    if (!previewOpenRef.current || !isMarkdownDoc(kindRef.current, shownPath.current)) return;
    clearTimeout(previewTimerRef.current);
    previewTimerRef.current = setTimeout(() => setPreviewText(text), 60);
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
    if (!target) return;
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
          if (path === shownPath.current) {
            setLastSavedAt(savedAt);
            setShownDirty(saver.isDirty(path));
          }
          // Written over the cloud change: its notice is done.
          setError((shown) => (shown === cloudChangedNotice(path) ? undefined : shown));
          setPendingCloudChange((pending) => (pending?.path === path ? undefined : pending));
          runAfterSave(path, content, cursorAtSave);
        }
        return saved;
      },
      onDirty: (dirty) => rpc.send.dirty({ dirty }),
      onError: (message) => {
        rpc.send.log({ level: "error", message });
        setError(message);
      },
    }),
  );

  const setCloudStatus = (status: CloudStatus) => {
    cloudRef.current = status;
    setCloud(status);
  };

  const setActiveCloudProvider = (provider?: CloudProvider) => {
    cloudProviderRef.current = provider;
    setCloudProvider(provider);
  };

  const retainDocuments = () => {
    // Only pin the shown file and each workspace's active file; `saver.retain`
    // automatically preserves any dirty or in-flight config/other documents.
    const paths = [shownPath.current, ...Object.values(lastPath.current)].filter(
      (path): path is string => path !== undefined,
    );
    const retained = saver.retain(paths);
    const kept = new Set(retained);
    for (const path of lastFenceIndexRef.current.keys()) {
      if (!kept.has(path)) lastFenceIndexRef.current.delete(path);
    }
    for (const path of lastSavedRef.current.keys()) {
      if (!kept.has(path)) lastSavedRef.current.delete(path);
    }
    editor.current?.retain(retained);
    rpc.send.retainDocuments({ paths: retained });
  };

  const overlayDirtyTodoState = (lists: TodoList[]): TodoList[] => {
    const activePath = shownPath.current;
    if (!activePath || !editor.current || !saver.isDirty(activePath)) return lists;
    const ctx = parseTodoContext(activePath, workspaceRootRef.current);
    if (!ctx) return lists;
    if (!ctx.taskName && ctx.relPath === todoListMainRelPath(ctx.listName)) {
      const doneMap = parseTodoChecklist(editor.current.text());
      return lists.map((l) =>
        l.name !== ctx.listName
          ? l
          : {
              ...l,
              tasks: l.tasks.map((t) => ({ ...t, done: lookupChecklistDone(doneMap, t.name) })),
            },
      );
    }
    if (ctx.taskName && /\.mdx?$/i.test(ctx.relPath)) {
      const nextSubs = parseTaskSubtodos(editor.current.text());
      return lists.map((l) =>
        l.name !== ctx.listName
          ? l
          : {
              ...l,
              tasks: l.tasks.map((t) =>
                t.name === ctx.taskName && t.mainFile === ctx.relPath
                  ? { ...t, subtasks: nextSubs }
                  : t,
              ),
            },
      );
    }
    return lists;
  };

  const refreshTodos = async (
    target: Workspace = workspaceRef.current,
    provider: CloudProvider | undefined = target === "cloud" ? cloudProviderRef.current : undefined,
  ): Promise<TodoList[]> => {
    const seq = ++todosSeqRef.current;
    const targetKey = workspaceCacheKey(target, provider, workspaceRootRef.current);
    setTodoLoading(true);
    try {
      const { lists } = await withCloudOp(target === "cloud", () =>
        rpc.request.listTodos({
          kind: target,
          ...(provider && { provider }),
        }),
      );
      const currentKey = workspaceCacheKey(
        workspaceRef.current,
        workspaceRef.current === "cloud" ? cloudProviderRef.current : undefined,
        workspaceRootRef.current,
      );
      if (seq !== todosSeqRef.current || targetKey !== currentKey) return lists;
      const merged = overlayDirtyTodoState(lists);
      todoLoadedKeyRef.current = targetKey;
      todoListsRef.current = merged;
      setTodoLists(merged);
      return merged;
    } catch {
      if (seq === todosSeqRef.current && todoLoadedKeyRef.current !== targetKey) {
        todoListsRef.current = [];
        setTodoLists([]);
      }
      return [];
    } finally {
      if (seq === todosSeqRef.current) setTodoLoading(false);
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
      const { files } = await withCloudOp(target === "cloud", () =>
        rpc.request.listFiles({
          kind: target,
          ...(provider && { provider }),
        }),
      );
      const currentKey = workspaceCacheKey(
        workspaceRef.current,
        workspaceRef.current === "cloud" ? cloudProviderRef.current : undefined,
        workspaceRootRef.current,
      );
      if (seq !== explorerSeqRef.current || targetKey !== currentKey) return files;
      explorerLoadedKeyRef.current = targetKey;
      setExplorerFiles(files);
      return files;
    } catch {
      if (seq === explorerSeqRef.current && explorerLoadedKeyRef.current !== targetKey) {
        setExplorerFiles([]);
      }
      return [];
    } finally {
      if (seq === explorerSeqRef.current) setExplorerLoading(false);
    }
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
    kindRef.current = doc.kind;
    setKind(doc.kind);
    shownPath.current = doc.path;
    setShownFilePath(doc.path);
    if (nextRoot) {
      workspaceRootRef.current = nextRoot;
      setWorkspaceRoot(nextRoot);
    }
    settingsRef.current = settings;
    setLanguageServerEnabled(settings.editor.languageServer);
    document.documentElement.style.setProperty("--ui-font-size", `${settings.uiFontSize}px`);
    document.documentElement.style.setProperty("--font-smoothing", settings.editor.fontSmoothing);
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
    const dirtyNow = saver.isDirty(doc.path);
    if (doc.lastModifiedMs !== undefined && (!lastSavedRef.current.has(doc.path) || !dirtyNow)) {
      lastSavedRef.current.set(doc.path, doc.lastModifiedMs);
    }
    setLastSavedAt(lastSavedRef.current.get(doc.path));
    setShownDirty(dirtyNow);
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
          change: (changedPath, src) => {
            saver.change(changedPath, src);
            if (changedPath === shownPath.current) {
              setShownDirty(saver.isDirty(changedPath));
            }
            if (
              previewOpenRef.current &&
              changedPath === shownPath.current &&
              isMarkdownDoc(kindRef.current, changedPath)
            ) {
              syncPreviewSoon(src.text());
            }
            // Live-sync `- [ ]` / `- [x]` checkboxes when editing `<list>.md` or `<task>.md` directly.
            const ctx = parseTodoContext(changedPath, workspaceRootRef.current);
            if (ctx && !ctx.taskName && ctx.relPath === todoListMainRelPath(ctx.listName)) {
              const doneMap = parseTodoChecklist(src.text());
              setTodoLists((prev) =>
                prev.map((l) =>
                  l.name !== ctx.listName
                    ? l
                    : {
                        ...l,
                        tasks: l.tasks.map((t) => ({
                          ...t,
                          done: lookupChecklistDone(doneMap, t.name),
                        })),
                      },
                ),
              );
            } else if (ctx && ctx.taskName && /\.mdx?$/i.test(ctx.relPath)) {
              const nextSubs = parseTaskSubtodos(src.text());
              setTodoLists((prev) =>
                prev.map((l) =>
                  l.name !== ctx.listName
                    ? l
                    : {
                        ...l,
                        tasks: l.tasks.map((t) =>
                          t.name === ctx.taskName && t.mainFile === ctx.relPath
                            ? { ...t, subtasks: nextSubs }
                            : t,
                        ),
                      },
                ),
              );
            }
          },
          save: () => {
            if (!closingRef.current && !hidingRef.current) void saver.save(true);
          },
          selection: (selected) => {
            setSelectionStats(selected ? formatStats(selected, true) : undefined);
          },
          cursorLine: (line) => {
            const ctx = parseTodoContext(shownPath.current, workspaceRootRef.current);
            if (ctx?.taskName) setCursorLine(line);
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
    if (previewOpenRef.current && isMarkdownDoc(doc.kind, doc.path)) {
      setPreviewContent(editor.current.text());
    } else {
      setPreviewContent("");
    }
    retainDocuments();
    if (doc.kind === "local" || doc.kind === "cloud") {
      const wsProvider = doc.kind === "cloud" ? nextProvider : undefined;
      const resolvedRoot = nextRoot ?? workspaceRootRef.current;
      const wsKey = workspaceKey(doc.kind, wsProvider);
      const cacheKey = workspaceCacheKey(doc.kind, wsProvider, resolvedRoot);
      if (todoLoadedKeyRef.current !== undefined && todoLoadedKeyRef.current !== cacheKey) {
        todoLoadedKeyRef.current = undefined;
        todoListsRef.current = [];
        setTodoLists([]);
      }
      if (explorerLoadedKeyRef.current !== undefined && explorerLoadedKeyRef.current !== cacheKey) {
        explorerLoadedKeyRef.current = undefined;
        setExplorerFiles([]);
      }
      const todoCtx = parseTodoContext(doc.path, resolvedRoot);
      if (todoCtx) {
        lastTodoRelPathRef.current.set(wsKey, todoCtx.relPath);
        setSelectedSidebarList(todoCtx.listName);
        if (sidebarUserToggledRef.current === null) {
          setSidebarTab("todos");
          setTodoSidebarOpen(true);
        }
        // Only re-fetch todo lists when switching workspace/provider or opening an unknown list.
        if (
          todoLoadedKeyRef.current !== cacheKey ||
          !todoListsRef.current.some((l) => l.name === todoCtx.listName)
        ) {
          void refreshTodos(doc.kind, wsProvider);
        }
        if (
          todoSidebarOpenRef.current &&
          sidebarTabRef.current === "files" &&
          explorerLoadedKeyRef.current !== cacheKey
        ) {
          void refreshExplorerFiles(doc.kind, wsProvider);
        }
      } else {
        const openedName = fileName(doc.path);
        const openedRel = relativeToRoot(doc.path, resolvedRoot);
        lastScratchFileRef.current.set(wsKey, openedRel);
        // The explorer lists the workspace root only.
        setExplorerFiles((prev) =>
          explorerLoadedKeyRef.current === cacheKey &&
          openedRel === openedName &&
          !openedName.startsWith(".") &&
          !prev.includes(openedName)
            ? [openedName, ...prev]
            : prev,
        );
        if (
          todoSidebarOpenRef.current &&
          sidebarTabRef.current === "todos" &&
          todoLoadedKeyRef.current !== cacheKey
        ) {
          void refreshTodos(doc.kind, wsProvider);
        }
        if (
          todoSidebarOpenRef.current &&
          sidebarTabRef.current === "files" &&
          explorerLoadedKeyRef.current !== cacheKey
        ) {
          void refreshExplorerFiles(doc.kind, wsProvider);
        }
      }
    }
  };

  const dismissPalette = () => {
    paletteModeRef.current = null;
    setPaletteMode(null);
    setSymbolSnapshot(EMPTY_SYMBOL_SNAPSHOT);
  };

  const closePalette = () => {
    pendingFileListRef.current = undefined;
    pendingFileTaskRef.current = undefined;
    todoFileAtListRootRef.current = false;
    dismissPalette();
  };

  /** Open a workspace's file, settings.json, keybindings.json, or snips.json; a failed switch stays put. */
  const switchTo = (
    next: DocKind,
    filename?: string,
    provider?: CloudProvider,
    relativePath?: string,
    snipsSource?: SnipsLayerSource,
  ): Promise<void> => {
    if (closingRef.current || hidingRef.current) return switchPending.current;
    if (switching.current) {
      queuedSwitchRef.current = { next, filename, provider, relativePath, snipsSource };
      return new Promise<void>((resolve) => {
        queuedSwitchWaitersRef.current.push(resolve);
      });
    }
    const task = async () => {
      switching.current = true;
      try {
        // Autosave on: land pending edits (and so settings changes) first.
        // Autosave off: nothing is written; unsaved edits stay in the editor.
        await saver.autoSaveNow();
        if (next === "snips") {
          const source = snipsSource ?? "local";
          const keep =
            source !== "local" &&
            saver
              .dirtyPaths()
              .some(
                (path) =>
                  path.startsWith(`${CLOUD_ROOT}/${source}/`) &&
                  !path.includes(`/${TODOS_DIR}/`) &&
                  fileName(path).toLowerCase() === SNIPS_FILENAME,
              );
          const opened = await withCloudOp(source !== "local", () =>
            rpc.request.openSnips({ source, keep }),
          );
          await show(opened);
          return;
        }
        const previous = isConfigKind(next) ? undefined : lastPath.current[next];
        const keep = relativePath
          ? next === "cloud" &&
            saver
              .dirtyPaths()
              .some((path) => isCloudPath(path) && path.endsWith(`/${relativePath}`))
          : filename
            ? next === "cloud" &&
              saver.dirtyPaths().some((path) => isCloudPath(path) && fileName(path) === filename)
            : !!previous && saver.isDirty(previous);
        const opened = await withCloudOp(next === "cloud", () =>
          rpc.request.open({
            kind: next,
            keep,
            ...(filename && { filename }),
            ...(relativePath && { relativePath }),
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
        queued.relativePath,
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
        switching.current = true;
        try {
          await saver.autoSaveNow();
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
    if (closingRef.current || switching.current || !editor.current) return;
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
    const isCloud = isCloudPath(oldPath);
    try {
      // Wait for any in-flight write to `oldPath` to finish before renaming on disk/cloud.
      await saver.flush();
      if (closingRef.current || shownPath.current !== oldPath) return;
      const { doc } = await withCloudOp(isCloud, () =>
        rpc.request.renameFile({ path: oldPath, newFilename: trimmed }),
      );
      if (closingRef.current || shownPath.current !== oldPath) return;
      editor.current.rename(oldPath, doc.path);
      saver.rename(oldPath, doc.path, doc.content);
      const prevSaved = lastSavedRef.current.get(oldPath);
      lastSavedRef.current.delete(oldPath);
      const nextSaved = doc.lastModifiedMs ?? prevSaved ?? Date.now();
      lastSavedRef.current.set(doc.path, nextSaved);
      setLastSavedAt(nextSaved);
      setShownDirty(saver.isDirty(doc.path));
      shownPath.current = doc.path;
      setShownFilePath(doc.path);
      if (doc.kind === "local" || doc.kind === "cloud") lastPath.current[doc.kind] = doc.path;
      if (previewOpenRef.current && isMarkdownDoc(doc.kind, doc.path)) {
        setPreviewContent(editor.current.text());
      } else {
        setPreviewContent("");
      }
      retainDocuments();
      if (parseTodoContext(doc.path, workspaceRootRef.current)) {
        void refreshTodos();
      } else {
        if (doc.kind === "local" || doc.kind === "cloud") {
          const wsKey = workspaceKey(
            doc.kind,
            doc.kind === "cloud" ? cloudProviderFromPath(doc.path) : undefined,
          );
          lastScratchFileRef.current.set(wsKey, relativeToRoot(doc.path, workspaceRootRef.current));
        }
        if (todoSidebarOpenRef.current && sidebarTabRef.current === "files") {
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
      editor.current?.focus();
    }
  };

  const activeTodoProvider = (): CloudProvider | undefined =>
    workspaceRef.current === "cloud" ? cloudProviderRef.current : undefined;

  /** The last non-todo file of a workspace, or its default file. */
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

  const openTodoRelPath = (relPath: string) => {
    void switchTo(workspaceRef.current, undefined, activeTodoProvider(), relPath);
  };

  /**
   * nav.next / nav.previous: in a todo list, open the item below or above
   * (the list overview, then its tasks in order); elsewhere, the file below or
   * above in the files explorer. Stops at either end.
   */
  const navigate = async (step: 1 | -1) => {
    if (closingRef.current || isConfigKind(kindRef.current)) return;
    closePalette();
    closeThemes(true);
    const ctx = parseTodoContext(shownPath.current, workspaceRootRef.current);
    if (ctx) {
      const list = todoListsRef.current.find((l) => l.name === ctx.listName);
      if (!list) return;
      const items = [list.mainFile, ...list.tasks.map((t) => t.mainFile)];
      const index = ctx.taskName ? 1 + list.tasks.findIndex((t) => t.name === ctx.taskName) : 0;
      const next = items[index + step];
      if (next) openTodoRelPath(next);
      return;
    }
    const target = workspaceRef.current;
    const provider = activeTodoProvider();
    const files =
      explorerLoadedKeyRef.current === workspaceCacheKey(target, provider, workspaceRootRef.current)
        ? explorerFilesRef.current
        : await refreshExplorerFiles(target, provider);
    const current = shownPath.current ? fileName(shownPath.current) : undefined;
    const index = current ? files.indexOf(current) : -1;
    const next = index === -1 ? files[0] : files[index + step];
    if (next && next !== current) openWorkspaceFile(next);
  };

  const openWorkspaceFile = (filename: string) => {
    const target = workspaceRef.current;
    const provider = activeTodoProvider();
    if (filename.toLowerCase() === SNIPS_FILENAME) {
      const source: SnipsLayerSource = target === "cloud" ? (provider ?? "r2") : "local";
      void switchTo("snips", undefined, undefined, undefined, source);
      return;
    }
    void switchTo(target, filename, provider);
  };

  const ensureSidebarData = (tab: SidebarTab) => {
    const target = workspaceRef.current;
    const provider = activeTodoProvider();
    const cacheKey = workspaceCacheKey(target, provider, workspaceRootRef.current);
    if (tab === "todos") {
      if (todoLoadedKeyRef.current !== cacheKey) {
        void refreshTodos(target, provider);
      }
      return;
    }
    if (explorerLoadedKeyRef.current !== cacheKey) {
      void refreshExplorerFiles(target, provider);
    }
    // Load local todos cheaply for the `todos/ N` footer link; avoid eager cloud todo scans when browsing Files.
    if (target === "local" && todoLoadedKeyRef.current !== cacheKey) {
      void refreshTodos(target, provider);
    }
  };

  const selectSidebarTab = (tab: SidebarTab) => {
    setSidebarTab(tab);
    sidebarTabRef.current = tab;
    ensureSidebarData(tab);
  };

  /**
   * view.toggleTodos: in a todo file with the todos sidebar open, close both
   * and return to scratch; otherwise open the todos sidebar and the last todo
   * file (or the selected/first list, or the todo switcher when there is none).
   */
  const toggleTodos = async () => {
    if (closingRef.current) return;
    closePalette();
    closeThemes(true);
    const inTodo =
      !isConfigKind(kindRef.current) &&
      !!parseTodoContext(shownPath.current, workspaceRootRef.current);
    if (inTodo && todoSidebarOpenRef.current && sidebarTabRef.current === "todos") {
      sidebarUserToggledRef.current = false;
      setTodoSidebarOpen(false);
      exitTodoView();
      return;
    }
    await openTodos();
  };

  /** Open the todos sidebar and the last todo file (or the selected/first list, or the switcher). */
  const openTodos = async () => {
    const inTodo =
      !isConfigKind(kindRef.current) &&
      !!parseTodoContext(shownPath.current, workspaceRootRef.current);
    sidebarUserToggledRef.current = true;
    setSidebarTab("todos");
    sidebarTabRef.current = "todos";
    setTodoSidebarOpen(true);
    if (inTodo) {
      ensureSidebarData("todos");
      return;
    }
    const target = workspaceRef.current;
    const provider = activeTodoProvider();
    const wsKey = workspaceKey(target, provider);
    const lists =
      todoLoadedKeyRef.current === workspaceCacheKey(target, provider, workspaceRootRef.current)
        ? todoListsRef.current
        : await refreshTodos(target, provider);
    const lastRel = lastTodoRelPathRef.current.get(wsKey);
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
    openPalette("todos");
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
      await switchTo(action.kind, undefined, provider, action.relativePath);
      await settled();
      const opened = fullPathForRel(action.relativePath);
      return inWorkspace() && opened && shownPath.current === opened
        ? {}
        : failed(`couldn't open ${action.relativePath}.`);
    }
    if (!inWorkspace()) {
      await switchTo(action.kind, undefined, provider);
      await settled();
      if (!inWorkspace()) return failed("couldn't switch the workspace.");
    }
    if (action.action === "todos") await openTodos();
    return {};
  };

  /** The `panqe` command removed or created files: drop removed buffers and reload the lists. */
  const applyWorkspaceChange = (change: WorkspaceChange) => {
    const removed = (p: string) =>
      change.removed.some((prefix) => p === prefix || p.startsWith(`${prefix}/`));
    const provider = change.kind === "cloud" ? change.provider : undefined;
    const wsKey = workspaceKey(change.kind, provider);
    const root = change.root.replace(/\/+$/, "");
    if (change.removed.length) {
      saver.forget(removed);
      editor.current?.forget(removed);
      for (const p of lastSavedRef.current.keys()) if (removed(p)) lastSavedRef.current.delete(p);
      for (const p of lastFenceIndexRef.current.keys()) {
        if (removed(p)) lastFenceIndexRef.current.delete(p);
      }
      const lastTodo = lastTodoRelPathRef.current.get(wsKey);
      if (lastTodo && removed(`${root}/${lastTodo}`)) lastTodoRelPathRef.current.delete(wsKey);
      const lastScratch = lastScratchFileRef.current.get(wsKey);
      if (lastScratch && removed(`${root}/${lastScratch}`))
        lastScratchFileRef.current.delete(wsKey);
    }
    for (const { path, content } of change.updated ?? []) {
      // panqe's own save, or no news.
      if (saver.isSaved(path, content)) continue;
      if (saver.isDirty(path)) {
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
    if (workspaceRef.current !== change.kind || activeTodoProvider() !== provider) return;
    void refreshTodos(change.kind, provider);
    void refreshExplorerFiles(change.kind, provider);
  };

  const toggleExplorerSidebar = () => {
    if (closingRef.current) return;
    closePalette();
    closeThemes(true);
    if (todoSidebarOpenRef.current && sidebarTabRef.current === "files") {
      sidebarUserToggledRef.current = false;
      setTodoSidebarOpen(false);
      return;
    }
    sidebarUserToggledRef.current = true;
    setSidebarTab("files");
    sidebarTabRef.current = "files";
    setTodoSidebarOpen(true);
    ensureSidebarData("files");
    // Files and todos are separate views: leave a todo file for the scratch file.
    if (
      !isConfigKind(kindRef.current) &&
      parseTodoContext(shownPath.current, workspaceRootRef.current)
    ) {
      exitTodoView();
    }
  };

  const handleOpenSubtask = async (task: TodoTask, line: number) => {
    const targetFull = fullPathForRel(task.mainFile);
    if (targetFull && shownPath.current === targetFull) {
      editor.current?.gotoLine(line);
      return;
    }
    await switchTo(workspaceRef.current, undefined, activeTodoProvider(), task.mainFile);
    if (targetFull && shownPath.current === targetFull) {
      editor.current?.gotoLine(line);
    } else if (
      parseTodoContext(shownPath.current, workspaceRootRef.current)?.relPath === task.mainFile
    ) {
      editor.current?.gotoLine(line);
    }
  };

  const updateTaskSubtasksState = (listName: string, taskName: string, subtasks: TodoSubItem[]) => {
    setTodoLists((prev) => {
      const next = prev.map((l) =>
        l.name !== listName
          ? l
          : {
              ...l,
              tasks: l.tasks.map((t) => (t.name !== taskName ? t : { ...t, subtasks })),
            },
      );
      todoListsRef.current = next;
      return next;
    });
  };

  const handleToggleTodoSubtask = async (list: TodoList, task: TodoTask, sub: TodoSubItem) => {
    if (closingRef.current) return;
    const targetFull = fullPathForRel(task.mainFile);
    const applyInOpenEditor = () => {
      if (!editor.current || !targetFull) return false;
      const wasDirty = saver.isDirty(targetFull);
      const toggled = toggleSubtodoLineInMarkdown(editor.current.text(), sub.line, !sub.done);
      if (!toggled) {
        updateTaskSubtasksState(list.name, task.name, parseTaskSubtodos(editor.current.text()));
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
      await switchTo(workspaceRef.current, undefined, activeTodoProvider(), task.mainFile);
      if (shownPath.current === targetFull) {
        applyInOpenEditor();
      }
      return;
    }

    const target = workspaceRef.current;
    const provider = activeTodoProvider();
    const expectedCacheKey = workspaceCacheKey(target, provider, workspaceRootRef.current);
    const key = `${expectedCacheKey}:${list.name}/${task.name}`;
    const seq = (subtaskToggleSeqRef.current.get(key) ?? 0) + 1;
    subtaskToggleSeqRef.current.set(key, seq);
    const optimistic = task.subtasks.map((item) =>
      item.line === sub.line ? { ...item, done: !sub.done } : item,
    );
    updateTaskSubtasksState(list.name, task.name, optimistic);

    try {
      const result = await withCloudOp(target === "cloud", () =>
        rpc.request.toggleTodoSubtask({
          kind: target,
          ...(provider && { provider }),
          relativePath: task.mainFile,
          line: sub.line,
          done: !sub.done,
        }),
      );
      const currentCacheKey = workspaceCacheKey(
        workspaceRef.current,
        activeTodoProvider(),
        workspaceRootRef.current,
      );
      if (currentCacheKey !== expectedCacheKey) return;
      syncListMainBuffer(result.path, result.content);
      if (subtaskToggleSeqRef.current.get(key) !== seq) return;
      updateTaskSubtasksState(list.name, task.name, result.subtasks);
    } catch (err) {
      const currentCacheKey = workspaceCacheKey(
        workspaceRef.current,
        activeTodoProvider(),
        workspaceRootRef.current,
      );
      if (currentCacheKey === expectedCacheKey && subtaskToggleSeqRef.current.get(key) === seq) {
        void refreshTodos(target, provider);
      }
      setError(errorMessage(err));
    }
  };

  const handleQuickAddTodoSubtask = async (list: TodoList, task: TodoTask, text: string) => {
    if (closingRef.current) return;
    const clean = text.trim();
    if (!clean) return;
    const targetFull = fullPathForRel(task.mainFile);
    const applyInOpenEditor = () => {
      if (!editor.current || !targetFull) return false;
      const wasDirty = saver.isDirty(targetFull);
      const added = addSubtodoInMarkdown(editor.current.text(), clean);
      editor.current.replace(added.content);
      if (!wasDirty) void saver.save(false);
      return true;
    };

    if (targetFull && shownPath.current === targetFull) {
      applyInOpenEditor();
      return;
    }
    if (targetFull && saver.isDirty(targetFull)) {
      await switchTo(workspaceRef.current, undefined, activeTodoProvider(), task.mainFile);
      if (shownPath.current === targetFull) {
        applyInOpenEditor();
      }
      return;
    }

    const target = workspaceRef.current;
    const provider = activeTodoProvider();
    const expectedCacheKey = workspaceCacheKey(target, provider, workspaceRootRef.current);
    const key = `${expectedCacheKey}:${list.name}/${task.name}`;
    const seq = (subtaskToggleSeqRef.current.get(key) ?? 0) + 1;
    subtaskToggleSeqRef.current.set(key, seq);
    try {
      const result = await withCloudOp(target === "cloud", () =>
        rpc.request.addTodoSubtask({
          kind: target,
          ...(provider && { provider }),
          relativePath: task.mainFile,
          text: clean,
        }),
      );
      const currentCacheKey = workspaceCacheKey(
        workspaceRef.current,
        activeTodoProvider(),
        workspaceRootRef.current,
      );
      if (currentCacheKey !== expectedCacheKey) return;
      syncListMainBuffer(result.path, result.content);
      if (subtaskToggleSeqRef.current.get(key) !== seq) return;
      updateTaskSubtasksState(list.name, task.name, result.subtasks);
    } catch (err) {
      setError(errorMessage(err));
    }
  };

  const fullPathForRel = (relPath: string): string | undefined =>
    workspaceRootRef.current
      ? `${workspaceRootRef.current.replace(/\/+$/, "")}/${relPath}`
      : undefined;

  /** Drop deleted/moved todo paths from saver, editor, and metadata caches so they can never block quit. */
  const forgetTodoPrefix = (relPath: string) => {
    const full = fullPathForRel(relPath);
    if (!full) return;
    const match = (p: string) => p === full || p.startsWith(`${full}/`);
    saver.forget(match);
    editor.current?.forget(match);
    for (const p of lastSavedRef.current.keys()) {
      if (match(p)) lastSavedRef.current.delete(p);
    }
    for (const p of lastFenceIndexRef.current.keys()) {
      if (match(p)) lastFenceIndexRef.current.delete(p);
    }
    if (shownPath.current && match(shownPath.current)) setShownDirty(false);
  };

  /** Sync an updated file from a backend todo mutation into the open editor or clean saver cache. */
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
      editor.current?.forget((p) => p === listMainPath);
    }
  };

  /** Flush only `<list>.md` before a backend mutation modifies it; returns false if a conflict blocked save. */
  const flushListMainIfDirty = async (listName: string): Promise<boolean> => {
    const listMainFull = fullPathForRel(todoListMainRelPath(listName));
    if (!listMainFull || !saver.isDirty(listMainFull)) return true;
    return saver.savePath(listMainFull, false);
  };

  const handleCreateTodoList = async (name: string, openAfter = true) => {
    if (closingRef.current) return;
    const target = workspaceRef.current;
    const provider = activeTodoProvider();
    const cacheKey = workspaceCacheKey(target, provider, workspaceRootRef.current);
    const createKey = `${cacheKey}:${name.trim().toLowerCase()}`;
    if (creatingListsRef.current.has(createKey)) return;
    creatingListsRef.current.add(createKey);
    try {
      const { relativePath } = await withCloudOp(target === "cloud", () =>
        rpc.request.createTodoList({
          kind: target,
          ...(provider && { provider }),
          name,
        }),
      );
      const created: TodoList = {
        name,
        mainFile: relativePath,
        files: [relativePath],
        tasks: [],
      };
      todoLoadedKeyRef.current = cacheKey;
      setTodoLists((prev) => {
        if (prev.some((l) => l.name === name)) return prev;
        const next = [...prev, created].sort((a, b) => naturalCompare(a.name, b.name));
        todoListsRef.current = next;
        return next;
      });
      setSelectedSidebarList(name);
      if (openAfter) {
        await switchTo(target, undefined, provider, relativePath);
      }
      flash(`created todo list "${name}"`);
    } catch (err) {
      setError(errorMessage(err));
      editor.current?.focus();
    } finally {
      creatingListsRef.current.delete(createKey);
    }
  };

  const handleCreateTodoTask = async (
    taskName: string,
    explicitList?: TodoList,
    openAfter = true,
  ) => {
    if (closingRef.current) return;
    const list =
      explicitList ??
      activeTodoListRef.current ??
      (todoSidebarOpenRef.current ? sidebarListRef.current : undefined);
    if (!list) {
      setError("open a todo list first before adding a task.");
      return;
    }
    const target = workspaceRef.current;
    const provider = activeTodoProvider();
    try {
      if (!(await flushListMainIfDirty(list.name))) return;
      const { relativePath, listMainPath, listMainContent } = await withCloudOp(
        target === "cloud",
        () =>
          rpc.request.createTodoTask({
            kind: target,
            ...(provider && { provider }),
            listName: list.name,
            taskName,
          }),
      );
      syncListMainBuffer(listMainPath, listMainContent);
      setTodoLists((prev) => {
        const next = prev.map((l) => {
          if (l.name !== list.name) return l;
          if (l.tasks.some((t) => t.name === taskName)) return l;
          const added: TodoTask = {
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
        todoListsRef.current = next;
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

  const handleCreateTodoFile = async (filename: string) => {
    if (closingRef.current) return;
    const list =
      pendingFileListRef.current ??
      activeTodoListRef.current ??
      (todoSidebarOpenRef.current ? sidebarListRef.current : undefined);
    const explicitTask = pendingFileTaskRef.current;
    pendingFileListRef.current = undefined;
    pendingFileTaskRef.current = undefined;
    if (!list) {
      todoFileAtListRootRef.current = false;
      setError("open a todo list first.");
      return;
    }
    const task = todoFileAtListRootRef.current
      ? undefined
      : (explicitTask ?? activeTodoTaskRef.current);
    todoFileAtListRootRef.current = false;
    const target = workspaceRef.current;
    const provider = activeTodoProvider();
    try {
      const { relativePath } = await withCloudOp(target === "cloud", () =>
        rpc.request.createTodoFile({
          kind: target,
          ...(provider && { provider }),
          listName: list.name,
          ...(task && { taskName: task.name }),
          filename,
        }),
      );
      setTodoLists((prev) => {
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
        todoListsRef.current = next;
        return next;
      });
      await switchTo(target, undefined, provider, relativePath);
      flash(`created ${filename}`);
    } catch (err) {
      setError(errorMessage(err));
      editor.current?.focus();
    }
  };

  const handleToggleTodoDone = async (task: TodoTask, explicitList?: TodoList) => {
    if (closingRef.current) return;
    const list = explicitList ?? activeTodoListRef.current ?? sidebarListRef.current;
    if (!list) return;
    const target = workspaceRef.current;
    const provider = activeTodoProvider();
    const listMainRel = todoListMainRelPath(list.name);
    const currentCtx = parseTodoContext(shownPath.current, workspaceRootRef.current);

    const setTaskDone = (done: boolean) => {
      setTodoLists((prev) => {
        const next = prev.map((l) =>
          l.name !== list.name
            ? l
            : {
                ...l,
                tasks: l.tasks.map((t) => (t.name === task.name ? { ...t, done } : t)),
              },
        );
        todoListsRef.current = next;
        return next;
      });
    };

    // If `<list>.md` is open in the editor right now, update it in place as an undoable edit!
    if (currentCtx && currentCtx.relPath === listMainRel && editor.current) {
      const { content, done } = toggleTodoCheckboxInMarkdown(editor.current.text(), task.name);
      editor.current.replace(content);
      setTaskDone(done);
      void saver.save(false);
      flash(done ? `done · ${task.name}` : `undone · ${task.name}`);
      return;
    }

    // Optimistic flip with per-task sequence guard so rapid clicks never revert newer state.
    const previousDone = task.done;
    const optimisticDone = !previousDone;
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
        rpc.request.toggleTodoDone({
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

  const handleRenameTodoList = async (newName: string) => {
    if (closingRef.current) return;
    const list = activeTodoListRef.current;
    if (!list) return;
    const target = workspaceRef.current;
    const provider = activeTodoProvider();
    try {
      if (!(await saver.saveAll())) {
        setError("save pending changes before renaming this todo list.");
        return;
      }
      const { mainFile } = await withCloudOp(target === "cloud", () =>
        rpc.request.renameTodoList({
          kind: target,
          ...(provider && { provider }),
          oldName: list.name,
          newName,
        }),
      );
      forgetTodoPrefix(`${TODOS_DIR}/${list.name}`);
      await refreshTodos(target, provider);
      await switchTo(target, undefined, provider, mainFile);
      flash(`renamed todo list to "${newName}"`);
    } catch (err) {
      setError(errorMessage(err));
      editor.current?.focus();
    }
  };

  /** Move a todo list (all tasks and files) to local, r2, or gdrive, then open it there. */
  const handleMoveTodoList = async (
    list: TodoList,
    toKind: Workspace,
    toProvider?: CloudProvider,
  ) => {
    if (closingRef.current) return;
    const target = workspaceRef.current;
    const provider = activeTodoProvider();
    const dest = toKind === "cloud" ? cloudShortLabel(toProvider) : "local";
    const listRel = `${TODOS_DIR}/${list.name}`;
    try {
      if (!(await saver.saveAll())) {
        setError("save pending changes before moving this todo list.");
        return;
      }
      flash(`moving todo list "${list.name}" to ${dest}…`);
      const { mainFile, moved } = await withCloudOp(true, () =>
        rpc.request.moveTodoList(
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
      forgetTodoPrefix(listRel);
      setTodoLists((prev) => {
        const next = prev.filter((l) => l.name !== list.name);
        todoListsRef.current = next;
        return next;
      });
      const wsKey = workspaceKey(target, provider);
      if (lastTodoRelPathRef.current.get(wsKey)?.startsWith(`${listRel}/`)) {
        lastTodoRelPathRef.current.delete(wsKey);
      }
      await switchTo(toKind, undefined, toProvider, mainFile);
      flash(`moved todo list "${list.name}" to ${dest} (${moved} file${moved === 1 ? "" : "s"})`);
    } catch (err) {
      setError(errorMessage(err));
      editor.current?.focus();
    }
  };

  const handleRenameTodoTask = async (newName: string) => {
    if (closingRef.current) return;
    const list = activeTodoListRef.current;
    const task = activeTodoTaskRef.current;
    if (!list || !task) return;
    const target = workspaceRef.current;
    const provider = activeTodoProvider();
    try {
      if (!(await saver.saveAll())) {
        setError("save pending changes before renaming this task.");
        return;
      }
      const { mainFile } = await withCloudOp(target === "cloud", () =>
        rpc.request.renameTodoTask({
          kind: target,
          ...(provider && { provider }),
          listName: list.name,
          oldName: task.name,
          newName,
        }),
      );
      forgetTodoPrefix(`${TODOS_DIR}/${list.name}/${task.name}`);
      await refreshTodos(target, provider);
      await switchTo(target, undefined, provider, mainFile);
      flash(`renamed task to "${newName}"`);
    } catch (err) {
      setError(errorMessage(err));
      editor.current?.focus();
    }
  };

  const handleDeleteTodoTask = async (task: TodoTask, explicitList?: TodoList) => {
    if (closingRef.current) return;
    const list = explicitList ?? activeTodoListRef.current ?? sidebarListRef.current;
    if (!list) return;
    const target = workspaceRef.current;
    const provider = activeTodoProvider();
    const taskRel = `${TODOS_DIR}/${list.name}/${task.name}`;
    try {
      if (!(await flushListMainIfDirty(list.name))) return;
      const { deleted, listMainPath, listMainContent } = await withCloudOp(target === "cloud", () =>
        rpc.request.deleteTodoPath({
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
      forgetTodoPrefix(taskRel);
      syncListMainBuffer(listMainPath, listMainContent);
      setTodoLists((prev) => {
        const next = prev.map((l) =>
          l.name !== list.name ? l : { ...l, tasks: l.tasks.filter((t) => t.name !== task.name) },
        );
        todoListsRef.current = next;
        return next;
      });
      if (
        activeTodoListRef.current?.name === list.name &&
        activeTodoTaskRef.current?.name === task.name
      ) {
        await switchTo(target, undefined, provider, list.mainFile);
      }
      flash(`deleted task "${task.name}"`);
    } catch (err) {
      setError(errorMessage(err));
      editor.current?.focus();
    }
  };

  const handleDeleteTodoList = async (list: TodoList) => {
    if (closingRef.current) return;
    const target = workspaceRef.current;
    const provider = activeTodoProvider();
    const listRel = `${TODOS_DIR}/${list.name}`;
    try {
      const { deleted } = await withCloudOp(target === "cloud", () =>
        rpc.request.deleteTodoPath({
          kind: target,
          ...(provider && { provider }),
          relativePath: listRel,
          recursive: true,
          label: `todo list "${list.name}"`,
        }),
      );
      if (!deleted) {
        editor.current?.focus();
        return;
      }
      forgetTodoPrefix(listRel);
      setTodoLists((prev) => {
        const next = prev.filter((l) => l.name !== list.name);
        todoListsRef.current = next;
        return next;
      });
      const wsKey = workspaceKey(target, provider);
      const lastRel = lastTodoRelPathRef.current.get(wsKey);
      if (lastRel?.startsWith(`${listRel}/`)) {
        lastTodoRelPathRef.current.delete(wsKey);
      }
      await openLastScratch(target, provider);
      flash(`deleted todo list "${list.name}"`);
    } catch (err) {
      setError(errorMessage(err));
      editor.current?.focus();
    }
  };

  const handleDeleteTodoFile = async (relPath: string, explicitList?: TodoList) => {
    if (closingRef.current) return;
    const list = explicitList ?? activeTodoListRef.current ?? sidebarListRef.current;
    if (!list) return;
    const target = workspaceRef.current;
    const provider = activeTodoProvider();
    const name = fileName(relPath);
    try {
      const { deleted } = await withCloudOp(target === "cloud", () =>
        rpc.request.deleteTodoPath({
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
      forgetTodoPrefix(relPath);
      setTodoLists((prev) => {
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
        todoListsRef.current = next;
        return next;
      });
      const currentCtx = parseTodoContext(shownPath.current, workspaceRootRef.current);
      if (currentCtx?.relPath === relPath) {
        const fallback = activeTodoTaskRef.current?.mainFile ?? list.mainFile;
        await switchTo(target, undefined, provider, fallback);
      }
      flash(`deleted ${name}`);
    } catch (err) {
      setError(errorMessage(err));
      editor.current?.focus();
    }
  };

  const exitTodoView = () => {
    const target = workspaceRef.current;
    const provider = activeTodoProvider();
    void openLastScratch(target, provider);
  };

  /** Hide the window like the global toggle hotkey, autosaving or prompting if dirty. */
  const hideCurrentView = (): Promise<void> => {
    if (closingRef.current || hidingRef.current) return hidePending.current;
    const task = async () => {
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
   * return from config (settings, keybindings, snips) or todos back to scratch,
   * or hide panqe when already on scratch.
   */
  const closeCurrentView = () => {
    if (closingRef.current || hidingRef.current) return;
    const action = resolveCloseAction({
      overlayOpen: paletteModeRef.current !== null || themeOpenRef.current,
      outputOpen: !!runsRef.current.run,
      previewVisible:
        previewOpenRef.current &&
        !isConfigKind(kindRef.current) &&
        !!shownPath.current &&
        languageForPath(shownPath.current) === "markdown",
      kind: kindRef.current,
      inTodo: !!parseTodoContext(shownPath.current, workspaceRootRef.current),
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
      case "exit-todo":
        exitTodoView();
        break;
      case "hide-window":
        void hideCurrentView();
        break;
    }
  };

  /** Toggle cleanly between the active workspace's todos and scratch file (Cmd+Shift+T). */
  /** The run shortcut: run the shown file's text, or a Markdown fenced TS/JS block at cursor. */
  const runShown = () => {
    if (closingRef.current) return;
    const path = shownPath.current;
    if (!path || !editor.current) return;
    if (isConfigKind(kindRef.current)) {
      setError(`${fileName(path)} doesn't run: only .${RUNNABLE_EXTENSIONS.join(", .")} files do.`);
      return;
    }
    const text = editor.current.text();
    const target = resolveRunnableTarget(path, text, editor.current.cursorOffset());
    if (target) {
      setError(undefined);
      if (target.fenceIndex !== undefined) lastFenceIndexRef.current.set(path, target.fenceIndex);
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
    setError(undefined);
    void runs.startAll(
      path,
      fences.map((fence) => ({
        code: fence.code,
        ext: fence.ext,
        lang: fence.lang,
        startLine: fence.startLine,
      })),
    );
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

  const selectTheme = async (theme: ThemeId) => {
    closeThemes(false);
    const currentSettings = settingsRef.current;
    if (!currentSettings) {
      editor.current?.focus();
      return;
    }
    if (theme === currentSettings.theme) {
      editor.current?.setTheme(theme);
      editor.current?.focus();
      return;
    }
    if (settingsPath.current && saver.isDirty(settingsPath.current)) {
      editor.current?.setTheme(currentSettings.theme);
      setError("save settings.json (⌘S) before switching themes with the picker.");
      editor.current?.focus();
      return;
    }
    const seq = ++themeSeqRef.current;
    try {
      const result = await rpc.request.setTheme({ theme });
      if (closingRef.current || seq !== themeSeqRef.current) return;
      if (result.error) {
        editor.current?.setTheme(currentSettings.theme);
        setError(result.error);
      } else {
        settingsRef.current = result.settings;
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
        }
        setError(undefined);
        flash(`theme · ${theme}`);
      }
    } catch (err) {
      if (closingRef.current || seq !== themeSeqRef.current) return;
      editor.current?.setTheme(currentSettings.theme);
      setError(errorMessage(err));
    } finally {
      if (!closingRef.current) editor.current?.focus();
    }
  };

  const formatShown = async () => {
    if (closingRef.current || !editor.current) return;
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
      if (closingRef.current || shownPath.current !== path || editor.current.text() !== text) {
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

  const togglePreview = () => {
    if (closingRef.current) return;
    const path = shownPath.current;
    if (!isMarkdownDoc(kindRef.current, path)) {
      flash("Markdown preview is available for .md / .mdx files");
      return;
    }
    const next = !previewOpenRef.current;
    previewOpenRef.current = next;
    setPreviewOpen(next);
    setPreviewContent(next && editor.current ? editor.current.text() : "");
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

  const openPalette = (mode: PaletteInitialMode = "files") => {
    if (closingRef.current) return;
    closeThemes(true);
    if (paletteModeRef.current === mode) {
      closePalette();
      editor.current?.focus();
      return;
    }
    if (mode === "symbols") captureSymbols();
    const target = workspaceRef.current;
    const activeProvider = target === "cloud" ? cloudProviderRef.current : undefined;
    const wsKey = workspaceKey(target, activeProvider);
    paletteModeRef.current = mode;
    setPaletteMode(mode);
    if (mode === "todos") {
      setPaletteLoading(todoLoadedKeyRef.current !== wsKey);
      void refreshTodos(target, activeProvider).finally(() => setPaletteLoading(false));
      return;
    }
    if (mode === "files" || mode === "commands") {
      const seq = ++paletteFilesSeqRef.current;
      setPaletteLoading(mode === "files");
      if (mode === "commands" && todoLoadedKeyRef.current !== wsKey) {
        void refreshTodos(target, activeProvider);
      }
      void withCloudOp(target === "cloud", () =>
        rpc.request.listFiles({
          kind: target,
          ...(activeProvider && { provider: activeProvider }),
        }),
      )
        .then(({ files }) => {
          if (seq !== paletteFilesSeqRef.current) return;
          const shownIsTodo = !!parseTodoContext(shownPath.current, workspaceRootRef.current);
          const currentName =
            kindRef.current === target && shownPath.current && !shownIsTodo
              ? fileName(shownPath.current)
              : undefined;
          const merged =
            currentName && !files.includes(currentName) ? [currentName, ...files] : files;
          setPaletteFiles(merged);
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
    void copyText(text).then((ok) => {
      if (ok) flash(`copied · ${formatStats(text)}`);
      else setError("could not copy to clipboard.");
    });
  };

  const runMenuAction = (action: MenuAction) => {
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
      case "open-todos":
        openPalette("todos");
        break;
      case "toggle-todos":
        void toggleTodos();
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

  const installAppUpdate = async () => {
    try {
      const res = await rpc.request.installUpdate({}, { maxRequestTime: Infinity });
      if (!res.applied && res.error) setError(res.error);
    } catch (err) {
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
    saver.show(change.path, change.content);
    editor.current.replace(change.content);
    saver.track(change.path, editor.current.source());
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
        if (!allow) {
          closingRef.current = false;
          setClosing(false);
          editor.current?.setLocked(false);
          saver.pause(false);
        }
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
      if (matchesKeybinding(kb["todos.open"], e)) return hit(() => openPalette("todos"));
      if (matchesKeybinding(kb["todos.createList"], e)) {
        return hit(() => openPalette("create-todo-list"));
      }
      if (matchesKeybinding(kb["todos.newTask"], e)) {
        const hasTargetList =
          !!activeTodoListRef.current || (todoSidebarOpenRef.current && !!sidebarListRef.current);
        return hit(() => openPalette(hasTargetList ? "create-todo-task" : "todos"));
      }
      if (matchesKeybinding(kb["todos.createFile"], e)) {
        const hasTargetList =
          !!activeTodoListRef.current || (todoSidebarOpenRef.current && !!sidebarListRef.current);
        return hit(() => {
          if (!hasTargetList) {
            setError("open a todo list or task first to create a file inside it.");
            return;
          }
          openPalette("create-todo-file");
        });
      }
      if (matchesKeybinding(kb["todos.overview"], e)) {
        if (activeTodoListRef.current) {
          return hit(() => openTodoRelPath(activeTodoListRef.current!.mainFile));
        }
      }
      if (matchesKeybinding(kb["todos.renameList"], e)) {
        if (activeTodoListRef.current) return hit(() => openPalette("rename-todo-list"));
      }
      if (matchesKeybinding(kb["todos.renameTask"], e)) {
        if (activeTodoTaskRef.current) return hit(() => openPalette("rename-todo-task"));
      }
      if (matchesKeybinding(kb["todos.deleteTask"], e)) {
        if (activeTodoTaskRef.current) {
          return hit(() => void handleDeleteTodoTask(activeTodoTaskRef.current!));
        }
      }
      if (matchesKeybinding(kb["todos.deleteFile"], e)) {
        const ctx = todoContextRef.current;
        const list = activeTodoListRef.current;
        if (ctx && list && ctx.relPath !== (activeTodoTaskRef.current?.mainFile ?? list.mainFile)) {
          return hit(() => void handleDeleteTodoFile(ctx.relPath));
        }
      }
      if (matchesKeybinding(kb["todos.deleteList"], e)) {
        if (activeTodoListRef.current) {
          return hit(() => void handleDeleteTodoList(activeTodoListRef.current!));
        }
      }
      if (matchesKeybinding(kb["todos.toggleDone"], e)) {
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
        if (activeTodoTaskRef.current) {
          return hit(() => void handleToggleTodoDone(activeTodoTaskRef.current!));
        }
        if (inMarkdownEditor) {
          return hit(() => {
            editor.current?.toggleCheckbox();
          });
        }
      }
      if (matchesKeybinding(kb["view.toggleTodos"], e)) {
        return hit(() => void toggleTodos());
      }
      if (matchesKeybinding(kb["view.toggleExplorer"], e)) {
        return hit(() => toggleExplorerSidebar());
      }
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
      if (matchesKeybinding(kb["nav.next"], e)) return hit(() => void navigate(1));
      if (matchesKeybinding(kb["nav.previous"], e)) return hit(() => void navigate(-1));
      // Cmd+1..Cmd+9 switch directly to task #1..#9 when a todo list is open.
      if (
        activeTodoListRef.current &&
        e.metaKey &&
        !e.ctrlKey &&
        !e.altKey &&
        !e.shiftKey &&
        /^[1-9]$/.test(e.key)
      ) {
        const task = activeTodoListRef.current.tasks[Number(e.key) - 1];
        if (task) return hit(() => openTodoRelPath(task.mainFile));
      }
      // Before the editor sees it: Cmd+Enter or Opt+R would otherwise insert characters.
      if (matchesKeybinding(kb["run.allBlocks"], e)) return hit(() => runAllBlocksShown());
      if (matchesKeybinding(kb["run.code"], e)) return hit(() => runShown());
    };
    const autoSave = () => void saver.autoSaveNow();
    const onFocus = () => {
      if (shownPath.current && isCloudPath(shownPath.current)) rpc.send.checkCloud({});
      // Summoning panqe with window.toggle should let the user type immediately.
      if (paletteModeRef.current !== null || themeOpenRef.current) return;
      const active = document.activeElement;
      if (
        !active ||
        active === document.body ||
        !active.closest(
          ".editor, .palette, .cm-panels, .output, .preview, .config-bar, .todo-sidebar",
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
        todoLoadedKeyRef.current = undefined;
        explorerLoadedKeyRef.current = undefined;
      }
      settingsRef.current = settings;
      setLanguageServerEnabled(settings.editor.languageServer);
      document.documentElement.style.setProperty("--ui-font-size", `${settings.uiFontSize}px`);
      document.documentElement.style.setProperty("--font-smoothing", settings.editor.fontSmoothing);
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
      const { path, md5, content } = change;
      if (saver.isDirty(path)) {
        if (path === shownPath.current) setPendingCloudChange(change);
        setError(cloudChangedNotice(path));
        return;
      }
      if (path !== shownPath.current) return;
      saver.show(path, content);
      editor.current?.replace(content);
      if (editor.current) saver.track(path, editor.current.source());
      const syncedAt = Date.now();
      lastSavedRef.current.set(path, syncedAt);
      setLastSavedAt(syncedAt);
      setShownDirty(false);
      if (previewOpenRef.current && isMarkdownDoc(kindRef.current, path)) {
        setPreviewContent(content);
      }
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
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("blur", autoSave);
    window.addEventListener("pagehide", autoSave);
    window.addEventListener("focus", onFocus);
    return () => {
      mounted = false;
      clearTimeout(toastTimer.current);
      clearTimeout(previewTimerRef.current);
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

  const todoContext = !inConfig ? parseTodoContext(shownFilePath, workspaceRoot) : undefined;
  const activeTodoList: TodoList | undefined = todoContext
    ? (todoLists.find((l) => l.name === todoContext.listName) ?? {
        name: todoContext.listName,
        mainFile: todoListMainRelPath(todoContext.listName),
        files: todoContext.taskName ? [] : [todoContext.relPath],
        tasks: todoContext.taskName
          ? [
              {
                name: todoContext.taskName,
                done: false,
                mainFile: todoContext.relPath,
                files: [todoContext.relPath],
                subtasks: [],
              },
            ]
          : [],
      })
    : undefined;
  const activeTodoTask =
    activeTodoList && todoContext?.taskName
      ? activeTodoList.tasks.find((t) => t.name === todoContext.taskName)
      : undefined;
  const sidebarList: TodoList | undefined =
    todoLists.find((l) => l.name === selectedSidebarList) ?? activeTodoList ?? todoLists[0];
  activeTodoListRef.current = activeTodoList;
  activeTodoTaskRef.current = activeTodoTask;
  todoContextRef.current = todoContext;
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
        if (parseTodoContext(path, workspaceRoot)) return false;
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
            id: "run:code",
            label: "run: code",
            keywords: "execute bun script test",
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
            label: "file: create",
            keywords: "new scratch file",
            shortcut: kbBadge("file.create"),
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
              if (!closingRef.current) void saver.save(true);
              editor.current?.focus();
            },
          },
          ...(inConfig || activeTodoList
            ? [
                {
                  id: "file:close",
                  label: "file: close (back to scratch)",
                  keywords: "exit return settings keybindings snips snippets todos",
                  shortcut: kbBadge("file.close"),
                  run: () => {
                    closePalette();
                    if (isConfigKind(kindRef.current)) void returnToWorkspace();
                    else exitTodoView();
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
            id: "view:toggle-todos",
            label: "view: toggle todos",
            keywords: "todo list checklist panel sidebar scratch switch back",
            shortcut: kbBadge("view.toggleTodos"),
            current: !!activeTodoList && todoSidebarOpen && sidebarTab === "todos",
            currentLabel: "open",
            run: () => void toggleTodos(),
          },
          {
            id: "nav:next",
            label: "nav: open next file or todo",
            keywords: "below down navigate task",
            shortcut: kbBadge("nav.next"),
            run: () => void navigate(1),
          },
          {
            id: "nav:previous",
            label: "nav: open previous file or todo",
            keywords: "above up navigate task",
            shortcut: kbBadge("nav.previous"),
            run: () => void navigate(-1),
          },
          {
            id: "view:toggle-explorer",
            label: "view: toggle files explorer",
            keywords: "sidebar files tree workspace browser",
            shortcut: kbBadge("view.toggleExplorer"),
            current: todoSidebarOpen && sidebarTab === "files",
            currentLabel: "open",
            run: () => {
              closePalette();
              toggleExplorerSidebar();
              editor.current?.focus();
            },
          },
          {
            id: "todos:open",
            label: "todos: open",
            keywords: "todo lists tasks sprint",
            shortcut: kbBadge("todos.open"),
            current: !!activeTodoList,
            currentLabel: activeTodoList?.name,
            run: () => {},
          },
          {
            id: "todos:create-list",
            label: "todos: create list",
            keywords: "new todo sprint folder",
            shortcut: kbBadge("todos.createList"),
            run: () => {},
          },
          {
            id: "todos:create-task",
            label: "todos: create task",
            keywords: "new todo item subtask",
            shortcut: kbBadge("todos.newTask"),
            run: () => {
              closePalette();
              setError("open a todo list first to create a task.");
              editor.current?.focus();
            },
          },
          {
            id: "todos:create-file",
            label: "todos: create file",
            keywords: "add sibling json ts notes in todo",
            shortcut: kbBadge("todos.createFile"),
            run: () => {
              closePalette();
              setError("open a todo list or task first to create a file inside it.");
              editor.current?.focus();
            },
          },
          ...(activeTodoList
            ? [
                {
                  id: "todos:overview",
                  label: "todos: list overview",
                  keywords: "main todo list notes",
                  shortcut: kbBadge("todos.overview"),
                  run: () => {
                    closePalette();
                    openTodoRelPath(activeTodoList.mainFile);
                  },
                } satisfies PaletteCommand,
                {
                  id: "todos:rename-list",
                  label: "todos: rename list",
                  keywords: "edit todo list name",
                  shortcut: kbBadge("todos.renameList"),
                  run: () => {},
                } satisfies PaletteCommand,
                ...(activeTodoTask
                  ? [
                      {
                        id: "todos:toggle-done",
                        label: activeTodoTask.done
                          ? "todos: mark task undone"
                          : "todos: mark task done",
                        keywords: "complete check finish checkbox",
                        shortcut: kbBadge("todos.toggleDone"),
                        current: activeTodoTask.done,
                        currentLabel: "done",
                        run: () => {
                          closePalette();
                          void handleToggleTodoDone(activeTodoTask);
                          editor.current?.focus();
                        },
                      } satisfies PaletteCommand,
                      {
                        id: "todos:rename-task",
                        label: "todos: rename task",
                        keywords: "edit task name",
                        shortcut: kbBadge("todos.renameTask"),
                        run: () => {},
                      } satisfies PaletteCommand,
                      {
                        id: "todos:delete-task",
                        label: "todos: delete task",
                        keywords: "remove task",
                        shortcut: kbBadge("todos.deleteTask"),
                        run: () => {
                          closePalette();
                          void handleDeleteTodoTask(activeTodoTask);
                        },
                      } satisfies PaletteCommand,
                    ]
                  : []),
                ...(todoContext &&
                todoContext.relPath !== (activeTodoTask?.mainFile ?? activeTodoList.mainFile)
                  ? [
                      {
                        id: "todos:delete-file",
                        label: "todos: delete current file",
                        keywords: "remove sibling file",
                        shortcut: kbBadge("todos.deleteFile"),
                        run: () => {
                          closePalette();
                          void handleDeleteTodoFile(todoContext.relPath);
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
                        id: `todos:move-list-${prov ?? kind}`,
                        label: `todos: move list to ${prov ?? kind}`,
                        keywords: "transfer copy todo list workspace cloud local r2 gdrive drive",
                        run: () => {
                          closePalette();
                          void handleMoveTodoList(activeTodoList, kind, prov);
                        },
                      }) satisfies PaletteCommand,
                  ),
                {
                  id: "todos:delete-list",
                  label: "todos: delete list",
                  keywords: "remove todo list folder",
                  shortcut: kbBadge("todos.deleteList"),
                  run: () => {
                    closePalette();
                    void handleDeleteTodoList(activeTodoList);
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
                keywords: "markdown task list todo check uncheck [ ] [x]",
                shortcut:
                  kbBadge("edit.toggleCheckbox") ??
                  (!activeTodoTask ? kbBadge("todos.toggleDone") : undefined),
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
              editor.current?.runCommand(cmd.id);
            },
          })),
        ];

  const startPreviewResize = (event: React.MouseEvent) => {
    event.preventDefault();
    const move = (e: MouseEvent) => {
      const pct = ((window.innerWidth - e.clientX) / window.innerWidth) * 100;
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
    ...(previewVisible && !previewFull ? { "--preview-w": `${previewWidthPct}%` } : {}),
  } as CSSProperties;

  const currentDocName =
    kind === workspace && shownFilePath && !todoContext ? fileName(shownFilePath) : undefined;
  const settingsShortcut = kbBadge("settings.open");

  const headerMode = inConfig && activeConfigPath ? "config" : undefined;
  const configBadgeLabel = inKeybindings
    ? "keybindings"
    : inSnips
      ? snipsSource === "local"
        ? "snips"
        : `snips · ${snipsSource}`
      : "config";
  const sidebarVisible = todoSidebarOpen && (sidebarTab === "files" || !inConfig);
  const activeTaskSubDone = activeTodoTask
    ? activeTodoTask.subtasks.filter((s) => s.done).length
    : 0;
  const activeTaskSubTotal = activeTodoTask ? activeTodoTask.subtasks.length : 0;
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
        <TodoSidebar
          tab={inConfig ? "files" : sidebarTab}
          onSelectTab={(nextTab) => {
            if (inConfig && nextTab === "todos") {
              void returnToWorkspace().then(() => {
                if (!isConfigKind(kindRef.current)) selectSidebarTab("todos");
              });
              return;
            }
            selectSidebarTab(nextTab);
          }}
          list={sidebarList}
          lists={todoLists}
          loading={todoLoading}
          inTodoView={!!activeTodoList}
          showShortcuts={!!activeTodoList && activeTodoList.name === sidebarList?.name}
          activeTask={activeTodoList?.name === sidebarList?.name ? activeTodoTask : undefined}
          activeRelPath={todoContext?.relPath}
          activeLine={activeTodoTask ? cursorLine : undefined}
          dirtyRelPaths={dirtyRelPaths}
          workspace={workspace}
          cloudProvider={cloudProvider}
          files={explorerFiles}
          filesLoading={explorerLoading}
          activeFileName={currentDocName}
          activeConfigName={inConfig && shownFilePath ? fileName(shownFilePath) : undefined}
          dirtyFileNames={dirtyNames}
          exitShortcut={kbBadge("file.close")}
          sidebarShortcut={kbBadge("view.toggleTodos")}
          explorerShortcut={kbBadge("view.toggleExplorer")}
          openTodosShortcut={kbBadge("todos.open")}
          toggleDoneShortcut={kbBadge("todos.toggleDone")}
          onSelectList={(name) => {
            setSelectedSidebarList(name);
            if (activeTodoList && name !== activeTodoList.name) {
              const target = todoLists.find((l) => l.name === name);
              if (target) openTodoRelPath(target.mainFile);
            }
          }}
          onCreateList={(name) => void handleCreateTodoList(name, !!activeTodoList)}
          onOpenTodoSwitcher={() => openPalette("todos")}
          onToggleTaskDone={(list, task) => void handleToggleTodoDone(task, list)}
          onToggleSubtask={(list, task, sub) => void handleToggleTodoSubtask(list, task, sub)}
          onOpenSubtask={(task, line) => void handleOpenSubtask(task, line)}
          onQuickAddSubtask={(list, task, text) => void handleQuickAddTodoSubtask(list, task, text)}
          onOpenRelPath={openTodoRelPath}
          onQuickAddTask={(list, name) => void handleCreateTodoTask(name, list, !!activeTodoList)}
          onDeleteTask={(list, task) => void handleDeleteTodoTask(task, list)}
          onNewTaskFile={(list, task) => {
            pendingFileListRef.current = list;
            pendingFileTaskRef.current = task;
            todoFileAtListRootRef.current = false;
            openPalette("create-todo-file");
          }}
          onNewListFile={(list) => {
            pendingFileListRef.current = list;
            pendingFileTaskRef.current = undefined;
            todoFileAtListRootRef.current = true;
            openPalette("create-todo-file");
          }}
          onDeleteFile={(list, relPath) => void handleDeleteTodoFile(relPath, list)}
          onExitTodo={exitTodoView}
          onOpenFile={openWorkspaceFile}
          onCreateFile={openWorkspaceFile}
          onRenameCurrentFile={() => {
            if (!isConfigKind(kindRef.current)) openPalette("rename");
          }}
          onFileError={(msg) => setError(msg)}
          onClose={() => {
            sidebarUserToggledRef.current = false;
            setTodoSidebarOpen(false);
            editor.current?.focus();
          }}
        />
      )}
      <div ref={editorEl} className="editor" />
      {previewVisible && !previewFull && (
        <div
          className="preview-resize"
          role="separator"
          aria-orientation="vertical"
          aria-label="resize markdown preview"
          onMouseDown={startPreviewResize}
        />
      )}
      {previewVisible && shownFilePath && (
        <MarkdownPreview
          filename={fileName(shownFilePath)}
          content={previewText}
          isMdx={isMdxFile}
          full={previewFull}
          closeShortcut={kbBadge("view.markdownPreview")}
          onToggleFull={() => setPreviewFull((f) => !f)}
          onClose={() => {
            closePreview();
            editor.current?.focus();
          }}
          onOpenLink={(url) => rpc.send.openExternal({ url })}
          onRunCode={(code, ext, lang) => {
            if (!shownPath.current) return;
            setError(undefined);
            void runs.start(shownPath.current, code, {
              ext,
              name: `${fileName(shownPath.current)} (${lang})`,
            });
          }}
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
        !previewFull &&
        !inConfig &&
        shownFilePath && (
          <button
            type="button"
            className="file-pill"
            title={
              todoContext
                ? `${shownFilePath}${kbBadge("view.toggleTodos") ? ` — toggle todos (${kbBadge("view.toggleTodos")})` : ""}`
                : `${shownFilePath}${kbBadge("view.toggleExplorer") ? ` — toggle files (${kbBadge("view.toggleExplorer")})` : ""}`
            }
            onClick={() => {
              if (todoContext) void toggleTodos();
              else toggleExplorerSidebar();
              editor.current?.focus();
            }}
          >
            {shownIsCloud && (
              <span className="file-pill-scope">{cloudShortLabel(shownCloudProvider ?? "r2")}</span>
            )}
            {shownDirty && <span className="todo-tab-dirty" aria-hidden="true" />}
            <span className="file-pill-name">
              {todoContext
                ? todoContext.taskName
                  ? activeTodoTask?.mainFile === todoContext.relPath
                    ? `${todoContext.listName} / ${todoContext.taskName}`
                    : `${todoContext.listName} / ${todoContext.taskName} / ${fileName(shownFilePath)}`
                  : `${todoContext.listName} / ${fileName(shownFilePath)}`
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
      {paletteMode !== null && (
        <Palette
          key={paletteMode}
          initialMode={paletteMode}
          workspace={workspace}
          cloudProvider={cloudProvider}
          files={paletteFiles}
          loading={paletteLoading}
          currentName={currentDocName}
          dirtyNames={dirtyNames}
          commands={paletteCommands}
          symbols={symbols}
          todoLists={todoLists}
          activeTodoListName={
            activeTodoList?.name ??
            pendingFileListRef.current?.name ??
            (todoSidebarOpen ? sidebarList?.name : undefined)
          }
          activeTodoTaskName={
            todoFileAtListRootRef.current
              ? undefined
              : (pendingFileTaskRef.current?.name ?? activeTodoTask?.name)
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
          onOpenTodoList={(list) => {
            closePalette();
            openTodoRelPath(list.mainFile);
          }}
          onCreateTodoList={(name) => {
            closePalette();
            void handleCreateTodoList(name);
          }}
          onCreateTodoTask={(name) => {
            closePalette();
            void handleCreateTodoTask(name);
          }}
          onCreateTodoFile={(filename) => {
            dismissPalette();
            void handleCreateTodoFile(filename);
          }}
          onRenameTodoList={(newName) => {
            closePalette();
            void handleRenameTodoList(newName);
          }}
          onRenameTodoTask={(newName) => {
            closePalette();
            void handleRenameTodoTask(newName);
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
          onSelect={(theme) => void selectTheme(theme)}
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
