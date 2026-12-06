import { describe, expect, test } from "bun:test";
import { findUrlAt, trimUrlCandidate } from "../src/shared/links";

describe("URL detection for Cmd+Click links", () => {
  test("extracts plain HTTP and HTTPS URLs with queries, fragments, and IPv6 hosts", () => {
    const line = "See https://example.com/docs/v1?a=1&b=hello%20world#top for details";
    const start = line.indexOf("https://");
    const end = start + "https://example.com/docs/v1?a=1&b=hello%20world#top".length;

    expect(findUrlAt(line, start)).toEqual({
      url: "https://example.com/docs/v1?a=1&b=hello%20world#top",
      from: start,
      to: end,
    });
    expect(findUrlAt(line, end - 1)?.url).toBe(
      "https://example.com/docs/v1?a=1&b=hello%20world#top",
    );
    expect(findUrlAt(line, start - 1)).toBeUndefined();
    expect(findUrlAt(line, end)).toBeUndefined();

    const ipv6 = "Local http://[::1]:8080/health check";
    expect(findUrlAt(ipv6, ipv6.indexOf("http://") + 4)?.url).toBe("http://[::1]:8080/health");
  });

  test("trims trailing sentence punctuation, unmatched brackets, and tight table pipes", () => {
    expect(trimUrlCandidate("https://example.com/path.")).toBe("https://example.com/path");
    expect(trimUrlCandidate("https://example.com/path),")).toBe("https://example.com/path");
    expect(trimUrlCandidate("https://example.com/path]!")).toBe("https://example.com/path");
    expect(trimUrlCandidate("https://example.com/path;:")).toBe("https://example.com/path");
    expect(trimUrlCandidate("https://example.com/path|")).toBe("https://example.com/path");
  });

  test("preserves balanced parentheses inside URLs while stripping outer Markdown parens", () => {
    const wiki = "https://en.wikipedia.org/wiki/Rust_(programming_language)";
    expect(trimUrlCandidate(wiki)).toBe(wiki);
    expect(trimUrlCandidate(`${wiki}).`)).toBe(wiki);

    const md = "Check [Rust](https://en.wikipedia.org/wiki/Rust_(programming_language)).";
    const urlStart = md.indexOf("https://");
    const hit = findUrlAt(md, urlStart + 10);
    expect(hit).toEqual({
      url: wiki,
      from: urlStart,
      to: urlStart + wiki.length,
    });
    // Clicking the closing Markdown `)` or `.` does not match.
    expect(findUrlAt(md, urlStart + wiki.length)).toBeUndefined();
    expect(findUrlAt(md, md.length - 1)).toBeUndefined();
  });

  test("strips wrapping Markdown emphasis, escaped quotes, curly quotes, and rejects invalid hosts", () => {
    const bold = "Visit **https://example.com/a** now";
    expect(findUrlAt(bold, bold.indexOf("https://") + 2)?.url).toBe("https://example.com/a");

    const italic = "Visit *https://example.com/b* now";
    expect(findUrlAt(italic, italic.indexOf("https://") + 2)?.url).toBe("https://example.com/b");

    const strike = "Old ~~https://example.com/c~~";
    expect(findUrlAt(strike, strike.indexOf("https://") + 2)?.url).toBe("https://example.com/c");

    const escaped = String.raw`\"https://example.com/json\"`;
    expect(findUrlAt(escaped, escaped.indexOf("https://") + 2)?.url).toBe(
      "https://example.com/json",
    );

    const curly = "See “https://example.com/quote”";
    expect(findUrlAt(curly, curly.indexOf("https://") + 2)?.url).toBe("https://example.com/quote");

    const table = "|https://example.com/cell|";
    expect(findUrlAt(table, 3)?.url).toBe("https://example.com/cell");

    const angle = "<http://a.test> and https://b.test/x";
    expect(findUrlAt(angle, 2)?.url).toBe("http://a.test");
    expect(findUrlAt(angle, angle.indexOf("https://") + 3)?.url).toBe("https://b.test/x");

    for (const invalid of [
      "http://",
      "https:///foo",
      "http://?a=1",
      "http://#foo",
      "http://:80",
      "https://[::1",
    ]) {
      expect(findUrlAt(invalid, 2)).toBeUndefined();
    }
  });
});
