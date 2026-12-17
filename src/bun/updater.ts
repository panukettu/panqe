import type { UpdateState } from "../shared/types";

export type LocalUpdateMeta = {
  version: string;
  hash: string;
  channel: string;
  baseUrl: string;
};

export type RemoteUpdateMeta = {
  version: string;
  hash: string;
  updateAvailable: boolean;
  updateReady: boolean;
  error: string;
};

/** Subset of Electrobun's `Updater` used by panqe; injectable for tests. */
export type UpdaterDriver = {
  getLocalInfo: () => Promise<LocalUpdateMeta>;
  checkForUpdate: () => Promise<RemoteUpdateMeta>;
  downloadUpdate: () => Promise<void>;
  applyUpdate: () => Promise<void>;
  getStatusHistory: () => readonly { status: string }[];
  updateInfo: () => RemoteUpdateMeta;
};

export type AppUpdaterHooks = {
  onState: (state: UpdateState) => void;
  /** Prepare for exit (save/prompt unsaved edits, stop runner, save window frame). Return false to cancel. */
  prepareApply: () => Promise<boolean>;
  /** Synchronously approve or revoke `before-quit` for `Updater.applyUpdate()`. */
  approveQuit: (approved: boolean) => void;
  /** Optional startup delay in ms (default 5s). */
  startupDelayMs?: number;
  /** Optional periodic check interval in ms (default 6h). */
  intervalMs?: number;
  logError?: (message: string) => void;
};

const DEFAULT_STARTUP_DELAY_MS = 5_000;
const DEFAULT_INTERVAL_MS = 6 * 60 * 60 * 1000;

const errorMessage = (error: unknown) => (error instanceof Error ? error.message : String(error));

/**
 * Background and on-demand auto-updater built on Electrobun's `Updater`.
 *
 * Background checks stay silent on network errors and dev builds. When an update
 * is found, it downloads automatically and emits `phase: "ready"` so the UI can
 * offer a non-intrusive restart button; `install()` always runs `prepareApply()`
 * first so unsaved edits are never lost.
 */
