import { javascriptLanguage, typescriptLanguage } from "@codemirror/lang-javascript";
import {
  hoverTooltips,
  LSPClient,
  serverCompletionSource,
  signatureHelp,
  type Transport,
} from "@codemirror/lsp-client";
import { EditorState, type Extension } from "@codemirror/state";
import { languageForPath, type LanguageId } from "../shared/languages";
import type { DocKind } from "../shared/types";
import { onLspExit, onLspMessage, rpc } from "./rpc";

/**
 * The editor side of TypeScript's language server (src/bun/lsp.ts): hovers
 * with inferred types, completions, and signature help for .ts/.tsx/.js/.jsx
 * scratch and workspace files.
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

let client: LSPClient | undefined;
/** Per path, so a stored editor state keeps an identical extension until the client resets. */
const extensions = new Map<string, Extension>();
const resetListeners = new Set<() => void>();

const clientNow = () =>
  (client ??= new LSPClient({
    timeout: 5000,
    sanitizeHTML,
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
      EditorState.languageData.of(() => [{ autocomplete: serverCompletionSource }]),
    ],
  }).connect(transport));

onLspExit(() => {
  client?.disconnect();
  client = undefined;
  extensions.clear();
  for (const listener of resetListeners) listener();
});

/** Called after the server restarted: editors re-attach their files to the new client. */
export const onLanguageServerReset = (listener: () => void) => {
  resetListeners.add(listener);
  return () => void resetListeners.delete(listener);
};

/** The language server extension for a workspace file, or none for other files and kinds. */
export const languageServerFor = (path: string, kind?: DocKind): Extension => {
  if (kind !== "local" && kind !== "cloud") return [];
  const languageId = LANGUAGE_IDS[languageForPath(path)];
  if (!languageId) return [];
  let extension = extensions.get(path);
  if (!extension) {
    extension = clientNow().plugin(fileUri(path), languageId);
    extensions.set(path, extension);
  }
  return extension;
};
