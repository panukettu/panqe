import type { CloudChange } from "../shared/types";
import type { TableInput } from "./document-tools";
import type { ScratchEditor } from "./editor";
import type { createSaver } from "./saver";

/** Apply a change to the shown document. Only the reload button discards edits. */
export function applyCloudChange(
  { path, content }: CloudChange,
  mode: "auto" | "reload",
  saver: ReturnType<typeof createSaver>,
  editor: Pick<ScratchEditor, "replace" | "source">,
  table: TableInput | null,
) {
  // Identical source text won't trigger the table's usual reset on replacement.
  if (mode === "reload") table?.discard();
  else if ((table && !table.commit()) || saver.isDirty(path)) return false;
  saver.show(path, content);
  editor.replace(content);
  saver.track(path, editor.source());
  return true;
}