export const createAppUpdater = (driver: UpdaterDriver, hooks: AppUpdaterHooks) => {
  const startupDelayMs = hooks.startupDelayMs ?? DEFAULT_STARTUP_DELAY_MS;
  const intervalMs = hooks.intervalMs ?? DEFAULT_INTERVAL_MS;
  const logError = hooks.logError ?? ((msg: string) => console.error(`updater: ${msg}`));

  let state: UpdateState = { phase: "idle", currentVersion: "" };
  let autoEnabled = false;
  let startupTimer: ReturnType<typeof setTimeout> | undefined;
  let periodicTimer: ReturnType<typeof setInterval> | undefined;
  let checkInFlight: Promise<UpdateState> | undefined;
  let installing = false;

  const emit = (next: UpdateState) => {
    state = next;
    hooks.onState(state);
    return state;
  };

  const clearTimers = () => {
    if (startupTimer) {
      clearTimeout(startupTimer);
      startupTimer = undefined;
    }
    if (periodicTimer) {
      clearInterval(periodicTimer);
      periodicTimer = undefined;
    }
  };

  const runCheck = async (manual: boolean): Promise<UpdateState> => {
    if (state.phase === "ready" || state.phase === "applying") {
      return manual ? emit({ ...state, manual: true }) : state;
    }

    let local: LocalUpdateMeta;
    try {
      local = await driver.getLocalInfo();
    } catch (error) {
      const msg = errorMessage(error);
      logError(msg);
      return manual
        ? emit({ phase: "error", currentVersion: state.currentVersion, error: msg, manual: true })
        : state;
    }

    const currentVersion = local.version;
    if (local.channel === "dev" || !local.baseUrl) {
      if (!manual) return state;
      const reason =
        local.channel === "dev"
          ? "Auto-update is disabled in dev builds."
          : "Auto-update is not configured for this build.";
      return emit({
        phase: "up-to-date",
        currentVersion,
        message: reason,
        manual: true,
      });
    }

    if (manual) {
      emit({
        phase: "checking",
        currentVersion,
        message: "Checking for updates…",
        manual: true,
      });
    }

    let info: RemoteUpdateMeta;
    try {
      info = await driver.checkForUpdate();
    } catch (error) {
      const msg = errorMessage(error);
      logError(msg);
      return manual
        ? emit({ phase: "error", currentVersion, error: msg, manual: true })
        : emit({ phase: "idle", currentVersion });
    }

    if (info.error) {
      logError(info.error);
      return manual
        ? emit({ phase: "error", currentVersion, error: info.error, manual: true })
        : emit({ phase: "idle", currentVersion });
    }

    if (!info.updateAvailable) {
      return manual
        ? emit({
            phase: "up-to-date",
            currentVersion,
            message: currentVersion
              ? `panqe v${currentVersion} is up to date.`
              : "panqe is up to date.",
            manual: true,
          })
        : emit({ phase: "idle", currentVersion });
    }

    const targetVersion = info.version || undefined;
    if (info.updateReady) {
      return emit({
        phase: "ready",
        currentVersion,
        ...(targetVersion && { version: targetVersion }),
        manual,
      });
    }

    emit({
      phase: "downloading",
      currentVersion,
      ...(targetVersion && { version: targetVersion }),
      message: targetVersion ? `Downloading update v${targetVersion}…` : "Downloading update…",
      manual,
    });

    try {
      await driver.downloadUpdate();
    } catch (error) {
      const msg = errorMessage(error);
      logError(msg);
      return manual
        ? emit({ phase: "error", currentVersion, error: msg, manual: true })
        : emit({ phase: "idle", currentVersion });
    }

    const after = driver.updateInfo();
    if (after.error || !after.updateReady) {
      const msg = after.error || "Update download did not complete.";
      logError(msg);
      return manual
        ? emit({ phase: "error", currentVersion, error: msg, manual: true })
        : emit({ phase: "idle", currentVersion });
    }

    return emit({
      phase: "ready",
      currentVersion,
      ...(after.version || targetVersion ? { version: after.version || targetVersion } : {}),
      manual,
    });
  };

  const check = ({ manual = false }: { manual?: boolean } = {}): Promise<UpdateState> => {
    if (checkInFlight) return checkInFlight;
    const task = runCheck(manual).finally(() => {
      if (checkInFlight === task) checkInFlight = undefined;
    });
    checkInFlight = task;
    return task;
  };

  const install = async (): Promise<{ applied: boolean; error?: string }> => {
    if (installing) return { applied: false };
    if (state.phase !== "ready") {
      return { applied: false, error: "No downloaded update is ready to install." };
    }
    installing = true;
    try {
      const allowed = await hooks.prepareApply();
      if (!allowed) return { applied: false };

      hooks.approveQuit(true);
      emit({
        phase: "applying",
        currentVersion: state.currentVersion,
        ...(state.version && { version: state.version }),
        message: "Restarting to install update…",
      });

      // Electrobun also resolves applyUpdate on a veto or a no-op. Only a
      // fresh launcher handoff should leave the close guard approved.
      const start = driver.getStatusHistory().length;
      await driver.applyUpdate();
      const { error } = driver.updateInfo();
      if (error) throw new Error(error);
      const events = driver.getStatusHistory().slice(start);
      if (!events.some((event) => event.status === "launching-new-version")) {
        throw new Error("The update did not start. Check for updates and try again.");
      }
      return { applied: true };
    } catch (error) {
      hooks.approveQuit(false);
      const msg = errorMessage(error);
      logError(msg);
      emit({
        phase: "error",
        currentVersion: state.currentVersion,
        ...(state.version && { version: state.version }),
        error: msg,
        manual: true,
      });
      return { applied: false, error: msg };
    } finally {
      installing = false;
    }
  };

  const setAutoUpdate = (enabled: boolean) => {
    if (enabled === autoEnabled) return;
    autoEnabled = enabled;
    clearTimers();
    if (!enabled) return;
    startupTimer = setTimeout(() => {
      startupTimer = undefined;
      void check({ manual: false });
    }, startupDelayMs);
    startupTimer.unref();
    periodicTimer = setInterval(() => {
      void check({ manual: false });
    }, intervalMs);
    periodicTimer.unref();
  };

  return {
    state: () => state,
    check,
    install,
    setAutoUpdate,
    stop: () => {
      autoEnabled = false;
      clearTimers();
    },
  };
};
