import { useLayoutEffect, useRef } from "react";
import type { ScratchEditor } from "./editor";
import type { PreviewActions } from "./markdown-live-preview";

type MarkdownPreviewProps = {
  filename: string;
  editor: ScratchEditor;
  isMdx: boolean;
  full: boolean;
  closeShortcut?: string;
  runAllShortcut?: string;
  onRunAll: () => void;
  onToggleFull: () => void;
  onClose: () => void;
  actions: PreviewActions;
};

export function MarkdownPreview({
  filename,
  editor,
  isMdx,
  full,
  closeShortcut,
  runAllShortcut,
  onRunAll,
  onToggleFull,
  onClose,
  actions,
}: MarkdownPreviewProps) {
  const body = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (body.current) return editor.mountPreview(body.current, full, isMdx, actions);
  }, [editor, full, isMdx, actions]);

  return (
    <aside
      className={full ? "preview preview-full" : "preview"}
      aria-label={`Markdown preview of ${filename}`}
      onKeyDown={(e) => {
        // The editor already used this Escape (closing search, completions, …).
        if (e.key === "Escape" && !e.defaultPrevented) {
          e.preventDefault();
          e.stopPropagation();
          onClose();
        }
      }}
    >
      <header className="preview-header">
        <span className="preview-title">
          preview · {filename}
          {isMdx && <span className="preview-badge">mdx</span>}
        </span>
        <button
          type="button"
          className="output-button"
          title={`run all code blocks${runAllShortcut ? ` (${runAllShortcut})` : ""}`}
          onClick={onRunAll}
        >
          ▶ run all
        </button>
        <button
          type="button"
          className="output-button"
          title={full ? "switch to split editor + preview" : "expand preview to full width"}
          onClick={onToggleFull}
        >
          {full ? "split" : "full"}
        </button>
        <button
          type="button"
          className="output-button"
          aria-label="close preview"
          title={closeShortcut ? `close preview (${closeShortcut})` : "close preview"}
          onClick={onClose}
        >
          ×
        </button>
      </header>
      <div className="preview-body" ref={body} />
    </aside>
  );
}
