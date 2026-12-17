import { describe, expect, test } from "bun:test";
import keybindingsSchema from "../schemas/keybindings.schema.json";
import providersSchema from "../schemas/providers.schema.json";
import settingsSchema from "../schemas/settings.schema.json";
import snipsSchema from "../schemas/snips.schema.json";
import {
  DEFAULT_KEYBINDINGS,
  DEFAULT_SETTINGS,
  KEYBINDINGS_SCHEMA_URL,
  parseKeybindings,
  parseSettings,
  SETTINGS_SCHEMA_URL,
} from "../src/bun/store";
import { FORMATTER_LANGUAGES } from "../src/shared/languages";
import { SNIPS_SCHEMA_URL } from "../src/shared/snips";
import { THEME_IDS } from "../src/shared/themes";

describe("configuration JSON schemas", () => {
  test("settings.schema.json stays in sync with defaults, themes, and providers", () => {
    expect(SETTINGS_SCHEMA_URL).toBe(settingsSchema.$id);
    const props = settingsSchema.properties;
    for (const key of Object.keys(DEFAULT_SETTINGS)) {
      expect(key in props).toBe(true);
    }
    const editorProps = props.editor.properties;
    for (const key of Object.keys(DEFAULT_SETTINGS.editor)) {
      expect(key in editorProps).toBe(true);
    }
    expect(Object.keys(editorProps).sort()).toEqual(Object.keys(DEFAULT_SETTINGS.editor).sort());
    expect(Object.keys(editorProps.padding.properties).sort()).toEqual(
      Object.keys(DEFAULT_SETTINGS.editor.padding).sort(),
    );
    expect(props.theme.enum).toEqual([...THEME_IDS]);
    expect(props.cloud.properties.provider.enum).toEqual(["gdrive", "r2"]);
    const preview = props.markdownPreview.properties;
    for (const [key, value] of Object.entries(DEFAULT_SETTINGS.markdownPreview)) {
      if (key === "padding") continue;
      const prop = preview[key as keyof typeof preview];
      expect<unknown>("default" in prop ? prop.default : undefined).toBe(value);
    }
    for (const [key, prop] of Object.entries(preview.padding.properties)) {
      expect(prop.default).toBe(
        DEFAULT_SETTINGS.markdownPreview.padding[key as keyof typeof preview.padding.properties],
      );
    }
    expect(props.formatter.default).toEqual({});
    for (const lang of FORMATTER_LANGUAGES) {
      expect(lang in props.formatter.properties).toBe(true);
    }

    expect(props.local.properties.workingDirectory.default).toBe(
      DEFAULT_SETTINGS.local.workingDirectory,
    );
    expect(props.local.properties.defaultFilename.default).toBe(
      DEFAULT_SETTINGS.local.defaultFilename,
    );
    expect(props.autoSave.default).toBe(DEFAULT_SETTINGS.autoSave);
    expect(props.autoSaveDelay.default).toBe(DEFAULT_SETTINGS.autoSaveDelay);
    expect(props.theme.default).toBe(DEFAULT_SETTINGS.theme);
    expect(props.uiFontSize.default).toBe(DEFAULT_SETTINGS.uiFontSize);
    expect(props.fullFrameRate.default).toBe(DEFAULT_SETTINGS.fullFrameRate);
    expect(props.autoUpdate.default).toBe(DEFAULT_SETTINGS.autoUpdate);
    for (const [key, value] of Object.entries(DEFAULT_SETTINGS.editor)) {
      if (key === "padding") continue;
      const prop = editorProps[key as keyof typeof editorProps];
      expect<unknown>("default" in prop ? prop.default : undefined).toBe(value);
    }
    expect(editorProps.padding.properties.top.default).toBe(DEFAULT_SETTINGS.editor.padding.top);
    expect(editorProps.padding.properties.bottom.default).toBe(
      DEFAULT_SETTINGS.editor.padding.bottom,
    );
  });

  test("settings.json with $schema parses cleanly", () => {
    const settings = parseSettings(
      JSON.stringify({
        $schema: settingsSchema.$id,
        cloud: { provider: "r2", workingDirectory: "panqe", defaultFilename: "s.md" },
      }),
      "/h",
    );
    expect(settings.cloud?.provider).toBe("r2");
  });

  test("providers.schema.json covers gdrive and r2", () => {
    expect(Object.keys(providersSchema.properties).sort()).toEqual(["$schema", "gdrive", "r2"]);
    expect(providersSchema.properties.r2.required).toEqual([
      "account_id",
      "bucket",
      "access_key_id",
      "secret_access_key",
    ]);
  });

  test("keybindings.schema.json stays in sync with default-keybindings.json", () => {
    expect(KEYBINDINGS_SCHEMA_URL).toBe(keybindingsSchema.$id);
    const props = keybindingsSchema.properties;
    const schemaKeys = Object.keys(props)
      .filter((k) => k !== "$schema")
      .sort();
    expect(schemaKeys).toEqual(Object.keys(DEFAULT_KEYBINDINGS).sort());
    for (const [id, value] of Object.entries(DEFAULT_KEYBINDINGS)) {
      const prop = props[id as keyof typeof props];
      expect("default" in prop ? prop.default : undefined).toBe(value);
    }
    const parsed = parseKeybindings(JSON.stringify({ $schema: keybindingsSchema.$id }));
    expect(parsed).toEqual(DEFAULT_KEYBINDINGS);
  });

  test("snips.schema.json stays in sync with SNIPS_SCHEMA_URL and snip shape", () => {
    expect(SNIPS_SCHEMA_URL).toBe(snipsSchema.$id);
    expect(Object.keys(snipsSchema.additionalProperties.properties).sort()).toEqual([
      "info",
      "scopes",
      "text",
    ]);
    expect(snipsSchema.additionalProperties.required).toEqual(["text"]);
  });
});
