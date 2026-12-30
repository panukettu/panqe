import type { RPCSchema } from "electrobun";
import type { HttpContext, HttpResponse } from "./http";
import type { HttpSummary } from "./http-file";
import type { APP_ICONS } from "./app-icons";
import type { Keybindings, KeybindingsState } from "./keybindings";
import type { FormatterLanguage } from "./languages";
import type { SnipsLayerSource, SnipsMap, SnipsState } from "./snips";
import type { THEME_IDS } from "./themes";
import type { TaskList, Subtask } from "./tasks";

export type {
  FormatterLanguage,
  Keybindings,
  KeybindingsState,
  SnipsLayerSource,
  SnipsMap,
  SnipsState,
  TaskList,
};

export type ThemeId = (typeof THEME_IDS)[number];
export type AppIcon = (typeof APP_ICONS)[number]["id"];
export type AppearanceChange = { theme: ThemeId } | { appIcon: AppIcon };

/** How the Vim `t`-style multi-char jump motion scopes its search. */
export type JumpMode = "full" | "directional" | "auto";

/** macOS WebKit font smoothing mode: "auto" (CoreText smoothing) or "antialiased" (thin grayscale). */
export type FontSmoothing = "auto" | "antialiased";

/** settings.json's "editor" section: how the editor looks and behaves. Every key is required after merging over the defaults. */
export type EditorOptions = {
  /** CSS font-family list. */
  fontFamily: string;
  /** Pixels. */
  fontSize: number;
  /** CSS font weight, 1–1000 (Erisevka bundles 350, 400, 450, 600 and 700). */
  fontWeight: number;
  /** Pixels per line. */
  lineHeight: number;
  /** Pixels between characters; 0 is the font's own spacing. */
  letterSpacing: number;
  /** The font's programming ligatures (=>, !==, …). */
  fontLigatures: boolean;
  /** macOS font smoothing: "auto" (CoreText smoothing) or "antialiased" (thin grayscale). */
  fontSmoothing: FontSmoothing;
  lineNumbers: boolean;
  /** Wrap long lines at the window edge instead of scrolling sideways. */
  wordWrap: boolean;
  /** Columns per tab and per indent level. */
  tabSize: number;
  /** Indent with spaces (true) or tabs (false). */
  insertSpaces: boolean;
  /** Pixels of space above the first line and below the last. */
  padding: { top: number; bottom: number };
  /** Shade the line the cursor is on. */
  highlightActiveLine: boolean;
  /** A thin line before the character, a line under it, or a box over it. */
  cursorStyle: "line" | "underline" | "block";
  /** Pixels: the line's width, or the underline's thickness. */
  cursorWidth: number;
  /** Milliseconds per blink cycle; 0 doesn't blink. */
  cursorBlinkRate: number;
  /** Glide the cursor to its new place (80 ms) instead of jumping. */
  smoothCaret: boolean;
  /** Let the last line scroll up to the top of the window. */
  scrollPastEnd: boolean;
  /** Type the closing bracket or quote along with the opening one. */
  closeBrackets: boolean;
  /** Suggest completions (keywords, names in the file) while typing. */
  autocomplete: boolean;
  /** TypeScript's language server for JS/TS files and Markdown fences: hover types, completions, signature help. */
  languageServer: boolean;
  /** Also suggest names from the project and its packages that the file hasn't imported. Doesn't add the import. */
  autoImports: boolean;
  /** How jump motion searches: "full" (whole file), "directional" (forward/back in viewport), or "auto" (viewport first, full-file fallback). */
  jumpMode: JumpMode;
  /** Pixels; 0 hides the scrollbars. */
  scrollbarSize: number;
};

/** Omitted text settings follow the editor. Heading sizes scale relative to preview text. */
export type MarkdownPreviewOptions = Partial<
  Pick<EditorOptions, "fontFamily" | "fontSize" | "fontWeight" | "lineHeight" | "letterSpacing">
> & {
  headingFontFamily?: string;
  headingFontWeight: number;
  headingScale: number;
  headingLineHeight: number;
  codeFontFamily?: string;
  padding: { top: number; horizontal: number; bottom: number };
};

