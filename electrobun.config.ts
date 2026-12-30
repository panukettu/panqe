import { readdirSync } from "node:fs";
import type { ElectrobunConfig } from "electrobun";
import { THEME_IDS } from "./src/shared/themes";

/** verify-app.ts builds a separate app whose main process is benchmark/check-native.ts. */
const appCheck = process.env["PANQE_APP_CHECK"] === "1";
const checkId = process.env["PANQE_BENCH_ID"] ?? "local";

/**
 * Canary and stable builds: production React (dev builds bundle react-dom's
 * development build) and a minified view. Dev builds stay readable;
 * PANQE_RELEASE_VIEW=1 gives one the release view (`PANQE_RELEASE_VIEW=1 hutch scripts/verify-app.ts`).
 */
const release =
  process.env["PANQE_RELEASE_VIEW"] === "1" ||
  (process.env["ELECTROBUN_BUILD_ENV"] ?? "dev") !== "dev";

const view = "views/mainview";
const fonts = [
  "SemiLight",
  "SemiLightItalic",
  "Regular",
  "Oblique",
  "Italic",
  "Book",
  "BookOblique",
  "BookItalic",
  "SemiCondensedBook",
  "SemiCondensedBookOblique",
  "SemiCondensedBookItalic",
  "SemiExtendedBook",
  "SemiExtendedBookOblique",
  "SemiExtendedBookItalic",
  "SemiBold",
  "SemiBoldOblique",
  "SemiBoldItalic",
  "SemiCondensedSemiBold",
  "SemiCondensedSemiBoldOblique",
  "SemiCondensedSemiBoldItalic",
  "SemiExtendedSemiBold",
  "SemiExtendedSemiBoldOblique",
  "SemiExtendedSemiBoldItalic",
  "Bold",
  "BoldOblique",
  "BoldItalic",
  "SemiCondensedBold",
  "SemiCondensedBoldOblique",
  "SemiCondensedBoldItalic",
  "SemiExtendedBold",
  "SemiExtendedBoldOblique",
  "SemiExtendedBoldItalic",
];

export default {
  app: {
    name: appCheck ? "panqe-check" : "panqe",
    identifier: appCheck ? `dev.pk.panqe.check.${checkId}` : "dev.pk.panqe",
    version: "0.15.1",
  },
  scripts: { postBuild: "scripts/macos-launcher.ts" },
  build: {
    mainProcess: "bun",
    bun: {
      entrypoint: appCheck ? "benchmark/check-native.ts" : "src/bun/index.ts",
    },
    views: {
      mainview: {
        entrypoint: "src/mainview/index.tsx",
        ...(release && { minify: true }),
        define: {
          ...(release && { "process.env.NODE_ENV": JSON.stringify("production") }),
          // Only the app check's view exposes window.panqeEditor (src/mainview/editor.ts). Always
          // defined: an undefined process.env read would throw in the webview.
          "process.env.PANQE_CHECK_HOOK": JSON.stringify(appCheck ? "1" : ""),
        },
      },
    },
    copy: {
      "src/mainview/index.html": `${view}/index.html`,
      "src/mainview/http.css": `${view}/http.css`,
      "src/mainview/index.css": `${view}/index.css`,
      "assets/icon.svg": `${view}/icons/primary.svg`,
      "assets/icon-secondary.svg": `${view}/icons/secondary.svg`,
      "assets/icon-tertiary.svg": `${view}/icons/tertiary.svg`,
      // The `panqe` command: run as is by the bundled Bun (src/bun/cli-server.ts writes its shim).
      "src/cli/panqe.ts": "cli/panqe.ts",
      // Keep package-relative references intact, without shipping Bun's documentation.
      "node_modules/@types/bun": "node_modules/@types/bun",
      "node_modules/@types/node": "node_modules/@types/node",
      "node_modules/undici-types": "node_modules/undici-types",
      "node_modules/bun-types/vendor": "node_modules/bun-types/vendor",
      ...Object.fromEntries(
        readdirSync(new URL("./node_modules/bun-types", import.meta.url))
          .filter((name) => name.endsWith(".d.ts") || name === "package.json")
          .map((name) => [`node_modules/bun-types/${name}`, `node_modules/bun-types/${name}`]),
      ),
      // TypeScript 7's native compiler, run as the editor's language server (src/bun/lsp.ts), and its lib .d.ts files.
      "node_modules/@typescript/typescript-darwin-arm64/lib": "typescript",
      "assets/fonts/erisevka/ErisevkaTerm-Regular.woff2": `${view}/fonts/ErisevkaTerm-Regular.woff2`,
      "assets/fonts/OFL.txt": `${view}/fonts/OFL.txt`,
      ...Object.fromEntries(
        fonts.map((style) => [
          `assets/fonts/erisevka/Erisevka-${style}.woff2`,
          `${view}/fonts/Erisevka-${style}.woff2`,
        ]),
      ),
      ...Object.fromEntries(
        THEME_IDS.map((id) => [`src/mainview/themes/${id}.json`, `${view}/themes/${id}.json`]),
      ),
    },
    mac: {
      codesign: true,
      bundleCEF: false,
      // Rendered from assets/icon.svg by hutch scripts/render-icon.ts.
      icons: "assets/icon.iconset",
    },
    linux: {
      bundleCEF: false,
    },
    win: {
      bundleCEF: false,
    },
  },
  ...(!appCheck && {
    release: {
      baseUrl: "https://github.com/panukettu/panqe/releases/latest/download",
    },
  }),
} satisfies ElectrobunConfig;
