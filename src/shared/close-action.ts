import type { DocKind, Workspace } from "./types";

export type CloseAction =
  | "close-overlay"
  | "close-output"
  | "close-preview"
  | "return-from-config"
  | "exit-todo"
  | "hide-window";

export const isConfigDocKind = (kind: DocKind): kind is Exclude<DocKind, Workspace> =>
  kind === "settings" || kind === "keybindings" || kind === "snips";

/** Determine what `file.close` (`Cmd+W` / custom binding) should do in the current UI state. */
export const resolveCloseAction = (state: {
  overlayOpen: boolean;
  outputOpen: boolean;
  previewVisible: boolean;
  kind: DocKind;
  inTodo: boolean;
}): CloseAction => {
  if (state.overlayOpen) return "close-overlay";
  if (state.outputOpen) return "close-output";
  if (state.previewVisible) return "close-preview";
  if (isConfigDocKind(state.kind)) return "return-from-config";
  if (state.inTodo) return "exit-todo";
  return "hide-window";
};