/** Per-language or shared `bun fmt` options under `settings.json`'s `formatter` section. */
export type FormatterRule = {
  /** Line length to wrap at (bun fmt default: 80). */
  printWidth?: number;
  /** Spaces per indentation level (falls back to editor.tabSize). */
  tabWidth?: number;
  /** Indent with tabs instead of spaces (falls back to !editor.insertSpaces). */
  useTabs?: boolean;
  /** Print semicolons at the ends of statements (false passes --no-semi). */
  semi?: boolean;
  /** Use single quotes instead of double quotes. */
  singleQuote?: boolean;
  /** Use single quotes in JSX. */
  jsxSingleQuote?: boolean;
  /** When to quote object property names. */
  quoteProps?: "as-needed" | "consistent" | "preserve";
  /** Print trailing commas in multi-line comma-separated syntax. */
  trailingComma?: "all" | "es5" | "none";
  /** Print spaces between brackets in object literals (false passes --no-bracket-spacing). */
  bracketSpacing?: boolean;
  /** Put the closing > of a multi-line JSX/HTML element at the end of the last line. */
  bracketSameLine?: boolean;
  /** Include parentheses around a sole arrow function parameter. */
  arrowParens?: "always" | "avoid";
  /** How to wrap object literals. */
  objectWrap?: "preserve" | "collapse";
  /** Enforce single attribute per line in HTML and JSX. */
  singleAttributePerLine?: boolean;
  /** Global whitespace sensitivity for HTML files. */
  htmlWhitespaceSensitivity?: "css" | "strict" | "ignore";
  /** How to wrap prose in Markdown files. */
  proseWrap?: "preserve" | "always" | "never";
  /** Control formatting of embedded code blocks (e.g. Markdown fences). */
  embeddedLanguageFormatting?: "auto" | "off";
  /** Line ending style. */
  endOfLine?: "lf" | "crlf" | "cr" | "auto";
  /** End files with a trailing newline (false passes --no-insert-final-newline). */
  insertFinalNewline?: boolean;
  /** Sort and group imports. */
  sortImports?: boolean;
  /** Sort Tailwind CSS classes. */
  sortTailwindcss?: boolean;
  /** Sort the keys of package.json. */
  sortPackageJson?: boolean;
  /** Format JSDoc comments. */
  jsdoc?: boolean;
  /** Built-in formatting preset when no config file is used. */
  flavor?: "prettier" | "oxfmt";
};

/**
 * Formatter settings (`bun fmt`): shared options at top level with optional
 * per-language overrides (`typescript`, `tsx`, `javascript`, `jsx`, `markdown`,
 * `json`, `css`, `html`, `yaml`). Empty by default.
 */
export type FormatterSettings = FormatterRule & Partial<Record<FormatterLanguage, FormatterRule>>;

/** Where the scratch file lives: a folder and the file opened in it. */
export type FileLocation = {
  /** Folder that holds the scratch file. */
  workingDirectory: string;
  /** File opened (and created if missing) inside `workingDirectory`. */
  defaultFilename: string;
};

export type CloudProvider = "gdrive" | "r2";

/** `workingDirectory` is a folder/prefix path from the remote root, e.g. "panqe" or "notes/panqe". */
export type CloudLocation = FileLocation & { provider: CloudProvider };

