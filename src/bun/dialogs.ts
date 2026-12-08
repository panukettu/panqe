import { Utils } from "electrobun/main";
import { fileName } from "../shared/cloud";
import type { CloseChoice, HideChoice } from "../shared/types";

/** Native dialogs are kept at this boundary so app tests can supply deterministic choices. */
export const dialogs = {
  confirmClose: async (paths: string[]): Promise<CloseChoice> => {
    const { response } = await Utils.showMessageBox({
      type: "warning",
      title: "unsaved changes",
      message: "save changes before quitting?",
      detail: paths.map(fileName).join("\n"),
      buttons: ["save", "discard", "cancel"],
      defaultId: 0,
      cancelId: 2,
    });
    return response === 0 ? "save" : response === 1 ? "discard" : "cancel";
  },
  confirmHide: async (paths: string[]): Promise<HideChoice> => {
    const { response } = await Utils.showMessageBox({
      type: "warning",
      title: "unsaved changes",
      message: "save changes before hiding?",
      detail: paths.map(fileName).join("\n"),
      buttons: ["save", "hide without saving", "cancel"],
      defaultId: 0,
      cancelId: 2,
    });
    return response === 0 ? "save" : response === 1 ? "hide" : "cancel";
  },
  confirmDelete: async (label: string, detail?: string): Promise<boolean> => {
    const { response } = await Utils.showMessageBox({
      type: "warning",
      title: `delete ${label}?`,
      message: `delete ${label}?`,
      ...(detail && { detail }),
      buttons: ["delete", "cancel"],
      defaultId: 1,
      cancelId: 1,
    });
    return response === 0;
  },
};
