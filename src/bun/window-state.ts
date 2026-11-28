import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

export type WindowFrame = { x?: number; y?: number; width: number; height: number };

export const DEFAULT_WINDOW_FRAME: { width: number; height: number } = {
  width: 680,
  height: 520,
};

const MIN_WIDTH = 280;
const MIN_HEIGHT = 180;

const finite = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value);

/** Validate a stored frame; returns undefined when unreadable or unusable. */
export const parseWindowFrame = (raw: string): WindowFrame | undefined => {
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (!parsed || typeof parsed !== "object") return undefined;
    const width = parsed["width"];
    const height = parsed["height"];
    if (!finite(width) || !finite(height) || width < MIN_WIDTH || height < MIN_HEIGHT) {
      return undefined;
    }
    const x = parsed["x"];
    const y = parsed["y"];
    return {
      width: Math.round(width),
      height: Math.round(height),
      ...(finite(x) && finite(y) ? { x: Math.round(x), y: Math.round(y) } : {}),
    };
  } catch {
    return undefined;
  }
};

/** Load the last saved window frame, falling back to DEFAULT_WINDOW_FRAME. */
export const loadWindowFrame = (file: string): WindowFrame => {
  try {
    return parseWindowFrame(readFileSync(file, "utf8")) ?? { ...DEFAULT_WINDOW_FRAME };
  } catch {
    return { ...DEFAULT_WINDOW_FRAME };
  }
};

/** Persist the current window frame when valid; failures are ignored. */
export const saveWindowFrame = (file: string, frame: WindowFrame): void => {
  if (!finite(frame.width) || !finite(frame.height)) return;
  if (frame.width < MIN_WIDTH || frame.height < MIN_HEIGHT) return;
  const payload: WindowFrame = {
    width: Math.round(frame.width),
    height: Math.round(frame.height),
    ...(finite(frame.x) && finite(frame.y)
      ? { x: Math.round(frame.x), y: Math.round(frame.y) }
      : {}),
  };
  try {
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, `${JSON.stringify(payload)}\n`);
  } catch {
    // Non-critical preference file: ignore disk errors.
  }
};
