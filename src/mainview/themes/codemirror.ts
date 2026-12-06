/**
 * The overload VS Code themes for CodeMirror: editor chrome from `colors`, and
 * syntax colours from `tokenColors`, resolved the way VS Code resolves
 * TextMate scopes. Lezer tags aren't TextMate scopes, so each tag gets the
 * scope path VS Code's own grammars give that kind of token (SCOPES below),
 * and the theme rule that would win there is the tag's style.
 */
import { HighlightStyle, type Language, type TagStyle } from "@codemirror/language";
import { EditorView } from "@codemirror/view";
import type { Extension } from "@codemirror/state";
import { tags as t, type Tag } from "@lezer/highlight";

export type VSCodeTheme = {
  type?: string;
  colors?: Record<string, string>;
  tokenColors?: {
    scope?: string | string[];
    settings: { foreground?: string; background?: string; fontStyle?: string };
  }[];
};

/** The style a scope path gets: one property at a time from the best rule that sets it. */
type Resolved = { color?: string; background?: string; fontStyle?: string };

/** Specificity of `selector` ("a.b c.d") against `path` (outermost first), or -1. */
const match = (selector: string, path: readonly string[]): number => {
  const parts = selector.trim().split(/\s+/);
  const scopeMatches = (part: string, scope: string) =>
    scope === part || scope.startsWith(`${part}.`);
  const last = parts.at(-1);
  const inner = path.at(-1);
  if (!last || !inner || !scopeMatches(last, inner)) return -1;
  // Ancestors in order, anywhere above the innermost scope.
  let at = path.length - 2;
  for (let i = parts.length - 2; i >= 0; i--) {
    while (at >= 0 && !scopeMatches(parts[i]!, path[at]!)) at--;
    if (at < 0) return -1;
    at--;
  }
  // VS Code ranks by the innermost part's depth first, then by how many ancestors matched.
  return last.split(".").length * 100 + parts.length;
};

/**
 * The style of a token whose scopes are `path` (outermost first). As in
 * vscode-textmate, each scope is resolved in turn, and a property no rule
 * sets at that scope keeps the value of the scope around it.
 */
export const resolveScope = (theme: VSCodeTheme, path: readonly string[]): Resolved =>
  path.reduce<Resolved>((outer, _, i) => {
    const own = resolveInnermost(theme, path.slice(0, i + 1));
    return {
      color: own.color ?? outer.color,
      background: own.background ?? outer.background,
      fontStyle: own.fontStyle ?? outer.fontStyle,
    };
  }, {});

/** The style rules matching `path`'s innermost scope give it, property by property. */
const resolveInnermost = (theme: VSCodeTheme, path: readonly string[]): Resolved => {
  const best: Record<keyof Resolved, { score: number; value: string } | undefined> = {
    color: undefined,
    background: undefined,
    fontStyle: undefined,
  };
  for (const { scope, settings } of theme.tokenColors ?? []) {
    if (!scope) continue;
    const selectors = (Array.isArray(scope) ? scope : [scope]).flatMap((s) => s.split(","));
    // Exclusions ("a - b") aren't modelled: such rules are skipped.
    const score = Math.max(...selectors.map((s) => (s.includes(" - ") ? -1 : match(s, path))));
    if (score < 0) continue;
    const values: Resolved = {
      color: settings.foreground,
      background: settings.background,
      fontStyle: settings.fontStyle,
    };
    for (const key of Object.keys(best) as (keyof Resolved)[]) {
      const value = values[key];
      // Later rules win ties, as in VS Code.
      if (value !== undefined && score >= (best[key]?.score ?? -1)) best[key] = { score, value };
    }
  }
  return {
    color: best.color?.value,
    background: best.background?.value,
    fontStyle: best.fontStyle?.value,
  };
};

const ts = (...scopes: string[]) => ["source.ts", ...scopes];
const md = (...scopes: string[]) => ["text.html.markdown", ...scopes];

/** Markdown list bullets: a tag of their own, so they can differ from the item text. */
export const listMark = t.special(t.processingInstruction);