/** settings.json merged over src/shared/default-settings.json. */
export type Settings = {
  /** The scratch file on disk. `~` in `workingDirectory` expands to the home directory. */
  local: FileLocation;
  /** A scratch file in cloud storage; set to enable. */
  cloud?: CloudLocation;
  /** Save edits on their own. When false, nothing is written to disk except by Cmd+S. */
  autoSave: boolean;
  /** Milliseconds after the last change before an autosave. */
  autoSaveDelay: number;
  /** Editor and app colours: one of the overload themes. */
  theme: ThemeId;
  /** macOS Dock icon while the app is running. */
  appIcon: AppIcon;
  /** Base font size in pixels for UI chrome (palette, task sidebar, output panel, status indicators). */
  uiFontSize: number;
  /**
   * Run a .ts, .mts, .js, .mjs, .tsx or .jsx file after each save of it,
   * autosaves included: always (true), or only while the output panel is open
   * ("outputOpen"). Off when false or missing.
   */
  runOnSave?: boolean | "outputOpen";
  /**
   * Render at the display's full refresh rate. WebKit otherwise renders near
   * 60 fps on faster displays (50 on 100 Hz), which makes animations such as
   * the smooth caret choppier than in VS Code. Uses more power while animating.
   */
  fullFrameRate: boolean;
  /** Automatically check for and download panqe updates in the background. */
  autoUpdate: boolean;
  /** Keep the scratchbook window floating above other windows. */
  alwaysOnTop?: boolean;
  /** Show panqe on whichever macOS Space is active when toggled. */
  allWorkspaces?: boolean;
  editor: EditorOptions;
  markdownPreview: MarkdownPreviewOptions;
  /** Optional `bun fmt` options: shared defaults at top level and per-language overrides. */
  formatter: FormatterSettings;
};

export type AutoSave = Pick<Settings, "autoSave" | "autoSaveDelay">;

/** A keybinding shortcut parsed. `key` is a KeyboardEvent.key: lowercase for one character. */
export type Shortcut = { cmd: boolean; ctrl: boolean; alt: boolean; shift: boolean; key: string };

/** A chunk of a run's output, or how it ended. `id` is the webview's for that run. */
export type RunOutput = { id: number; stream: "stdout" | "stderr"; text: string };
export type RunExit = {
  id: number;
  /** null when ended by a signal. */
  code: number | null;
  signal: string | null;
  ms: number;
};

/** A run as the output panel shows it; `failed` when it couldn't start. */
export type RunView = {
  id: number;
  name: string;
  /** Whether this panel entry is a script run or a `bun check` result. */
  kind: "run" | "check";
  /** Document path that produced this panel entry. */
  path: string;
  /** Whether any output arrived; the text itself is in the panel's RunLog, not React state. */
  hasOutput: boolean;
  exit?: RunExit;
  failed?: string;
  /** Custom status line (used by `bun check` diagnostics). */
  statusLabel?: string;
};

/** The settings in effect, plus why settings.json wasn't used when it couldn't be. */
export type SettingsState = { settings: Settings; error?: string };

/** Where the scratch file is: on disk (`settings.local`) or in the cloud (`settings.cloud`). */
export type Workspace = "local" | "cloud";

/** A workspace's scratch file, settings.json, keybindings.json, or snips.json. */
export type DocKind = Workspace | "settings" | "keybindings" | "snips";

/** The file currently open in the editor. */
export type Doc = {
  kind: DocKind;
  /**
   * Absolute path on disk. A cloud file gets a virtual one under /cloud/<provider>/
   * (its folder path and name), which names its editor model and title.
   */
  path: string;
  content: string;
  /** Epoch ms when this file was last modified/saved (from disk mtime or cloud Last-Modified). */
  lastModifiedMs?: number;
};

/**
 * The cloud button: "off" when settings.json has no `cloud`, "connecting"
 * while the browser sign-in is open, "connected" once a sign-in is stored.
 */
export type CloudStatus = "off" | "disconnected" | "connecting" | "connected";

/** `error` says why the last sign-in failed or a stored one stopped working. */
export type CloudState = { status: CloudStatus; provider?: CloudProvider; error?: string };

/** `notice` says why `doc` isn't the file that was asked for, or that it changed meanwhile. */
export type Opened = SettingsState & {
  doc: Doc;
  /** Resolved root directory of the opened workspace (absolute local path or `/cloud/<provider>/<dir>`). */
  workspaceRoot?: string;
  cloud: CloudState;
  keybindings: Keybindings;
  keybindingsError?: string;
  snips?: SnipsMap;
  snipsError?: string;
  notice?: string;
  /** Present when reopening a dirty cloud file whose remote copy moved on. */
  cloudChange?: CloudChange;
};

/** The open cloud file changed in the cloud since the editor last had its text. */
export type CloudChange = { path: string; md5: string; content: string };

export type CloseChoice = "save" | "discard" | "cancel";
export type HideChoice = "save" | "hide" | "cancel";

