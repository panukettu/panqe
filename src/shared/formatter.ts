import { FORMATTER_LANGUAGES, formatterLanguageForPath, type FormatterLanguage } from "./languages";
import type { FormatterRule, FormatterSettings } from "./types";

const LANGUAGE_KEYS = new Set<string>(FORMATTER_LANGUAGES);

const PARENT_LANGUAGE: Partial<Record<FormatterLanguage, FormatterLanguage>> = {
  tsx: "typescript",
  jsx: "javascript",
};

const mergeDefined = (target: FormatterRule, source?: FormatterRule) => {
  if (!source) return;
  for (const [key, value] of Object.entries(source)) {
    if (value !== undefined && !LANGUAGE_KEYS.has(key)) {
      (target as Record<string, unknown>)[key] = value;
    }
  }
};

/**
 * Resolve effective `bun fmt` options for `path`: shared top-level `formatter`
 * options, then parent language (`typescript` for `.tsx`, `javascript` for `.jsx`),
 * then exact language overrides.
 */
export const resolveFormatterRule = (
  path: string,
  formatter?: FormatterSettings,
): FormatterRule => {
  const resolved: FormatterRule = {};
  if (!formatter) return resolved;
  mergeDefined(resolved, formatter);
  const lang = formatterLanguageForPath(path);
  if (!lang) return resolved;
  const parent = PARENT_LANGUAGE[lang];
  if (parent) mergeDefined(resolved, formatter[parent]);
  mergeDefined(resolved, formatter[lang]);
  return resolved;
};
