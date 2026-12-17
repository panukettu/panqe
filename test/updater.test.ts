import { describe, expect, test } from "bun:test";
import { createAppUpdater, type RemoteUpdateMeta, type UpdaterDriver } from "../src/bun/updater";
import type { UpdateState } from "../src/shared/types";

const makeDriver = (overrides: Partial<UpdaterDriver> = {}) => {
  let info: RemoteUpdateMeta = {
    version: "0.3.3",
    hash: "newhash",
    updateAvailable: true,
    updateReady: false,
    error: "",
  };
  let applyCalls = 0;
  const history: { status: string }[] = [];
  let downloadCalls = 0;
  const driver: UpdaterDriver = {
    getLocalInfo: async () => ({
      version: "0.3.2",
      hash: "oldhash",
      channel: "stable",
      baseUrl: "https://github.com/panukettu/panqe/releases/latest/download",
    }),
    checkForUpdate: async () => info,
    downloadUpdate: async () => {
      downloadCalls++;
      info = { ...info, updateReady: true };
    },
    applyUpdate: async () => {
      applyCalls++;
      history.push({ status: "launching-new-version" });
    },
    getStatusHistory: () => history,
    updateInfo: () => info,
    ...overrides,
  };
  return {
    driver,
    setInfo: (next: RemoteUpdateMeta) => {
      info = next;
    },
    counts: () => ({ applyCalls, downloadCalls }),
  };
};

describe("createAppUpdater", () => {
  test("skips dev channel silently in background and reports clearly on manual check", async () => {
    const events: UpdateState[] = [];
    const { driver } = makeDriver({
      getLocalInfo: async () => ({
        version: "0.3.2",
        hash: "dev",
        channel: "dev",
        baseUrl: "https://example.com",
      }),
    });
    const updater = createAppUpdater(driver, {
      onState: (s) => events.push(s),
      prepareApply: async () => true,
      approveQuit: () => {},
      logError: () => {},
    });

    await updater.check({ manual: false });
    expect(events).toEqual([]);

    const res = await updater.check({ manual: true });
    expect(res.phase).toBe("up-to-date");
    expect(res.message).toContain("dev builds");
  });

  test("checks, downloads automatically, and reaches ready state", async () => {
    const events: UpdateState[] = [];
    const { driver, counts } = makeDriver();
    const updater = createAppUpdater(driver, {
      onState: (s) => events.push(s),
      prepareApply: async () => true,
      approveQuit: () => {},
      logError: () => {},
    });

    const res = await updater.check({ manual: true });
    expect(res).toMatchObject({ phase: "ready", currentVersion: "0.3.2", version: "0.3.3" });
    expect(events.map((e) => e.phase)).toEqual(["checking", "downloading", "ready"]);
    expect(counts().downloadCalls).toBe(1);
  });

  test("keeps background errors silent and surfaces manual errors", async () => {
    const events: UpdateState[] = [];
    const { driver } = makeDriver({
      checkForUpdate: async () => ({
        version: "",
        hash: "",
        updateAvailable: false,
        updateReady: false,
        error: "Failed to check for updates: HTTP 503",
      }),
    });
    const updater = createAppUpdater(driver, {
      onState: (s) => events.push(s),
      prepareApply: async () => true,
      approveQuit: () => {},
      logError: () => {},
    });

    const bg = await updater.check({ manual: false });
    expect(bg.phase).toBe("idle");

    const manual = await updater.check({ manual: true });
    expect(manual.phase).toBe("error");
    expect(manual.error).toContain("HTTP 503");
  });

  test("respects prepareApply cancellation and approves quit only when applying", async () => {
    const approvals: boolean[] = [];
    let allowClose = false;
    const { driver, counts } = makeDriver();
    const updater = createAppUpdater(driver, {
      onState: () => {},
      prepareApply: async () => allowClose,
      approveQuit: (v) => approvals.push(v),
      logError: () => {},
    });

    await updater.check({ manual: false });
    expect(updater.state().phase).toBe("ready");

    // User cancels unsaved-edits prompt: do not approve quit or apply.
    const cancelled = await updater.install();
    expect(cancelled).toEqual({ applied: false });
    expect(approvals).toEqual([]);
    expect(counts().applyCalls).toBe(0);

    // User saves/discards: approve quit synchronously before applyUpdate().
    allowClose = true;
    const applied = await updater.install();
    expect(applied).toEqual({ applied: true });
    expect(approvals).toEqual([true]);
    expect(counts().applyCalls).toBe(1);
  });

  test.each(["idle", "no-update"])(
    "revokes quit approval after a silent %s result",
    async (status) => {
      const approvals: boolean[] = [];
      const history = [{ status: "launching-new-version" }];
      const { driver } = makeDriver({
        getStatusHistory: () => history,
        applyUpdate: async () => {
          history.push({ status });
        },
      });
      const updater = createAppUpdater(driver, {
        onState: () => {},
        prepareApply: async () => true,
        approveQuit: (approved) => approvals.push(approved),
        logError: () => {},
      });
      await updater.check();
      expect(await updater.install()).toMatchObject({ applied: false, error: expect.any(String) });
      expect(approvals).toEqual([true, false]);
      expect(updater.state().phase).toBe("error");
      expect((await updater.check()).phase).toBe("ready");
    },
  );

  test("revokes quit approval and reports error if applyUpdate fails", async () => {
    const approvals: boolean[] = [];
    const { driver, setInfo } = makeDriver({
      applyUpdate: async () => {
        setInfo({
          version: "0.3.3",
          hash: "newhash",
          updateAvailable: true,
          updateReady: false,
          error: "helper failed",
        });
      },
    });
    const updater = createAppUpdater(driver, {
      onState: () => {},
      prepareApply: async () => true,
      approveQuit: (v) => approvals.push(v),
      logError: () => {},
    });

    await updater.check({ manual: false });
    const res = await updater.install();
    expect(res).toEqual({ applied: false, error: "helper failed" });
    expect(approvals).toEqual([true, false]);
    expect(updater.state().phase).toBe("error");
  });
});
