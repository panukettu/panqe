import { Utils } from "electrobun/main";
import { fileName } from "../shared/cloud";
import type { CloseChoice, HideChoice } from "../shared/types";

/** Native dialogs are kept at this boundary so app tests can supply deterministic choices. */
export const dialogs = {
  confirmClose: async (paths: string[]): Promise<CloseChoice> => {
    const { response } = await Utils.showMessageBox({
      type: "warning",
      title: "Unsaved changes",
      message: "Save changes before quitting?",
      detail: paths.map(fileName).join("\n"),
      buttons: ["Save", "Discard", "Cancel"],
      defaultId: 0,
      cancelId: 2,
    });
    return response === 0 ? "save" : response === 1 ? "discard" : "cancel";
  },
  confirmHide: async (paths: string[]): Promise<HideChoice> => {
    const { response } = await Utils.showMessageBox({
      type: "warning",
      title: "Unsaved changes",
      message: "Save changes before hiding?",
      detail: paths.map(fileName).join("\n"),
      buttons: ["Save", "Hide Without Saving", "Cancel"],
      defaultId: 0,
      cancelId: 2,
    });
    return response === 0 ? "save" : response === 1 ? "hide" : "cancel";
  },
  confirmDelete: async (label: string, detail?: string): Promise<boolean> => {
    const { response } = await Utils.showMessageBox({
      type: "warning",
      title: `Delete ${label}?`,
      message: `Delete ${label}?`,
      ...(detail && { detail }),
      buttons: ["Delete", "Cancel"],
      defaultId: 1,
      cancelId: 1,
    });
    return response === 0;
  },
};