/** Each tag and the scope path VS Code's grammars give such a token. */
export const SCOPES: [Tag | Tag[], string[]][] = [
  [[t.comment, t.lineComment], ts("comment.line.double-slash.ts")],
  [t.blockComment, ts("comment.block.ts")],
  [t.docComment, ts("comment.block.documentation.ts")],
  [t.keyword, ts("keyword.control.ts")],
  [t.controlKeyword, ts("keyword.control.flow.ts")],
  [t.operatorKeyword, ts("keyword.operator.expression.typeof.ts")],
  [t.definitionKeyword, ts("storage.type.ts")],
  [t.moduleKeyword, ts("keyword.control.import.ts")],
  [t.modifier, ts("storage.modifier.ts")],
  [t.self, ts("variable.language.this.ts")],
  [t.atom, ts("variable.language.super.ts")],
  [t.bool, ts("constant.language.boolean.true.ts")],
  [t.null, ts("constant.language.null.ts")],
  [t.number, ts("constant.numeric.decimal.ts")],
  [t.string, ts("string.quoted.double.ts")],
  [t.special(t.string), ts("string.template.ts")],
  [t.regexp, ts("string.regexp.ts")],
  [t.escape, ts("string.quoted.double.ts", "constant.character.escape.ts")],
  [t.variableName, ts("variable.other.readwrite.ts")],
  [t.definition(t.variableName), ts("meta.definition.variable.ts", "variable.other.constant.ts")],
  [t.function(t.variableName), ts("meta.function-call.ts", "entity.name.function.ts")],
  [
    t.function(t.definition(t.variableName)),
    ts("meta.function.ts", "meta.definition.function.ts", "entity.name.function.ts"),
  ],
  [t.standard(t.variableName), ts("support.variable.ts")],
  [t.propertyName, ts("variable.other.property.ts")],
  [t.special(t.propertyName), ts("variable.other.property.ts")],
  [t.function(t.propertyName), ts("meta.function-call.ts", "entity.name.function.ts")],
  [t.definition(t.propertyName), ts("meta.object-literal.key.ts")],
  [t.labelName, ts("entity.name.label.ts")],
  [t.className, ts("new.expr.ts", "entity.name.type.ts")],
  [t.definition(t.className), ts("meta.class.ts", "entity.name.type.class.ts")],
  [t.typeName, ts("meta.type.annotation.ts", "entity.name.type.ts")],
  [t.definition(t.typeName), ts("meta.type.declaration.ts", "entity.name.type.alias.ts")],
  [t.namespace, ts("entity.name.type.module.ts")],
  [t.operator, ts("keyword.operator.ts")],
  [t.arithmeticOperator, ts("keyword.operator.arithmetic.ts")],
  [t.logicOperator, ts("keyword.operator.logical.ts")],
  [t.bitwiseOperator, ts("keyword.operator.bitwise.ts")],
  [t.compareOperator, ts("keyword.operator.comparison.ts")],
  [t.definitionOperator, ts("keyword.operator.assignment.ts")],
  [t.updateOperator, ts("keyword.operator.increment.ts")],
  [t.derefOperator, ts("punctuation.accessor.ts")],
  [t.function(t.punctuation), ts("meta.arrow.ts", "storage.type.function.arrow.ts")],
  [t.separator, ts("punctuation.separator.comma.ts")],
  [t.paren, ts("meta.brace.round.ts")],
  [t.squareBracket, ts("meta.brace.square.ts")],
  [t.brace, ts("punctuation.definition.block.ts")],
  [t.special(t.brace), ts("punctuation.definition.template-expression.begin.ts")],
  [t.meta, ts("meta.decorator.ts", "punctuation.decorator.ts")],
  [t.tagName, ts("meta.tag.ts", "support.class.component.tsx")],
  [t.standard(t.tagName), ts("meta.tag.ts", "entity.name.tag.tsx")],
  [t.attributeName, ts("meta.tag.ts", "entity.other.attribute-name.tsx")],
  [t.attributeValue, ts("meta.tag.ts", "string.quoted.double.tsx")],
  [t.angleBracket, ts("meta.tag.ts", "punctuation.definition.tag.begin.tsx")],
  [t.invalid, ts("invalid.illegal.ts")],
  [[t.heading, t.heading1, t.heading2, t.heading3], md("markup.heading.markdown")],
  [[t.heading4, t.heading5, t.heading6], md("markup.heading.markdown")],
  [t.emphasis, md("markup.italic.markdown")],
  [t.strong, md("markup.bold.markdown")],
  [t.strikethrough, md("markup.strike.markdown")],
  [t.link, md("meta.link.inline.markdown", "string.other.link.title.markdown")],
  [t.url, md("markup.underline.link.markdown")],
  [t.monospace, md("markup.inline.raw.string.markdown")],
  [t.quote, md("markup.quote.markdown")],
  [t.list, md("markup.list.unnumbered.markdown")],
  [listMark, md("markup.list.unnumbered.markdown", "punctuation.definition.list.begin.markdown")],
  [t.contentSeparator, md("meta.separator.markdown")],
  [t.character, md("constant.character.entity.markdown")],
];