export type UpdatePhase =
  | "idle"
  | "checking"
  | "downloading"
  | "ready"
  | "applying"
  | "up-to-date"
  | "error";

export type UpdateState = {
  phase: UpdatePhase;
  currentVersion: string;
  version?: string;
  message?: string;
  error?: string;
  /** True when triggered explicitly by the user (menu / command palette). */
  manual?: boolean;
};

export type CheckResult = {
  ok: boolean;
  diagnostics: string;
  errors: number;
  ms: number;
  label: string;
};

/** App-menu actions handled in the webview. */
export type MenuAction =
  | "close-file"
  | "open-palette"
  | "open-commands"
  | "open-symbols"
  | "open-themes"
  | "open-keybindings"
  | "open-snips"
  | "open-tasks"
  | "toggle-tasks"
  | "toggle-sketch"
  | "toggle-explorer"
  | "toggle-cloud"
  | "toggle-preview"
  | "toggle-word-wrap"
  | "run-code"
  | "run-all-blocks"
  | "copy-all"
  | "format"
  | "check-code"
  | "wrap-fence"
  | "next-placeholder"
  | "zoom-in"
  | "zoom-out"
  | "zoom-reset"
  | "check-updates";

/** A `panqe` command the window carries out (see src/cli/panqe.ts). */
export type CliAction =
  | { action: "workspace"; kind: Workspace; provider?: CloudProvider }
  /** Workspace-relative name or an absolute local path supplied by the CLI. */
  | { action: "open"; kind: Workspace; provider?: CloudProvider; path: string }
  | { action: "config"; kind: "settings" | "keybindings" | "snips"; path: string }
  | { action: "tasks"; kind: Workspace; provider?: CloudProvider }
  /** Save these files if they have unsaved edits (before the command changes them). */
  | { action: "flush"; paths: string[] };

/** Files changed outside the window (the `panqe` command, other programs): `removed` are full paths (and everything under them). */
export type WorkspaceChange = {
  kind: Workspace;
  provider?: CloudProvider;
  /** Full path of that workspace's root. */
  root: string;
  removed: string[];
  /** Files whose content changed meanwhile (e.g. a task list's `<list>.md`). */
  updated?: { path: string; content: string }[];
};

export type RunnableBlockInput = {
  code: string;
  ext: string;
  lang: string;
  startLine: number;
  /** A dynamic Markdown block: its default export is reported as a `BlockResult`. */
  name?: string;
};

/** What follows the language of a named fence, e.g. `ts #users hidden cache=5m`. */
export type BlockInfo = {
  name: string;
  hidden?: boolean;
  collapsed?: boolean;
  /** Run All reuses a result younger than this. */
  cacheMs?: number;
  /** A modifier that couldn't be read. */
  error?: string;
};

/** A parsed `{{name.path | renderer arg}}` token. */
export type BlockExpression = { name: string; path: string[]; renderer: string; arg?: string };

/** A named block's default export as JSON data, or why there is none. */
export type BlockOutcome = { ok: true; value: unknown } | { ok: false; error: string };
export type BlockResult = { id: number; name: string; ms: number; outcome: BlockOutcome };

/** A named block's latest run, kept in the webview's memory. */
export type BlockState = {
  runId: number;
  /** The code that ran: the block's result is stale once it differs. */
  code: string;
  status: "running" | "ready" | "error" | "stopped";
  /** The last value; a rerun keeps showing it until it settles. */
  value?: unknown;
  error?: string;
  ms?: number;
  /** Epoch ms when it settled. */
  at?: number;
};

/** A named block's place in the document (character offsets). */
export type NamedBlock = BlockInfo & { from: number; to: number; bodyFrom: number; bodyTo: number };

/** What the Markdown preview needs to show and run the open document's named blocks. */
export type DynamicPreview = {
  get: (name: string) => BlockState | undefined;
  subscribe: (listener: () => void) => () => void;
  run: (name: string) => void;
  openLink: (url: string) => void;
};

/** An element (or text) of a rendered block value. */
export type ViewNode =
  | string
  | { tag: string; className?: string; attrs?: Record<string, string>; children: ViewNode[] };

