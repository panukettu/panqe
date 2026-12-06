import { Electroview } from "electrobun/view";
import type {
  AppRPC,
  CloudChange,
  CloudState,
  KeybindingsState,
  MenuAction,
  RunExit,
  RunOutput,
  SettingsState,
  SnipsState,
  UpdateState,
} from "../shared/types";

/** A set of listeners; `on` returns the matching unsubscribe. */
const channel = <T>() => {
  const listeners = new Set<(value: T) => void>();
  return {
    emit: (value: T) => listeners.forEach((listener) => listener(value)),
    on: (listener: (value: T) => void) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
  };
};

const toggleSettings = channel<void>();
const menuAction = channel<MenuAction>();
const settings = channel<SettingsState>();
const keybindings = channel<KeybindingsState>();
const snips = channel<SnipsState>();
const cloud = channel<CloudState>();
const cloudChanged = channel<CloudChange>();
const runOutput = channel<RunOutput>();
const runExit = channel<RunExit>();
const update = channel<UpdateState>();

/** The main process asks to switch to or from settings.json (app menu "Settings…"). */
export const onToggleSettings = toggleSettings.on;
/** App menu actions dispatched from the main process. */
export const onMenuAction = menuAction.on;
/** settings.json was saved: the settings now in effect, and the error if it was broken. */
export const onSettings = settings.on;
/** keybindings.json was saved: the keybindings now in effect, and the error if it was broken. */
export const onKeybindings = keybindings.on;
/** snips.json was loaded or updated across gdrive, r2, and local layers. */
export const onSnips = snips.on;
/** The cloud button's state changed (settings, sign-in, a lost sign-in). */
export const onCloud = cloud.on;
/** The open cloud file changed in the cloud. */
export const onCloudChanged = cloudChanged.on;
/** A chunk of the current run's output, and how it ended. */
export const onRunOutput = runOutput.on;
export const onRunExit = runExit.on;
/** App auto-update status changed. */
export const onUpdate = update.on;

let prepareClose: (() => Promise<boolean>) | undefined;
export const onPrepareClose = (handler: () => Promise<boolean>) => {
  prepareClose = handler;
  return () => {
    if (prepareClose === handler) prepareClose = undefined;
  };
};

export const rpc = Electroview.defineRPC<AppRPC>({
  maxRequestTime: 10_000,
  handlers: {
    requests: {
      prepareClose: async () => {
        if (!prepareClose) throw new Error("The editor is not ready to close.");
        return prepareClose();
      },
    },
    messages: {
      toggleSettings: () => toggleSettings.emit(),
      menuAction: ({ action }) => menuAction.emit(action),
      settings: (state) => settings.emit(state),
      keybindings: (state) => keybindings.emit(state),
      snips: (state) => snips.emit(state),
      cloud: (state) => cloud.emit(state),
      cloudChanged: (change) => cloudChanged.emit(change),
      runOutput: (chunk) => runOutput.emit(chunk),
      runExit: (exit) => runExit.emit(exit),
      update: (state) => update.emit(state),
    },
  },
});
new Electroview({ rpc });

export const errorMessage = (error: unknown) =>
  error instanceof Error ? error.message : String(error);

// Webview console output isn't visible in the terminal; forward errors to the main process.
window.addEventListener("error", (event) =>
  rpc.send.log({ level: "error", message: `${event.message} (${event.filename}:${event.lineno})` }),
);
window.addEventListener("unhandledrejection", (event) =>
  rpc.send.log({ level: "error", message: errorMessage(event.reason) }),
);