/** Where JSON's and shell's grammars name things differently from TypeScript's. */
export const JSON_SCOPES: [Tag | Tag[], string[]][] = [
  [t.propertyName, ["source.json", "support.type.property-name.json"]],
  [t.string, ["source.json", "string.quoted.double.json"]],
  [t.number, ["source.json", "constant.numeric.json"]],
  [
    [t.bool, t.null],
    ["source.json", "constant.language.json"],
  ],
  [t.separator, ["source.json", "punctuation.separator.dictionary.key-value.json"]],
  [
    [t.brace, t.squareBracket],
    ["source.json", "punctuation.definition.dictionary.begin.json"],
  ],
];
/** The legacy shell mode's tokens: it marks both `$VAR` and `x=` as definitions. */
export const SHELL_SCOPES: [Tag | Tag[], string[]][] = [
  [t.keyword, ["source.shell", "keyword.control.shell"]],
  [t.standard(t.variableName), ["source.shell", "support.function.builtin.shell"]],
  [
    [t.variableName, t.definition(t.variableName)],
    ["source.shell", "variable.other.normal.shell"],
  ],
  [t.attributeName, ["source.shell", "constant.other.option.shell"]],
  [t.string, ["source.shell", "string.quoted.double.shell"]],
  [t.special(t.string), ["source.shell", "string.unquoted.heredoc.shell"]],
  [t.quote, ["source.shell", "string.interpolated.dollar.shell"]],
  [t.number, ["source.shell", "constant.numeric.integer.shell"]],
  [t.atom, ["source.shell", "constant.language.shell"]],
  [t.operator, ["source.shell", "keyword.operator.shell"]],
  [t.comment, ["source.shell", "comment.line.number-sign.shell"]],
  [t.meta, ["source.shell", "comment.line.number-sign.shebang.shell"]],
];

const tagStyle = (tag: Tag | Tag[], { color, background, fontStyle }: Resolved): TagStyle => {
  const style = fontStyle?.split(/\s+/) ?? [];
  return {
    tag,
    ...(color && { color }),
    ...(background && { backgroundColor: background }),
    ...(fontStyle !== undefined && {
      fontStyle: style.includes("italic") ? "italic" : "normal",
      fontWeight: style.includes("bold") ? "bold" : "var(--panqe-font-weight, inherit)",
      textDecoration:
        [
          style.includes("underline") && "underline",
          style.includes("strikethrough") && "line-through",
        ]
          .filter(Boolean)
          .join(" ") || "none",
    }),
  };
};

/**
 * A highlight style for these tags. A language-scoped one is laid over the
 * general style, whose classes still apply inside that language, so it sets
 * every property: what its theme leaves unset is the plain editor text.
 */
const highlight = (
  theme: VSCodeTheme,
  scopes: [Tag | Tag[], string[]][],
  scope?: Language,
): HighlightStyle =>
  HighlightStyle.define(
    scopes.map(([tag, path]) => {
      const resolved = resolveScope(theme, path);
      return tagStyle(
        tag,
        scope
          ? {
              color: resolved.color ?? theme.colors?.["editor.foreground"] ?? "inherit",
              background: resolved.background ?? "transparent",
              fontStyle: resolved.fontStyle ?? "",
            }
          : resolved,
      );
    }),
    { ...(scope && { scope }), themeType: theme.type === "light" ? "light" : "dark" },
  );