/** What executing a saved .http file returns (src/bun/http.ts). */
export type HttpResult = { body: unknown; status: number; headers: Record<string, string> };

/** The main process side of the `panqe` script global. `docPath` picks the workspace. */
export type ScriptHost = {
  read: (docPath: string, path: string) => Promise<string>;
  list: (docPath: string, path: string) => Promise<DirEntry[]>;
  tasks: (docPath: string) => Promise<TaskList[]>;
  http: (source: string) => Promise<HttpResult>;
};

export type AppRPC = {
  bun: RPCSchema<{
    requests: {
      confirmClose: { params: { paths: string[] }; response: CloseChoice };
      confirmHide: { params: { paths: string[] }; response: HideChoice };
      /**
       * Open a workspace's scratch file or settings.json, creating either one if
       * missing. `filename` picks a specific file inside that workspace's folder.
       * `provider` picks a specific cloud provider ("r2" or "gdrive") when `kind` is "cloud".
       * `keep`: that workspace's last file has unsaved edits, so reopen it even
       * if settings now name a different default file.
       */
      open: {
        params: {
          kind: Exclude<DocKind, "snips">;
          keep?: boolean;
          filename?: string;
          /** Optional workspace-relative path (e.g. `tasks/sprint-a/do-task-a/do-task-a.md`). */
          relativePath?: string;
          /** Absolute path requested via panqe -o. */
          localPath?: string;
          provider?: CloudProvider;
        };
        response: Opened;
      };
      /** List plain files inside the given workspace's working directory, newest first. */
      listFiles: {
        params: { kind: Workspace; provider?: CloudProvider };
        response: { files: string[] };
      };
      /** The requests inside these .http files from `listFiles`. Empty for invalid files, omits unreadable ones. */
      listHttpRequests: {
        params: { kind: Workspace; provider?: CloudProvider; files: string[] };
        response: { requests: Record<string, HttpSummary[]> };
      };
      /** List all task lists, tasks, and sibling files under `<workspace>/tasks/`. */
      listTasks: {
        params: { kind: Workspace; provider?: CloudProvider };
        response: { lists: TaskList[] };
      };
      /** Create a new task list (`tasks/<name>/<name>.md`) and return its relative path. */
      createTaskList: {
        params: { kind: Workspace; provider?: CloudProvider; name: string };
        response: { relativePath: string };
      };
      /** Create a new task inside a task list (`tasks/<list>/<task>/<task>.md`). */
      createTask: {
        params: { kind: Workspace; provider?: CloudProvider; listName: string; taskName: string };
        response: { relativePath: string; listMainPath?: string; listMainContent?: string };
      };
      /** Names of the task templates saved in a workspace (`task-templates/<name>/`). */
      listTaskTemplates: {
        params: { kind: Workspace; provider?: CloudProvider };
        response: { templates: string[] };
      };
      /** Copy a task folder to a new template, unchecking its Markdown checkboxes. */
      saveTaskTemplate: {
        params: {
          kind: Workspace;
          provider?: CloudProvider;
          listName: string;
          taskName: string;
          templateName: string;
        };
        response: { files: number };
      };
      /** Copy a template to a new task. The editor updates the list after the copy. */
      createTaskFromTemplate: {
        params: {
          kind: Workspace;
          provider?: CloudProvider;
          templateName: string;
          listName: string;
          taskName: string;
        };
        response: { relativePath: string; listMainPath: string };
      };
      /** Add the checkbox on disk only when the editor has no buffer for this list. */
      updateTemplateList: {
        params: {
          kind: Workspace;
          provider?: CloudProvider;
          listName: string;
          taskName: string;
          listMainPath: string;
        };
        response: void;
      };
      /** Delete a task template (with native confirmation). */
      deleteTaskTemplate: {
        params: { kind: Workspace; provider?: CloudProvider; templateName: string };
        response: { deleted: false } | { deleted: true; path: string };
      };
      /** Create a sibling file inside a task list or task folder. */
      createTaskFile: {
        params: {
          kind: Workspace;
          provider?: CloudProvider;
          listName: string;
          taskName?: string;
          filename: string;
        };
        response: { relativePath: string };
      };
      /** Rename a task list folder and its primary `<list>.md` file. */
      renameTaskList: {
        params: { kind: Workspace; provider?: CloudProvider; oldName: string; newName: string };
        response: { mainFile: string };
      };
      /**
       * Move a task list folder (`tasks/<name>/`: tasks and files) to another
       * workspace (local, r2, or gdrive): copy every file, then delete the source.
       * Refuses when the target already has a list of that name.
       */
      moveTaskList: {
        params: {
          kind: Workspace;
          provider?: CloudProvider;
          name: string;
          toKind: Workspace;
          toProvider?: CloudProvider;
        };
        response: { mainFile: string; moved: number };
      };
      /** Rename a task folder and its primary `<task>.md` file. */
      renameTask: {
        params: {
          kind: Workspace;
          provider?: CloudProvider;
          listName: string;
          oldName: string;
          newName: string;
        };
        response: { mainFile: string };
      };
      /** Delete a task list, task, or file under `tasks/` (with native confirmation). */
      deleteTaskPath: {
        params: {
          kind: Workspace;
          provider?: CloudProvider;
          relativePath: string;
          recursive: boolean;
          label: string;
        };
        response: { deleted: boolean; listMainPath?: string; listMainContent?: string };
      };
      /** Toggle (or set) a task's `- [ ]` / `- [x]` checkbox inside `<list>.md`. */
      toggleTaskDone: {
        params: {
          kind: Workspace;
          provider?: CloudProvider;
          listName: string;
          taskName: string;
          done?: boolean;
        };
        response: { done: boolean; mainFilePath: string; content: string };
      };
      /** Toggle (or set) a sub-task checkbox at 1-based `line` inside a task's `<task>.md`. */
      toggleSubtask: {
        params: {
          kind: Workspace;
          provider?: CloudProvider;
          relativePath: string;
          line: number;
          done?: boolean;
        };
        response: { done: boolean; path: string; content: string; subtasks: Subtask[] };
      };
      /** Append a `- [ ] <text>` sub-task to a task's `<task>.md`. */
      addSubtask: {
        params: {
          kind: Workspace;
          provider?: CloudProvider;
          relativePath: string;
          text: string;
        };
        response: { line: number; path: string; content: string; subtasks: Subtask[] };
      };
      /** Rename the currently open local or cloud file to `newFilename` in the same folder. */
      renameFile: {
        params: { path: string; newFilename: string };
        response: { doc: Doc };
      };
      /**
       * Write `content` to a previously opened, retained document. A cloud file
       * reports a detected remote change with `saved: false` and `cloudChanged`,
       * unless `manual` and that change was already sent. The checksum check and
       * upload are not atomic against other clients.
       */
      save: {
        params: { path: string; content: string; manual?: boolean };
        response: { saved: boolean };
      };
      savePastedImage: {
        params: { path: string; url: string; width: number; height: number };
        response: string;
      };
      loadPastedImage: {
        params: { path: string; name: string };
        response: string;
      };
      sendHttp: {
        params: { path: string; source: string; context: HttpContext };
        response: HttpResponse;
      };
      /** Format `content` using Bun's built-in formatter (`bun fmt`). */
      format: {
        params: { path: string; content: string; tabSize: number; insertSpaces: boolean };
        response: { ok: true; formatted: string } | { ok: false; error: string };
      };
      /** Type-check a JS/TS file or embedded JS/TS blocks in Markdown via `bun check`. */
      check: {
        params: { path: string; content: string; cursorOffset: number };
        response: CheckResult;
      };
      /** Persist a theme or app icon selection and broadcast updated settings. */
      setAppearance: {
        params: AppearanceChange;
        response: SettingsState & { settingsContent?: string };
      };
      /**
       * Run `content` (the editor's text for `path`, the open document, or a
       * fenced block with explicit `ext`) with Bun, stopping the previous run.
       * Output and exit come as messages.
       */
      run: { params: { id: number; path: string; content: string; ext?: string }; response: void };
      /** Run multiple fenced Markdown blocks sequentially under one run id. */
      runAll: {
        params: { id: number; path: string; blocks: RunnableBlockInput[] };
        response: void;
      };
      /** Check for app updates (and download automatically when available). */
      checkForUpdates: { params: { manual?: boolean }; response: UpdateState };
      /** Prepare unsaved changes, apply the downloaded update, and restart panqe. */
      installUpdate: { params: {}; response: { applied: boolean; error?: string } };
      /** Re-fetch and merge snips.json across gdrive, r2, and local. */
      reloadSnips: { params: {}; response: SnipsState };
      /** Seed snips.json if missing/empty and open it from local, r2, or gdrive. */
      openSnips: { params: { source?: SnipsLayerSource; keep?: boolean }; response: Opened };
    };
    messages: {
      /** Webview console errors, printed by the main process. */
      log: { level: "info" | "error"; message: string };
      /** Release metadata for documents no longer retained by the editor. */
      retainDocuments: { paths: string[] };
      /** The open file has (or no longer has) unsaved edits: marks the window title. */
      dirty: { dirty: boolean };
      /** The ? button in settings.json: open the README's editor options in the browser. */
      openOptionsReference: {};
      /** Open an external http(s) URL in the system browser (e.g. from Markdown preview). */
      openExternal: { url: string };
      /** Toggle window float-on-top state from the command palette. */
      toggleFloat: {};
      /** The cloud button while disconnected: sign in through the browser (or connect a specific provider). */
      connectCloud: { provider?: CloudProvider };
      /** The window got focus: look for cloud changes to the open file now. */
      checkCloud: {};
      /** The editor now shows the cloud text from `cloudChanged` (it had no unsaved edits). */
      cloudLoaded: { path: string; md5: string };
      /** Stop the current run. */
      stopRun: {};
      /** Hide the window (same as global toggle hotkey) when `file.close` is pressed on scratch. */
      hideWindow: {};
      /** The page was hidden or shown, however that happened (hide, minimize, fully covered). */
      windowHidden: { hidden: boolean };
      /** A JSON-RPC message for the TypeScript language server (src/bun/lsp.ts). */
      lspSend: { message: string };
    };
  }>;
  webview: RPCSchema<{
    requests: {
      prepareClose: { params: {}; response: boolean };
      /** Carry out a `panqe` command; `error` says why it couldn't be. */
      cli: { params: CliAction; response: { error?: string } };
    };
    messages: {
      /** App menu "Settings…": switch between settings.json and the scratch file. */
      toggleSettings: {};
      /** App menu commands dispatched to the webview. */
      menuAction: { action: MenuAction };
      /** Sent after each save of settings.json. */
      settings: SettingsState;
      /** Sent after each save of keybindings.json. */
      keybindings: KeybindingsState;
      /** Merged snips loaded or reloaded from gdrive, r2, and local snips.json. */
      snips: SnipsState;
      /** The cloud button's state changed. */
      cloud: CloudState;
      /** The `panqe` command removed or created files: refresh lists, drop removed buffers. */
      workspaceChanged: WorkspaceChange;
      /** A JSON-RPC message from the TypeScript language server. */
      lspMessage: { message: string };
      /** The language server stopped: start a new client (the server restarts on its first message). */
      lspExit: { reason: string };
      /** See `CloudChange`: reload it if there are no unsaved edits, else say so. */
      cloudChanged: CloudChange;
      runOutput: RunOutput;
      runExit: RunExit;
      /** A named Markdown block finished; sent before its run's `runExit`. */
      blockResult: BlockResult;
      /** App auto-update state changed (checking, downloading, ready, up-to-date, error). */
      update: UpdateState;
    };
  }>;
};

