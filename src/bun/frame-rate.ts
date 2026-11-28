/**
 * WebKit renders WKWebView pages near 60 fps on faster displays: its
 * PreferPageRenderingUpdatesNear60FPSEnabled preference (on by default on
 * macOS) divides the rate down, so 120 Hz gives 60 and 100 Hz gives 50.
 * Chromium, and so VS Code, runs at the display's rate, which is why
 * the editor's smooth caret (an 80 ms CSS transition) looks choppier here.
 *
 * There is no public switch. The private WKPreferences feature API turns it
 * off (see https://github.com/wailsapp/wails/issues/6056). If a future
 * WebKit drops it, this reports "unsupported" and changes nothing.
 */
import type { Pointer } from "bun:ffi";
import { cls, isKindOf, ivar, onMainThread, responds, sel, send, text, withPool } from "./objc";

const FEATURE_KEY = "PreferPageRenderingUpdatesNear60FPSEnabled";

export type FrameRateResult = "applied" | "unsupported";

/** The _WKFeature object for the 60 fps preference, or null if WebKit has none. */
const findFeature = (): Pointer | null => {
  const preferencesClass = cls("WKPreferences");
  if (!responds(preferencesClass, "_features") || preferencesClass === null) return null;
  const features = send.id(preferencesClass, sel("_features"));
  if (features === null) return null;
  const count = Number(send.index(features, sel("count")));
  for (let i = 0; i < count; i++) {
    const feature = send.idWithIndex(features, sel("objectAtIndex:"), i);
    if (text(send.id(feature, sel("key"))) === FEATURE_KEY) return feature;
  }
  return null;
};

/** Set the preference on a WKPreferences object, on the main thread. */
export const setPreferNear60FPS = (preferences: Pointer, enabled: boolean): FrameRateResult =>
  withPool(() => {
    const feature = findFeature();
    if (feature === null || !responds(preferences, "_setEnabled:forFeature:")) {
      return "unsupported";
    }
    onMainThread(preferences, "_setEnabled:forFeature:", [{ bool: enabled }, { id: feature }]);
    return "applied";
  });

/** Whether the preference is on for a WKPreferences object. */
export const isPreferNear60FPS = (preferences: Pointer): boolean | undefined =>
  withPool(() => {
    const feature = findFeature();
    if (feature === null || !responds(preferences, "_isEnabledForFeature:")) return undefined;
    return send.boolWithId(preferences, sel("_isEnabledForFeature:"), feature);
  });

/**
 * The WKWebView behind Electrobun's BrowserView `ptr`, which (in Electrobun
 * 2.0.5) is its own WKWebViewImpl wrapper holding the view in `_webView`.
 */
const findWKWebView = (view: Pointer) => {
  if (isKindOf(view, "WKWebView")) return view;
  const inner = ivar(view, "_webView") ?? ivar(view, "_nsView");
  return isKindOf(inner, "WKWebView") ? inner : null;
};

/**
 * Let a WKWebView render at the display's full refresh rate (`full`), or
 * back near 60 fps. `view` is Electrobun's BrowserView `ptr`.
 */
export const setFullFrameRate = (view: Pointer, full: boolean): FrameRateResult =>
  withPool(() => {
    const webview = findWKWebView(view);
    if (webview === null) return "unsupported";
    // `configuration` is a copy, but it shares the page's live preferences object.
    const configuration = onMainThread(webview, "configuration", [], true);
    const preferences = configuration && onMainThread(configuration, "preferences", [], true);
    return preferences ? setPreferNear60FPS(preferences, !full) : "unsupported";
  });