/** Editor chrome: VS Code's editor colour keys on CodeMirror's elements. */
const chrome = (theme: VSCodeTheme): Extension => {
  const c = theme.colors ?? {};
  const fg = c["editor.foreground"];
  const bg = c["editor.background"];
  const widget = c["editorWidget.background"] ?? bg;
  const widgetBorder = c["editorWidget.border"];
  const selection = c["editor.selectionBackground"];
  return EditorView.theme(
    {
      // The cursor colour, for whichever cursorStyle draws it (src/mainview/editor.ts).
      "&": { color: fg, backgroundColor: bg, "--panqe-cursor": c["editorCursor.foreground"] ?? fg },
      ".cm-content": { caretColor: c["editorCursor.foreground"] },
      ".cm-cursor, .cm-dropCursor": { borderLeftColor: c["editorCursor.foreground"] },
      "&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground": {
        backgroundColor: selection,
      },
      ".cm-selectionBackground": {
        backgroundColor: c["editor.inactiveSelectionBackground"] ?? selection,
      },
      ".cm-content ::selection": { backgroundColor: selection },
      ".cm-activeLine": { backgroundColor: c["editor.lineHighlightBackground"] ?? "transparent" },
      ".cm-gutters": {
        color: c["editorLineNumber.foreground"],
        backgroundColor: c["editorGutter.background"] ?? bg,
        border: "none",
      },
      ".cm-activeLineGutter": {
        color: c["editorLineNumber.activeForeground"],
        backgroundColor: "transparent",
      },
      ".cm-searchMatch": {
        backgroundColor: c["editor.findMatchHighlightBackground"],
        outline: c["editor.findMatchHighlightBorder"]
          ? `1px solid ${c["editor.findMatchHighlightBorder"]}`
          : "none",
      },
      ".cm-searchMatch.cm-searchMatch-selected": {
        backgroundColor: c["editor.findMatchBackground"],
        outline: c["editor.findMatchBorder"] ? `1px solid ${c["editor.findMatchBorder"]}` : "none",
      },
      ".cm-selectionMatch": { backgroundColor: c["editor.selectionHighlightBackground"] },
      "&.cm-focused .cm-matchingBracket": {
        backgroundColor: c["editorBracketMatch.background"],
        outline: c["editorBracketMatch.border"]
          ? `1px solid ${c["editorBracketMatch.border"]}`
          : "none",
      },
      "&.cm-focused .cm-nonmatchingBracket": {
        color: c["editorBracketHighlight.unexpectedBracket.foreground"],
        backgroundColor: "transparent",
      },
      ".cm-panels": { backgroundColor: widget, color: c["editorWidget.foreground"] ?? fg },
      ".cm-panels.cm-panels-top": { borderBottom: `1px solid ${widgetBorder ?? "transparent"}` },
      ".cm-panels.cm-panels-bottom": { borderTop: `1px solid ${widgetBorder ?? "transparent"}` },
      ".cm-textfield": {
        backgroundColor: c["input.background"],
        color: c["input.foreground"] ?? fg,
        border: `1px solid ${c["input.border"] ?? "transparent"}`,
        borderRadius: "4px",
      },
      ".cm-textfield:focus": { outline: `1px solid ${c["focusBorder"] ?? "transparent"}` },
      ".cm-button": {
        backgroundImage: "none",
        backgroundColor: c["button.secondaryBackground"] ?? widget,
        color: c["button.secondaryForeground"] ?? fg,
        border: "none",
        borderRadius: "4px",
      },
      ".cm-button:hover": { backgroundColor: c["button.secondaryHoverBackground"] },
      ".cm-tooltip": {
        backgroundColor: c["editorSuggestWidget.background"] ?? widget,
        color: c["editorSuggestWidget.foreground"] ?? fg,
        border: `1px solid ${c["editorSuggestWidget.border"] ?? widgetBorder ?? "transparent"}`,
        borderRadius: "4px",
      },
      ".cm-tooltip-autocomplete ul li[aria-selected]": {
        backgroundColor: c["editorSuggestWidget.selectedBackground"],
        color: c["editorSuggestWidget.selectedForeground"] ?? fg,
      },
      ".cm-completionMatchedText": {
        color: c["editorSuggestWidget.highlightForeground"],
        textDecoration: "none",
      },
      ".cm-snippetField": {
        backgroundColor: c["editor.selectionHighlightBackground"] ?? "rgba(128, 128, 128, 0.22)",
        borderRadius: "2px",
      },
      ".cm-snippetFieldPosition": {
        borderLeft: `1.5px solid ${c["editorCursor.foreground"] ?? fg}`,
        marginLeft: "-1px",
        paddingLeft: "0",
      },
      ".cm-foldPlaceholder": {
        backgroundColor: c["editor.foldBackground"] ?? "transparent",
        border: "none",
        color: fg,
      },
      ".cm-scroller::-webkit-scrollbar-thumb": {
        backgroundColor: c["scrollbarSlider.background"],
      },
      ".cm-scroller::-webkit-scrollbar-thumb:hover": {
        backgroundColor: c["scrollbarSlider.hoverBackground"],
      },
      ".cm-scroller::-webkit-scrollbar-thumb:active": {
        backgroundColor: c["scrollbarSlider.activeBackground"],
      },
    },
    { dark: theme.type !== "light" },
  );
};

/**
 * A theme as CodeMirror extensions. `languages` are the Language objects
 * whose grammars name tokens differently (JSON, shell): their styles are
 * scoped to them and listed first, so they win inside those languages.
 */
export const codemirrorTheme = (
  theme: VSCodeTheme,
  languages: { json: Language; shell: Language },
): { chrome: Extension; styles: HighlightStyle[] } => ({
  chrome: chrome(theme),
  styles: [
    highlight(theme, JSON_SCOPES, languages.json),
    highlight(theme, SHELL_SCOPES, languages.shell),
    highlight(theme, SCOPES),
  ],
});
