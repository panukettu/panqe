/**
 * WebKit paints content in tiles and keeps the ones scrolled past. Hiding the window
 * soon after fast scrolling leaves over 1 GiB of them until quit: macOS can reclaim
 * them, so they aren't in the footprint, but free memory jumps when panqe quits.
 * Making the scrollers invisible for a moment drops them (benchmark/footprint.md).
 */
const SCROLLERS = ".cm-editor, .output pre, .http-response pre";
const PULSE_MS = 500;

export const releaseTilesWhenHidden = () => {
  let restore: (() => void) | undefined;
  const onVisibility = () => {
    restore?.();
    if (!document.hidden) return;
    const elements = [...document.querySelectorAll<HTMLElement>(SCROLLERS)];
    // An invisible element loses keyboard focus.
    const focused = document.activeElement;
    const inside = elements.some((element) => element.contains(focused));
    for (const element of elements) element.style.visibility = "hidden";
    const timer = setTimeout(() => restore?.(), PULSE_MS);
    restore = () => {
      restore = undefined;
      clearTimeout(timer);
      for (const element of elements) element.style.removeProperty("visibility");
      const { activeElement } = document;
      const lost = !activeElement || activeElement === document.body;
      if (inside && lost && focused instanceof HTMLElement && focused.isConnected)
        focused.focus({ preventScroll: true });
    };
  };
  document.addEventListener("visibilitychange", onVisibility);
  return () => {
    document.removeEventListener("visibilitychange", onVisibility);
    restore?.();
  };
};
