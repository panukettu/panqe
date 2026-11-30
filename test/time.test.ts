import { describe, expect, test } from "bun:test";
import { formatTimeAgo } from "../src/shared/time";

describe("formatTimeAgo", () => {
  const base = Date.parse("2026-11-30T12:00:00.000Z");

  test("formats recent saves as just now or seconds", () => {
    expect(formatTimeAgo(base, base)).toBe("just now");
    expect(formatTimeAgo(base - 9_000, base)).toBe("just now");
    expect(formatTimeAgo(base + 5_000, base)).toBe("just now");
    expect(formatTimeAgo(base - 10_000, base)).toBe("10s ago");
    expect(formatTimeAgo(base - 59_000, base)).toBe("59s ago");
  });

  test("formats minutes, hours, and days cleanly", () => {
    expect(formatTimeAgo(base - 60_000, base)).toBe("1m ago");
    expect(formatTimeAgo(base - 5 * 60_000, base)).toBe("5m ago");
    expect(formatTimeAgo(base - 59 * 60_000, base)).toBe("59m ago");
    expect(formatTimeAgo(base - 60 * 60_000, base)).toBe("1h ago");
    expect(formatTimeAgo(base - 23 * 60 * 60_000, base)).toBe("23h ago");
    expect(formatTimeAgo(base - 24 * 60 * 60_000, base)).toBe("1d ago");
    expect(formatTimeAgo(base - 3 * 24 * 60 * 60_000, base)).toBe("3d ago");
  });
});
