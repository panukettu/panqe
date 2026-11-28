import { existsSync, readFileSync } from "node:fs";
import type { ElectrobunConfig } from "electrobun";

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

/**
 * Cloud provider credentials, from providers.json (gitignored):
 *   {
 *     "gdrive": { "client_id", "client_secret" }, // or { "installed": { ... } }
 *     "r2": { "account_id", "bucket", "access_key_id", "secret_access_key" }
 *   }
 * Missing entries still build; selecting an unconfigured provider reports it at runtime.
 */
type ProvidersFile = {
  gdrive?: {
    client_id?: string;
    client_secret?: string;
    installed?: { client_id?: string; client_secret?: string };
  };
  r2?: {
    account_id?: string;
    bucket?: string;
    access_key_id?: string;
    secret_access_key?: string;
    endpoint?: string;
  };
};

const providers = (() => {
  const file = `${import.meta.dir}/providers.json`;
  if (!existsSync(file)) return {};
  const parsed = JSON.parse(readFileSync(file, "utf8")) as ProvidersFile;
  const gd = parsed.gdrive?.installed ?? parsed.gdrive;
  return {
    gdrive: { id: gd?.client_id, secret: gd?.client_secret },
    r2: {
      accountId: parsed.r2?.account_id,
      bucket: parsed.r2?.bucket,
      accessKeyId: parsed.r2?.access_key_id,
      secretAccessKey: parsed.r2?.secret_access_key,
      endpoint: parsed.r2?.endpoint,
    },
  };
})();

export default {
  app: {
    name: appCheck ? "panqe-check" : "panqe",
    identifier: appCheck ? `dev.pk.panqe.check.${checkId}` : "dev.pk.panqe",
    version: "0.0.1",
  },
  build: {
    mainProcess: "bun",
    bun: {
      entrypoint: appCheck ? "benchmark/check-native.ts" : "src/bun/index.ts",
      define: {
        "process.env.PANQE_GOOGLE_CLIENT_ID": JSON.stringify(providers.gdrive?.id ?? ""),
        "process.env.PANQE_GOOGLE_CLIENT_SECRET": JSON.stringify(providers.gdrive?.secret ?? ""),
        "process.env.PANQE_R2_ACCOUNT_ID": JSON.stringify(providers.r2?.accountId ?? ""),
        "process.env.PANQE_R2_BUCKET": JSON.stringify(providers.r2?.bucket ?? ""),
        "process.env.PANQE_R2_ACCESS_KEY_ID": JSON.stringify(providers.r2?.accessKeyId ?? ""),
        "process.env.PANQE_R2_SECRET_ACCESS_KEY": JSON.stringify(
          providers.r2?.secretAccessKey ?? "",
        ),
        "process.env.PANQE_R2_ENDPOINT": JSON.stringify(providers.r2?.endpoint ?? ""),
      },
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
      "src/mainview/index.css": `${view}/index.css`,
      "assets/fonts/OFL.txt": `${view}/fonts/OFL.txt`,
      ...Object.fromEntries(
        fonts.map((style) => [
          `assets/fonts/erisevka/Erisevka-${style}.woff2`,
          `${view}/fonts/Erisevka-${style}.woff2`,
        ]),
      ),
    },
    mac: {
      bundleCEF: false,
      // Rendered from assets/icon.svg.
      icons: "assets/icon.iconset",
    },
    linux: {
      bundleCEF: false,
    },
    win: {
      bundleCEF: false,
    },
  },
} satisfies ElectrobunConfig;