// Main process only.

declare module "bun" {
  interface Env {
    /** "1" only in the app check's view build (electrobun.config.ts): exposes window.panqeEditor. */
    PANQE_CHECK_HOOK?: string;
  }
}

/** An OAuth client of type "Desktop app" loaded at runtime from providers.json. */
export type GoogleClient = { id: string; secret: string };

/** Cloudflare R2 S3 API credentials loaded at runtime from providers.json. */
export type R2Config = {
  accountId: string;
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
  endpoint?: string;
};

/** Runtime cloud credentials from ~/.config/panqe/providers.json. */
export type ProvidersConfig = {
  gdrive?: GoogleClient;
  r2?: R2Config;
};

export type ProvidersState = {
  providers: ProvidersConfig;
  error?: string;
};

/** Where the refresh token is kept (the macOS Keychain; a fake in tests). */
export type SecretStore = {
  get: () => Promise<string | null>;
  set: (value: string) => Promise<void>;
  delete: () => Promise<void>;
};

/** Where a run's output and exit go (RPC messages to the webview). */
export type RunSink = {
  output: (chunk: RunOutput) => void;
  exit: (exit: RunExit) => void;
  block?: (result: BlockResult) => void;
};

/** Access tokens for API calls; `invalidate` drops a cached one the API refused. */
export type AccessTokens = { get: () => Promise<string>; invalidate: () => void };

