import type { ThemeId } from "../../shared/types";
import type { VSCodeTheme } from "./codemirror";

/** Fetch a single theme JSON from the app bundle on demand (`views://mainview/themes/<id>.json`). */
export const loadThemeJson = async (id: ThemeId): Promise<VSCodeTheme> => {
  const response = await fetch(`themes/${id}.json`);
  if (!response.ok) throw new Error(`Failed to load theme "${id}" (${response.status})`);
  return (await response.json()) as VSCodeTheme;
};
