import type { Settings } from "../shared/types";

/** Sizes are relative to the editor's unzoomed size so both panes follow zoom together. */
export function previewStyle({ editor, markdownPreview: preview }: Settings) {
  const size = preview.fontSize ?? editor.fontSize;
  const { top, horizontal, bottom } = preview.padding;
  return {
    "--md-font-family": preview.fontFamily ?? editor.fontFamily,
    "--md-font-scale": String(size / editor.fontSize),
    "--md-font-weight": String(preview.fontWeight ?? editor.fontWeight),
    "--md-letter-spacing": `${preview.letterSpacing ?? editor.letterSpacing}px`,
    "--md-line-height": String(
      preview.lineHeight !== undefined
        ? preview.lineHeight / size
        : editor.lineHeight / editor.fontSize,
    ),
    "--md-heading-family": preview.headingFontFamily ?? preview.fontFamily ?? editor.fontFamily,
    "--md-heading-weight": String(preview.headingFontWeight),
    "--md-heading-scale": String(preview.headingScale),
    "--md-heading-line-height": String(preview.headingLineHeight),
    "--md-code-family": preview.codeFontFamily ?? editor.fontFamily,
    "--md-padding": `${top}px ${horizontal}px ${bottom}px`,
  };
}
