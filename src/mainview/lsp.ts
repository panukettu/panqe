import { javascriptLanguage, typescriptLanguage } from "@codemirror/lang-javascript";
import type { CompletionSource } from "@codemirror/autocomplete";
import {
  hoverTooltips,
  LSPClient,
  LSPPlugin,
  serverCompletionSource,
  signatureHelp,
  Workspace,
  type Transport,
  type WorkspaceFile,
} from "@codemirror/lsp-client";
import { ChangeSet, EditorState, Facet, Text, type Extension } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { fenceLanguage, findRunnableFences, maskFences } from "../shared/fences";
import { languageForPath, type LanguageId } from "../shared/languages";
import type { DocKind, EditorOptions } from "../shared/types";
import { mayChangeFences } from "./fence-changes";
import { onLspExit, onLspMessage, rpc } from "./rpc";

/**
 * The editor side of TypeScript's language server (src/bun/lsp.ts): hovers
 * with inferred types, completions, and signature help for .ts/.tsx/.js/.jsx
 * files and the JS/TS fences of Markdown files.
 */

const LANGUAGE_IDS: Partial<Record<LanguageId, string>> = {
  typescript: "typescript",
  tsx: "typescriptreact",
  javascript: "javascript",
  jsx: "javascriptreact",
};

/** `file://` URI of an absolute (or virtual /cloud/...) path. */
export const fileUri = (path: string) =>
  `file://${path.split("/").map(encodeURIComponent).join("/")}`;

const ALLOWED_TAGS = new Set(
  "b blockquote br code del div em h1 h2 h3 h4 h5 h6 hr i li ol p pre span strong sub sup table tbody td th thead tr ul".split(
    " ",
  ),
);
const ALLOWED_ATTRS = new Set(["class", "title"]);

/**
 * Hover and signature docs are Markdown from type definitions (any package's
 * JSDoc) rendered to HTML. This window can run code through the main process,
 * so keep only plain formatting: no scripts, handlers, styles or links (a
 * followed link would navigate the editor window away; its text stays).
 */
export const sanitizeHTML = (html: string): string => {
  const doc = new DOMParser().parseFromString(`<body>${html}</body>`, "text/html");
  const clean = (el: Element) => {
    // Copies: the loop removes and replaces nodes in these live collections.
    for (const child of Array.from(el.children)) {
      const tag = child.tagName.toLowerCase();
      if (!ALLOWED_TAGS.has(tag)) {
        if (
          ["script", "style", "iframe", "object", "embed", "template", "svg", "math"].includes(tag)
        ) {
          child.remove();
        } else {
          clean(child);
          child.replaceWith(...child.childNodes);
        }
        continue;
      }
      for (const attr of Array.from(child.attributes)) {
        if (!ALLOWED_ATTRS.has(attr.name.toLowerCase())) child.removeAttribute(attr.name);
      }
      clean(child);
    }
  };
  clean(doc.body);
  return doc.body.innerHTML;
};

const listeners = new Set<(message: string) => void>();
onLspMessage((message) => {
  for (const listener of listeners) listener(message);
});

const transport: Transport = {
  send: (message) => rpc.send.lspSend({ message }),
  subscribe: (handler) => void listeners.add(handler),
  unsubscribe: (handler) => void listeners.delete(handler),
};

// Store this on the editor state, so a virtual URI does not outlive the file.
const maskedMarkdown = Facet.define<boolean, boolean>({
  combine: (values) => values.includes(true),
});

const maskedDoc = (doc: Text) => Text.of((maskFences(doc.toString())?.text ?? "").split("\n"));

/** One change replacing what differs between `prev` and `next`. */
const replacement = (prev: Text, next: Text): ChangeSet => {
  const a = prev.toString();
  const b = next.toString();
  let start = 0;
  while (start < a.length && start < b.length && a.charCodeAt(start) === b.charCodeAt(start)) {
    start++;
  }
  let endA = a.length;
  let endB = b.length;
  while (endA > start && endB > start && a.charCodeAt(endA - 1) === b.charCodeAt(endB - 1)) {
    endA--;
    endB--;
  }
  return start === endA && start === endB
    ? ChangeSet.empty(a.length)
    : ChangeSet.of({ from: start, to: endA, insert: b.slice(start, endB) }, a.length);
};

