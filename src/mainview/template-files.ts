import { templateListText } from "../shared/task-templates";
import type { createSaver } from "./saver";

type Saver = ReturnType<typeof createSaver>;

/** A template operation never authorizes overwriting a cloud conflict. */
export async function saveTemplateSources(saver: Saver, folder: string) {
  for (const path of saver.dirtyPaths()) {
    if (path.startsWith(`${folder}/`) && !(await saver.savePath(path, false))) return false;
  }
  return true;
}

/** Choose the writer after copying, when the list may have been opened, edited or closed. */
export async function addTemplateCheckbox(
  saver: Saver,
  path: string,
  list: string,
  task: string,
  replaceShown: (content: string) => void,
  editClosed: () => Promise<void>,
) {
  const change = (text: string) => templateListText(text, list, task);
  if (saver.editOpen(path, change, replaceShown)) return saver.savePath(path, false);
  await editClosed();
  return true;
}
