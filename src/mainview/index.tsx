import { type CSSProperties, useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import {
  CLOUD_ROOT,
  cloudChangedNotice,
  cloudLabel,
  cloudProviderFromPath,
  fileName,
} from "../shared/cloud";
import { resolveRunnableTarget } from "../shared/fences";
import { isFormattable, languageForPath, RUNNABLE_EXTENSIONS } from "../shared/languages";
import { matchesShortcut, parseShortcut } from "../shared/shortcut";
import { formatStats } from "../shared/templates";
import type {
  AutoSave,
  CloudChange,
  CloudProvider,
  CloudStatus,
  DocKind,
  EditorOptions,
  MenuAction,
  Opened,
  Settings,
  ThemeId,
  Workspace,
} from "../shared/types";
import { copyText } from "./clipboard";
import { createEditor, type ScratchEditor } from "./editor";
import { Output, useRuns } from "./output";
import { Palette } from "./palette";
import {
  errorMessage,
  onCloud,
  onCloudChanged,
  onMenuAction,
  onPrepareClose,
  onSettings,
  onToggleSettings,
  rpc,
} from "./rpc";
import { createSaver } from "./saver";
import { ThemePalette } from "./theme-palette";

/** Each autosave of a cloud file is an upload: not more often than this. */
const CLOUD_MIN_AUTOSAVE_MS = 2000;

const autoSaveFor = ({ autoSave, autoSaveDelay }: Settings, kind: DocKind): AutoSave => ({
  autoSave,
  autoSaveDelay: kind === "cloud" ? Math.max(autoSaveDelay, CLOUD_MIN_AUTOSAVE_MS) : autoSaveDelay,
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
) => {
  const name = cloudLabel(provider);
  if (status === "connecting") {
    return {
      state: "connecting",
      label: `Signing in to ${name}: finish in the browser (click to start over)`,
    };
  }
  if (status !== "connected") return { state: "disconnected", label: `Connect ${name}` };
  if (syncing) {
    return {
      state: workspace === "cloud" ? "cloud" : "local",
      label: `Syncing with ${name}…`,
    };
  }
  return workspace === "cloud"
    ? { state: "cloud", label: "Back to the local file (⇧⌘D)" }
    : { state: "local", label: `Open the ${name} file (⇧⌘D)` };
};

function App() {
  const editorEl = useRef<HTMLDivElement>(null);
  const editor = useRef<ScratchEditor | null>(null);
  // The open document's kind and path, for handlers; `kind` mirrors it for rendering.
  const kindRef = useRef<DocKind>("local");
  const shownPath = useRef<string>(undefined);
  const settingsRef = useRef<Settings>(undefined);
  /** Where Cmd+, goes back to and what the cloud button switches away from. */
  const workspaceRef = useRef<Workspace>("local");
  /** Each workspace's file last shown, to keep it if it has unsaved edits. */
  const lastPath = useRef<Partial<Record<Workspace, string>>>({});
  const cloudRef = useRef<CloudStatus>("off");
  /** The cloud was clicked while disconnected: open it once signed in. */
  const openCloudWhenConnected = useRef(false);
  const switching = useRef(false);
  const switchPending = useRef<Promise<void>>(Promise.resolve());
  const closingRef = useRef(false);
  const [closing, setClosing] = useState(false);
  const settingsPath = useRef<string>(undefined);
  const [kind, setKind] = useState<DocKind>("local");
  const [workspace, setWorkspace] = useState<Workspace>("local");
  const [cloud, setCloud] = useState<CloudStatus>("off");
  const [cloudProvider, setCloudProvider] = useState<CloudProvider>();
  const [cloudSyncing, setCloudSyncing] = useState(false);
  const [pendingCloudChange, setPendingCloudChange] = useState<CloudChange>();
  const [error, setError] = useState<string>();
  const [toast, setToast] = useState<string>();
  const toastTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const [selectionStats, setSelectionStats] = useState<string>();
  const [fatal, setFatal] = useState<string>();
  const [paletteOpen, setPaletteOpen] = useState(false);
  const paletteOpenRef = useRef(false);
  paletteOpenRef.current = paletteOpen;
  const [themeOpen, setThemeOpen] = useState(false);
  const themeOpenRef = useRef(false);
  themeOpenRef.current = themeOpen;
  const zoomDeltaRef = useRef(0);
  const checkSeqRef = useRef(0);
  const themeSeqRef = useRef(0);
  /** Last Markdown fence index run per document, for runOnSave while output is open. */
  const lastFenceIndexRef = useRef(new Map<string, number>());
  const [paletteFiles, setPaletteFiles] = useState<string[]>([]);
  const [paletteLoading, setPaletteLoading] = useState(false);
  const [outputHeight, setOutputHeight] = useState<number>();
  const runs = useRuns();
  /** For handlers made in the first render: what kind/path the output panel currently shows. */
  const outputViewRef = useRef<{ kind: "run" | "check"; path: string } | undefined>(undefined);
  outputViewRef.current = runs.run ? { kind: runs.run.kind, path: runs.run.path } : undefined;

  const flash = (message: string) => {
    setToast(message);
    clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(undefined), 1600);
  };

  const zoomedOptions = (base: EditorOptions): EditorOptions => {
    if (!zoomDeltaRef.current) return base;
    const min = Math.min(8, base.fontSize);
    const max = Math.max(48, base.fontSize);
    const fontSize = Math.max(
      min,
      Math.min(max, Math.round((base.fontSize + zoomDeltaRef.current) * 10) / 10),
    );
    const lineHeight = Math.max(8, Math.round(base.lineHeight * (fontSize / base.fontSize)));
    return { ...base, fontSize, lineHeight };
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
    const next = zoomedOptions(base);
    void editor.current.setOptions(next);
    flash(
      delta === "reset" ? `Font size reset (${next.fontSize} px)` : `Font size ${next.fontSize} px`,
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
    if (path !== shownPath.current || kindRef.current === "settings") return;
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

  const [saver] = useState(() =>
    createSaver({
      write: async (path, content, manual) => {
        const isCloud = path.startsWith(`${CLOUD_ROOT}/`);
        const cursorAtSave = path === shownPath.current ? (editor.current?.cursorOffset() ?? 0) : 0;
        if (isCloud) setCloudSyncing(true);
        try {
          const { saved } = await rpc.request.save({ path, content, manual });
          if (saved) {
            // Written over the cloud change: its notice is done.
            setError((shown) => (shown === cloudChangedNotice(path) ? undefined : shown));
            setPendingCloudChange((pending) => (pending?.path === path ? undefined : pending));
            runAfterSave(path, content, cursorAtSave);
          }
          return saved;
        } finally {
          if (isCloud) setCloudSyncing(false);
        }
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

  const retainDocuments = () => {
    const paths = [
      shownPath.current,
      settingsPath.current,
      ...Object.values(lastPath.current),
    ].filter((path): path is string => path !== undefined);
    const retained = saver.retain(paths);
    const kept = new Set(retained);
    for (const path of lastFenceIndexRef.current.keys()) {
      if (!kept.has(path)) lastFenceIndexRef.current.delete(path);
    }
    editor.current?.retain(retained);
    rpc.send.retainDocuments({ paths: retained });
  };

  const show = async ({ doc, settings, error, notice, cloud, cloudChange }: Opened) => {
    if (doc.kind === "settings") settingsPath.current = doc.path;
    kindRef.current = doc.kind;
    setKind(doc.kind);
    shownPath.current = doc.path;
    settingsRef.current = settings;
    if (doc.kind !== "settings") {
      workspaceRef.current = doc.kind;
      setWorkspace(doc.kind);
      lastPath.current[doc.kind] = doc.path;
    }
    setCloudStatus(cloud.status);
    setCloudProvider(cloud.provider);
    setError(notice ?? error ?? cloud.error);
    setPendingCloudChange(cloudChange);
    saver.configure(autoSaveFor(settings, doc.kind));
    // Unsaved text from before a switch wins over the file's.
    const content = saver.show(doc.path, doc.content);
    if (editor.current) editor.current.open(doc.path, content);
    else {
      if (!editorEl.current) return;
      editor.current = await createEditor(
        editorEl.current,
        { path: doc.path, content },
        settings.editor,
        settings.theme,
        {
          change: saver.change,
          save: () => {
            if (!closingRef.current) void saver.save(true);
          },
          selection: (selected) => {
            setSelectionStats(selected ? formatStats(selected, true) : undefined);
          },
          formatError: (message) => setError(message),
        },
      );
    }
    // Settings saved while the editor was being created: apply the latest.
    const latest = settingsRef.current;
    if (latest && latest !== settings) {
      editor.current.setTheme(latest.theme);
      void editor.current.setOptions(latest.editor);
    }
    saver.track(doc.path, editor.current.source());
    retainDocuments();
  };

  /** Open a workspace's file or settings.json; a failed switch stays put. */
  const switchTo = (next: DocKind, filename?: string): Promise<void> => {
    if (switching.current || closingRef.current) return switchPending.current;
    const task = async () => {
      switching.current = true;
      try {
        // Autosave on: land pending edits (and so settings changes) first.
        // Autosave off: nothing is written; unsaved edits stay in the editor.
        await saver.autoSaveNow();
        const previous = next === "settings" ? undefined : lastPath.current[next];
        const keep = filename
          ? next === "cloud" &&
            saver
              .dirtyPaths()
              .some((path) => path.startsWith(`${CLOUD_ROOT}/`) && fileName(path) === filename)
          : !!previous && saver.isDirty(previous);
        await show(
          await rpc.request.open({
            kind: next,
            keep,
            ...(filename && { filename }),
          }),
        );
      } catch (err) {
        setError(errorMessage(err));
      } finally {
        switching.current = false;
        editor.current?.focus();
      }
    };
    switchPending.current = task();
    return switchPending.current;
  };

  /** The run shortcut: run the shown file's text, or a Markdown fenced TS/JS block at cursor. */
  const runShown = () => {
    if (closingRef.current) return;
    const path = shownPath.current;
    if (!path || !editor.current) return;
    if (kindRef.current === "settings") {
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
        "No runnable code block here: put the cursor inside a ```ts/js fence, or switch files (⌘P).",
      );
      return;
    }
    setError(`${fileName(path)} doesn't run: only .${RUNNABLE_EXTENSIONS.join(", .")} files do.`);
  };

  const closeThemes = (revert = true) => {
    if (!themeOpenRef.current) return;
    setThemeOpen(false);
    if (revert && settingsRef.current) editor.current?.setTheme(settingsRef.current.theme);
  };

  const openThemes = () => {
    if (closingRef.current) return;
    setPaletteOpen(false);
    if (themeOpenRef.current) {
      closeThemes(true);
      editor.current?.focus();
      return;
    }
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
      setError("Save settings.json (⌘S) before switching themes with the picker.");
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
        flash(`Theme · ${theme}`);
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
    const isJsonFile = kindRef.current === "settings" || /\.json$/i.test(path);
    const selected = editor.current.selectionText();
    if (selected) {
      if (isJsonFile || !isFormattable(path)) {
        const result = editor.current.formatJson();
        if (result.ok) {
          setError(undefined);
          flash("Formatted JSON");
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
          flash("Already formatted");
          return;
        }
        editor.current.replaceSelection(formatted);
        setError(undefined);
        flash("Formatted selection");
      } catch (err) {
        if (!closingRef.current && shownPath.current === path) setError(errorMessage(err));
      }
      return;
    }

    if (isJsonFile || !isFormattable(path)) {
      const result = editor.current.formatJson();
      if (result.ok) {
        setError(undefined);
        flash("Formatted JSON");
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
        flash("Already formatted");
        return;
      }
      editor.current.replace(res.formatted);
      setError(undefined);
      flash("Formatted");
    } catch (err) {
      if (!closingRef.current && shownPath.current === path) setError(errorMessage(err));
    }
  };

  const checkShown = async () => {
    if (closingRef.current || !editor.current) return;
    const path = shownPath.current;
    if (!path) return;
    if (kindRef.current === "settings") {
      setError("settings.json is checked automatically on save.");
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
        flash(`Check passed · 0 errors (${res.ms} ms)`);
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
    setPaletteOpen(false);
    closeThemes(true);
    return switchTo(kindRef.current === "settings" ? workspaceRef.current : "settings");
  };

  const pressCloud = () => {
    if (closingRef.current) return;
    setPaletteOpen(false);
    closeThemes(true);
    if (cloudRef.current === "connected") {
      void switchTo(workspaceRef.current === "cloud" ? "local" : "cloud");
      return;
    }
    if (cloudRef.current === "off") return;
    openCloudWhenConnected.current = true;
    rpc.send.connectCloud({});
  };

  const openPalette = () => {
    if (closingRef.current) return;
    closeThemes(true);
    if (paletteOpenRef.current) {
      setPaletteOpen(false);
      editor.current?.focus();
      return;
    }
    const target = workspaceRef.current;
    setPaletteOpen(true);
    setPaletteLoading(true);
    void rpc.request
      .listFiles({ kind: target })
      .then(({ files }) => {
        const currentName =
          kindRef.current === target && shownPath.current ? fileName(shownPath.current) : undefined;
        const merged =
          currentName && !files.includes(currentName) ? [currentName, ...files] : files;
        setPaletteFiles(merged);
      })
      .catch((err: unknown) => {
        setPaletteOpen(false);
        setError(errorMessage(err));
      })
      .finally(() => setPaletteLoading(false));
  };

  const copyAll = () => {
    if (closingRef.current || !editor.current) return;
    const text = editor.current.text();
    void copyText(text).then((ok) => {
      if (ok) flash(`Copied · ${formatStats(text)}`);
      else setError("Could not copy to clipboard.");
    });
  };

  const runMenuAction = (action: MenuAction) => {
    if (closingRef.current) return;
    switch (action) {
      case "open-palette":
        openPalette();
        break;
      case "open-themes":
        openThemes();
        break;
      case "toggle-cloud":
        pressCloud();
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
        if (!editor.current?.jumpPlaceholder(true)) flash("No {{placeholders}} in file");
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
    }
  };

  const reloadCloudChange = () => {
    const change = pendingCloudChange;
    if (!change || change.path !== shownPath.current || !editor.current) return;
    saver.show(change.path, change.content);
    editor.current.replace(change.content);
    saver.track(change.path, editor.current.source());
    rpc.send.cloudLoaded({ path: change.path, md5: change.md5 });
    setPendingCloudChange(undefined);
    setError(undefined);
    flash(`Reloaded from ${cloudLabel(cloudProviderFromPath(change.path))}`);
    editor.current.focus();
  };

  useEffect(() => {
    let mounted = true;
    const stopClose = onPrepareClose(async () => {
      closingRef.current = true;
      setClosing(true);
      setPaletteOpen(false);
      closeThemes(true);
      saver.pause(true);
      let allow = false;
      try {
        await switchPending.current;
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
            [previous, "Some changes could not be saved. The window has been kept open."]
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
      }
    });
    switchPending.current = startup;

    // App-level shortcuts caught before CodeMirror or WKWebView handles them.
    const onKey = (e: KeyboardEvent) => {
      if (closingRef.current) return;
      const lower = e.key.toLowerCase();
      if (e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey && e.key === ",") {
        e.preventDefault();
        e.stopPropagation();
        void toggleSettings();
        return;
      }
      if (e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey && lower === "p") {
        e.preventDefault();
        e.stopPropagation();
        openPalette();
        return;
      }
      if (e.metaKey && e.shiftKey && !e.ctrlKey && !e.altKey && lower === "d") {
        if (cloudRef.current !== "off") {
          e.preventDefault();
          e.stopPropagation();
          pressCloud();
          return;
        }
      }
      if (e.metaKey && e.shiftKey && !e.ctrlKey && !e.altKey && lower === "c") {
        e.preventDefault();
        e.stopPropagation();
        copyAll();
        return;
      }
      if (e.metaKey && e.shiftKey && !e.ctrlKey && !e.altKey && lower === "t") {
        e.preventDefault();
        e.stopPropagation();
        openThemes();
        return;
      }
      if (e.metaKey && e.shiftKey && !e.ctrlKey && !e.altKey && lower === "f") {
        e.preventDefault();
        e.stopPropagation();
        void formatShown();
        return;
      }
      if (e.metaKey && e.shiftKey && !e.ctrlKey && !e.altKey && lower === "k") {
        e.preventDefault();
        e.stopPropagation();
        void checkShown();
        return;
      }
      if (e.metaKey && !e.ctrlKey && !e.altKey && (e.key === "=" || e.key === "+")) {
        e.preventDefault();
        e.stopPropagation();
        applyZoom(1);
        return;
      }
      if (e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey && e.key === "-") {
        e.preventDefault();
        e.stopPropagation();
        applyZoom(-1);
        return;
      }
      if (e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey && e.key === "0") {
        e.preventDefault();
        e.stopPropagation();
        applyZoom("reset");
        return;
      }
      if (paletteOpenRef.current || themeOpenRef.current) return;
      // Before the editor sees it: Cmd+Enter would otherwise insert a line.
      const run = settingsRef.current?.runShortcut;
      if (run && matchesShortcut(parseShortcut(run), e)) {
        e.preventDefault();
        e.stopPropagation();
        runShown();
      }
    };
    const autoSave = () => void saver.autoSaveNow();
    const onFocus = () => {
      if (kindRef.current === "cloud") rpc.send.checkCloud({});
      // Summoning panqe with toggleShortcut should let the user type immediately.
      if (paletteOpenRef.current || themeOpenRef.current) return;
      const active = document.activeElement;
      if (
        !active ||
        active === document.body ||
        !active.closest(".editor, .palette, .cm-panels, .output")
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
      settingsRef.current = settings;
      saver.configure(autoSaveFor(settings, kindRef.current));
      editor.current?.setTheme(settings.theme);
      void editor.current?.setOptions(zoomedOptions(settings.editor));
    });
    const stopCloud = onCloud(({ status, provider, error }) => {
      setCloudStatus(status);
      setCloudProvider(provider);
      if (error) setError(error);
      if (status === "connecting") return;
      const open = openCloudWhenConnected.current && status === "connected";
      openCloudWhenConnected.current = false;
      if (open) void switchTo("cloud");
      else if (status !== "connected" && workspaceRef.current === "cloud") {
        // Cloud turned off or signed out: back to the local file.
        workspaceRef.current = "local";
        setWorkspace("local");
        if (kindRef.current === "cloud") void switchTo("local");
      }
    });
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
      setPendingCloudChange(undefined);
      rpc.send.cloudLoaded({ path, md5 });
    });
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("blur", autoSave);
    window.addEventListener("pagehide", autoSave);
    window.addEventListener("focus", onFocus);
    return () => {
      mounted = false;
      clearTimeout(toastTimer.current);
      stopClose();
      saver.dispose();
      editor.current?.dispose();
      editor.current = null;
      stopToggle();
      stopMenu();
      stopSettings();
      stopCloud();
      stopCloudChanged();
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("blur", autoSave);
      window.removeEventListener("pagehide", autoSave);
      window.removeEventListener("focus", onFocus);
    };
  }, []);

  const inSettings = kind === "settings";
  const cloudShown = cloudButton(cloud, workspace, cloudSyncing, cloudProvider);
  const canReloadCloud =
    !!pendingCloudChange && pendingCloudChange.path === shownPath.current && !closing;
  const dirtyNames = new Set(
    saver
      .dirtyPaths()
      .filter((path) =>
        workspace === "cloud"
          ? path.startsWith(`${CLOUD_ROOT}/`)
          : !path.startsWith(`${CLOUD_ROOT}/`) && path !== settingsPath.current,
      )
      .map(fileName),
  );
  const appStyle =
    runs.run && outputHeight ? ({ "--output-h": `${outputHeight}px` } as CSSProperties) : undefined;

  return (
    <div className="app" data-output={runs.run ? "" : undefined} style={appStyle}>
      <div ref={editorEl} className="editor" />
      {fatal && <p className="fatal">{fatal}</p>}
      {error && (
        <div className="notice" role="status" title={error}>
          <span className="notice-text">{error}</span>
          {canReloadCloud && (
            <button type="button" className="notice-action" onClick={reloadCloudChange}>
              Reload
            </button>
          )}
          <button
            type="button"
            className="notice-dismiss"
            aria-label="Dismiss notice"
            onClick={() => setError(undefined)}
          >
            ×
          </button>
        </div>
      )}
      {!error && toast && (
        <p className="toast" role="status">
          {toast}
        </p>
      )}
      {!error && !toast && selectionStats && <p className="stats">{selectionStats}</p>}
      {cloud !== "off" && (
        <button
          disabled={closing}
          type="button"
          className="icon-button cloud"
          data-state={cloudShown.state}
          data-syncing={cloudSyncing ? "true" : undefined}
          aria-label={cloudShown.label}
          aria-pressed={cloud === "connected" ? workspace === "cloud" : undefined}
          title={cloudShown.label}
          onClick={pressCloud}
        >
          <CloudIcon />
        </button>
      )}
      {inSettings && (
        <button
          disabled={closing}
          type="button"
          className="icon-button help"
          aria-label="Editor options reference"
          title="Editor options reference (opens in browser)"
          onClick={() => rpc.send.openOptionsReference({})}
        >
          <HelpIcon />
        </button>
      )}
      <button
        disabled={closing}
        type="button"
        className="icon-button cog"
        aria-label={inSettings ? "Back to file" : "Settings"}
        aria-pressed={inSettings}
        title={inSettings ? "Back to file (⌘,)" : "Settings (⌘,)"}
        onClick={() => void toggleSettings()}
      >
        <CogIcon />
      </button>
      {paletteOpen && (
        <Palette
          workspace={workspace}
          cloudProvider={cloudProvider}
          files={paletteFiles}
          loading={paletteLoading}
          currentName={
            kind === workspace && shownPath.current ? fileName(shownPath.current) : undefined
          }
          dirtyNames={dirtyNames}
          onSelect={(filename) => {
            setPaletteOpen(false);
            void switchTo(workspace, filename);
          }}
          onClose={() => {
            setPaletteOpen(false);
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
          shortcut={settingsRef.current?.runShortcut ?? ""}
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
