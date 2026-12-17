import { expect, test } from "bun:test";
import { applySettingsText, DEFAULT_SETTINGS, parseSettings } from "../src/bun/store";
import { previewStyle } from "../src/mainview/preview-style";

const editor = {
  fontFamily: "Menlo",
  fontWeight: 450,
  fontSize: 16,
  lineHeight: 24,
  letterSpacing: 0.5,
};
const settings = (markdownPreview?: object) =>
  parseSettings(JSON.stringify({ editor, markdownPreview }), "/h");

test("preview inherits editor typography and keeps code in the editor font", () => {
  expect(previewStyle(settings())).toMatchObject({
    "--md-font-family": "Menlo",
    "--md-font-scale": "1",
    "--md-font-weight": "450",
    "--md-letter-spacing": "0.5px",
    "--md-line-height": "1.5",
    "--md-heading-family": "Menlo",
    "--md-code-family": "Menlo",
  });
  const prose = previewStyle(settings({ fontFamily: "Georgia, serif", fontSize: 20 }));
  expect(prose["--md-heading-family"]).toBe("Georgia, serif");
  expect(prose["--md-code-family"]).toBe("Menlo");
  expect(prose["--md-line-height"]).toBe("1.5");
  expect(prose["--md-font-scale"]).toBe("1.25");
});

test("preview overrides merge independently and can be removed without changing source typography", () => {
  const custom = settings({
    fontFamily: "Georgia",
    fontSize: 20,
    fontWeight: 500,
    letterSpacing: 0,
    lineHeight: 32,
    headingFontFamily: "system-ui",
    headingFontWeight: 600,
    headingScale: 1.2,
    headingLineHeight: 1.3,
    codeFontFamily: "Monaco",
    padding: { horizontal: 0 },
  });
  expect(previewStyle(custom)).toEqual({
    "--md-font-family": "Georgia",
    "--md-font-scale": "1.25",
    "--md-font-weight": "500",
    "--md-letter-spacing": "0px",
    "--md-line-height": "1.6",
    "--md-heading-family": "system-ui",
    "--md-heading-weight": "600",
    "--md-heading-scale": "1.2",
    "--md-heading-line-height": "1.3",
    "--md-code-family": "Monaco",
    "--md-padding": "14px 0px 36px",
  });
  expect(custom.editor).toEqual(settings().editor);
  const reset = applySettingsText(JSON.stringify({ editor }), custom, "/h");
  expect(previewStyle(reset.settings)).toEqual(previewStyle(settings()));
});

test("invalid preview settings report the offending key and retain previous settings", () => {
  for (const [key, value] of Object.entries({
    fontFamily: "  ",
    headingFontFamily: "x; color:red",
    codeFontFamily: "x{}",
    fontSize: 0,
    lineHeight: 1.5,
    fontWeight: 1.5,
    headingFontWeight: 1001,
    headingScale: 0,
    headingLineHeight: -1,
    letterSpacing: "2px",
    padding: { horizontal: -1 },
    color: "red",
  })) {
    const result = applySettingsText(
      JSON.stringify({ markdownPreview: { [key]: value } }),
      DEFAULT_SETTINGS,
      "/h",
    );
    expect(result.error).toContain("markdownPreview." + key);
    expect(result.settings).toBe(DEFAULT_SETTINGS);
  }
});
