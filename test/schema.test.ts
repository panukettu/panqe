import { describe, expect, test } from "bun:test";
import providersSchema from "../schemas/providers.schema.json";
import settingsSchema from "../schemas/settings.schema.json";
import { DEFAULT_SETTINGS, parseSettings, SETTINGS_SCHEMA_URL } from "../src/bun/store";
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
    expect(
      Object.keys(editorProps)
        .filter((k) => k !== "fontWeight")
        .sort(),
    ).toEqual(Object.keys(DEFAULT_SETTINGS.editor).sort());
    expect(Object.keys(editorProps.padding.properties).sort()).toEqual(
      Object.keys(DEFAULT_SETTINGS.editor.padding).sort(),
    );
    expect(props.theme.enum).toEqual([...THEME_IDS]);
    expect(props.cloud.properties.provider.enum).toEqual(["gdrive", "r2"]);

    expect(props.local.properties.workingDirectory.default).toBe(
      DEFAULT_SETTINGS.local.workingDirectory,
    );
    expect(props.local.properties.defaultFilename.default).toBe(
      DEFAULT_SETTINGS.local.defaultFilename,
    );
    expect(props.autoSave.default).toBe(DEFAULT_SETTINGS.autoSave);
    expect(props.autoSaveDelay.default).toBe(DEFAULT_SETTINGS.autoSaveDelay);
    expect(props.theme.default).toBe(DEFAULT_SETTINGS.theme);
    expect(props.runShortcut.default).toBe(DEFAULT_SETTINGS.runShortcut);
    expect(props.toggleShortcut.default).toBe(DEFAULT_SETTINGS.toggleShortcut);
    expect(props.fullFrameRate.default).toBe(DEFAULT_SETTINGS.fullFrameRate);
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
});
