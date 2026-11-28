import { dlopen, FFIType } from "bun:ffi";
import { describe, expect, test } from "bun:test";
import { isPreferNear60FPS, setPreferNear60FPS } from "../src/bun/frame-rate";
import { cls, send, sel } from "../src/bun/objc";

// WKPreferences lives in WebKit, which the test process doesn't load by itself.
dlopen("/System/Library/Frameworks/WebKit.framework/WebKit", {
  WKBundleGetTypeID: { args: [], returns: FFIType.u64 },
});

const newPreferences = () => {
  const preferences = send.id(send.id(cls("WKPreferences"), sel("alloc")), sel("init"));
  if (preferences === null) throw new Error("could not create WKPreferences");
  return preferences;
};

describe.skipIf(process.platform !== "darwin")("WebKit's near-60fps preference", () => {
  test("exists in this WebKit and defaults to on", () => {
    expect(isPreferNear60FPS(newPreferences())).toBe(true);
  });
  test("can be turned off and back on", () => {
    const preferences = newPreferences();
    expect(setPreferNear60FPS(preferences, false)).toBe("applied");
    expect(isPreferNear60FPS(preferences)).toBe(false);
    expect(setPreferNear60FPS(preferences, true)).toBe("applied");
    expect(isPreferNear60FPS(preferences)).toBe(true);
  });
});