type WorkspaceFileUpdate = ReturnType<Workspace["syncFiles"]>[number];

class OpenFile implements WorkspaceFile {
  constructor(
    readonly uri: string,
    readonly languageId: string,
    public version: number,
    public doc: Text,
    readonly view: EditorView,
    readonly masked: boolean,
  ) {}
  getView() {
    return this.view;
  }
}

/**
 * lsp-client's default workspace (one file per editor, synced from its
 * changes), except that a Markdown file is synced as its masked text.
 */
class PanqeWorkspace extends Workspace {
  files: OpenFile[] = [];
  // One increasing counter also keeps versions increasing on close/reopen
  // without retaining every path the user has ever visited.
  private nextVersion = 0;

  syncFiles(): WorkspaceFileUpdate[] {
    const updates: WorkspaceFileUpdate[] = [];
    for (const file of this.files) {
      const plugin = LSPPlugin.get(file.view);
      if (!plugin || plugin.unsyncedChanges.empty) continue;
      const prevDoc = file.doc;
      const doc = file.masked ? maskedDoc(file.view.state.doc) : file.view.state.doc;
      const changes = file.masked ? replacement(prevDoc, doc) : plugin.unsyncedChanges;
      plugin.clear();
      if (changes.empty) continue;
      file.doc = doc;
      file.version = this.nextVersion++;
      updates.push({ file, prevDoc, changes });
    }
    return updates;
  }

  openFile(uri: string, languageId: string, view: EditorView) {
    if (this.getFile(uri)) throw new Error(`${uri} is open twice`);
    const masked = view.state.facet(maskedMarkdown);
    const doc = masked ? maskedDoc(view.state.doc) : view.state.doc;
    const file = new OpenFile(uri, languageId, this.nextVersion++, doc, view, masked);
    this.files.push(file);
    this.client.didOpen(file);
  }

  closeFile(uri: string) {
    if (!this.getFile(uri)) return;
    this.files = this.files.filter((file) => file.uri !== uri);
    this.client.didClose(uri);
  }
}

/** Fence bodies (start, end) of a Markdown doc, cached per document. */
const fenceBodies = new WeakMap<Text, [number, number][]>();
const inFenceBody = (doc: Text, pos: number) => {
  let bodies = fenceBodies.get(doc);
  if (!bodies) {
    const text = doc.toString();
    bodies = findRunnableFences(text).map((fence) => {
      const start = Math.min(text.indexOf("\n", fence.from) + 1 || text.length, text.length);
      return [start, start + fence.code.length];
    });
    fenceBodies.set(doc, bodies);
  }
  return bodies.some(([start, end]) => pos >= start && pos <= end);
};

/** Server completions, in a Markdown file only inside its JS/TS fences. */
const completions: CompletionSource = (context) => {
  if (context.state.facet(maskedMarkdown) && !inFenceBody(context.state.doc, context.pos))
    return null;
  return serverCompletionSource(context);
};

let client: LSPClient | undefined;
let autoImports = false;
/** Per path (and fence language), so a stored editor state keeps an identical extension until the client resets. */
const extensions = new Map<string, Extension>();
export const forgetLanguageExtensions = (match: (path: string) => boolean) => {
  for (const key of extensions.keys()) {
    const separator = key.indexOf("\0");
    if (match(separator < 0 ? key : key.slice(0, separator))) extensions.delete(key);
  }
};

const changeListeners = new Set<() => void>();
const notifyChange = () => {
  for (const listener of changeListeners) listener();
};