/** The Drive v3 file fields the app asks for. `md5Checksum` is missing on Google Docs files. */
export type DriveFile = {
  id: string;
  name: string;
  mimeType: string;
  md5Checksum?: string;
  modifiedTime?: string;
};

/** A file or folder in a workspace listing. */
export type DirEntry = { name: string; dir: boolean };

/** A plain file in Drive opened as a cloud scratch file. */
export type CloudFile = { id: string; mimeType: string; path: string; lastModifiedMs?: number };

/** The Drive calls a cloud scratch file needs (src/bun/google-drive.ts; a fake in tests). */
export type Drive = {
  /** The plain file `location` names, created empty (with any missing folders) when missing. */
  open: (location: CloudLocation) => Promise<CloudFile>;
  /** Optional single-round-trip open returning metadata, md5, and content together (used by R2). */
  openWithContent?: (
    location: CloudLocation,
  ) => Promise<{ file: CloudFile; md5: string; content: string }>;
  /** Create with the final content, refusing collisions. Remove targets this exact file. */
  createFile?: (
    location: CloudLocation,
    content: string,
  ) => Promise<{ id: string; md5: string; remove: () => Promise<void> }>;
  /** Plain file names inside `workingDirectory`, most recently modified first. */
  list?: (workingDirectory: string) => Promise<string[]>;
  /** Rename an open file to `newName` in the same folder; returns the updated CloudFile. */
  rename?: (file: CloudFile, newName: string) => Promise<CloudFile>;
  /** Recursively list relative paths under `<workingDirectory>/<subDir>/`. */
  listTree?: (workingDirectory: string, subDir: string) => Promise<string[]>;
  /** Read multiple workspace-relative files in parallel (used to fast-load task `<list>.md` checkboxes). */
  readMany?: (workingDirectory: string, relPaths: string[]) => Promise<Map<string, string>>;
  /** Rename a folder/prefix under `workingDirectory`, optionally renaming its primary file. */
  renamePrefix?: (
    workingDirectory: string,
    oldRelDir: string,
    newRelDir: string,
    primaryFileRename?: { oldName: string; newName: string },
  ) => Promise<void>;
  /** Files and folders directly inside `<workingDirectory>/<relDir>` ("" for the root), folders first. */
  listDir?: (workingDirectory: string, relDir: string) => Promise<DirEntry[]>;
  /** Create the folder `<workingDirectory>/<relDir>` (and missing parents). */
  mkdir?: (workingDirectory: string, relDir: string) => Promise<void>;
  /** Delete a file or folder/prefix at `relPath` under `workingDirectory`. */
  deletePath?: (workingDirectory: string, relPath: string, recursive: boolean) => Promise<void>;
  /** The content's md5, "" for an empty file without one. Throws when the file is in the trash. */
  md5: (id: string) => Promise<string>;
  download: (id: string) => Promise<string>;
  /** Replace the content; returns the new md5. */
  upload: (id: string, content: string, mimeType: string) => Promise<string>;
};

/**
 * A cloud file's sync state: `base` is the md5 of the cloud text the editor's
 * text started from; `sent` is a newer cloud md5 already sent to the webview.
 */
export type CloudEntry = CloudFile & { base: string; sent?: string };