const clientNow = () =>
  (client ??= new LSPClient({
    timeout: 5000,
    initializationOptions: { userPreferences: { includeCompletionsForModuleExports: autoImports } },
    sanitizeHTML,
    workspace: (lspClient) => new PanqeWorkspace(lspClient),
    highlightLanguage: (name) =>
      /^(ts|tsx|typescript|typescriptreact)$/i.test(name)
        ? typescriptLanguage
        : /^(js|jsx|javascript|javascriptreact)$/i.test(name)
          ? javascriptLanguage
          : null,
    extensions: [
      hoverTooltips(),
      signatureHelp(),
      // Feeds the editor's own autocompletion (settings.editor.autocomplete), alongside its other sources.
      EditorState.languageData.of(() => [{ autocomplete: completions }]),
    ],
  }).connect(transport));

/** Editors re-pick their extension, which connects a new client. Its `initialize` restarts the server. */
const restartClient = () => {
  client?.disconnect();
  client = undefined;
  extensions.clear();
  notifyChange();
};
onLspExit(restartClient);

/**
 * Called when the shown file's language server extension should be picked
 * again: the server restarted, or a Markdown file's fences changed.
 */
export const onLanguageServerChange = (listener: () => void) => {
  changeListeners.add(listener);
  return () => void changeListeners.delete(listener);
};

let enabled = true;

/**
 * settings.editor.languageServer: off detaches every editor and drops the client.
 * settings.editor.autoImports: the server reads it once, when a client starts.
 */
export const configureLanguageServer = (
  settings: Pick<EditorOptions, "languageServer" | "autoImports">,
) => {
  const next = settings.languageServer;
  const restart = settings.autoImports !== autoImports && next && enabled;
  autoImports = settings.autoImports;
  if (restart) restartClient();
  if (next === enabled) return;
  enabled = next;
  // Editors re-pick their extension (none while off) before the client goes.
  notifyChange();
  if (!next) {
    client?.disconnect();
    client = undefined;
    extensions.clear();
  }
};

/** "ts" or "tsx" for a Markdown file with JS/TS fences, else undefined. */
const markdownLanguage = (text: string) => {
  const fences = findRunnableFences(text);
  return fences.length ? fenceLanguage(fences) : undefined;
};

/** Re-picks the extension once the Markdown's fence language changes (e.g. its first fence). */
const fenceWatcher = (current: "ts" | "tsx" | undefined) =>
  EditorView.updateListener.of((update) => {
    if (
      !update.docChanged ||
      !mayChangeFences(update.startState.doc, update.state.doc, update.changes)
    )
      return;
    if (markdownLanguage(update.state.doc.toString()) === current) return;
    // Not during this update: the change reconfigures the view.
    queueMicrotask(notifyChange);
  });

/** Where the server thinks a Markdown file's fences live: a hidden file next to it. */
const fencesPath = (path: string, ext: string) => {
  const slash = path.lastIndexOf("/");
  return `${path.slice(0, slash + 1)}.${path.slice(slash + 1)}.panqe.${ext}`;
};

/**
 * The language server extension for a workspace file: JS/TS files, and
 * Markdown files' JS/TS fences. None for other files and kinds.
 */
export const languageServerFor = (
  path: string,
  kind: DocKind | undefined,
  text: () => string,
): Extension => {
  if (!enabled || (kind !== "local" && kind !== "cloud")) return [];
  const lang = languageForPath(path);
  if (lang === "markdown") {
    const ext = markdownLanguage(text());
    const key = `${path}\0${ext ?? ""}`;
    let extension = extensions.get(key);
    if (!extension) {
      if (ext) {
        const uri = fileUri(fencesPath(path, ext));
        extension = [
          maskedMarkdown.of(true),
          clientNow().plugin(uri, ext === "tsx" ? "typescriptreact" : "typescript"),
          fenceWatcher(ext),
        ];
      } else {
        extension = fenceWatcher(undefined);
      }
      extensions.set(key, extension);
    }
    return extension;
  }
  const languageId = LANGUAGE_IDS[lang];
  if (!languageId) return [];
  let extension = extensions.get(path);
  if (!extension) {
    extension = clientNow().plugin(fileUri(path), languageId);
    extensions.set(path, extension);
  }
  return extension;
};
